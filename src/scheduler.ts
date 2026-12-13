/**
 * 時間駆動スケジュール自律実行（#61、ローカル実装）。
 *
 * Remote MCP内蔵を想定した設計だが、本実装はローカル（stdio併走）で完結し、
 * 外部公開はしない。安全上の線引き:
 * - 自律実行できるのは読み取り・集計・通知だけ（許可リスト方式）。
 * - 書き込み・危険操作はスケジュール対象にできない（設定時点で拒否）。
 * - 実行結果は個人情報を含めない要約のみを返す。
 *
 * スケジュール記法:
 * - "interval:30m" / "interval:6h"  一定間隔
 * - "daily:09:00"                  毎日指定時刻（JST、#96）
 * - "weekly:mon:09:00"             毎週指定曜日・時刻
 */

import type { BaseClient } from "./client.js";
import { jstDate } from "./analysis.js";
import { jstToday } from "./dates.js";
import { normalizeOrders } from "./normalize.js";
import { findUndispatched } from "./analysis.js";

/** 自律実行を許可するタスク（読み取り・集計・通知のみ）。 */
export const SCHEDULABLE_TASKS = ["low_stock_check", "undispatched_check", "daily_sales_summary"] as const;
export type SchedulableTask = (typeof SCHEDULABLE_TASKS)[number];

export interface ScheduleJob {
  name: string;
  task: SchedulableTask;
  schedule: string;
  /** low_stock_check の閾値（既定5）。 */
  threshold?: number;
}

export interface ScheduleRunResult {
  job: string;
  task: SchedulableTask;
  ran_at: string;
  summary: string;
  detail: Record<string, number>;
}

const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** スケジュール記法を検証する。不正なら例外。 */
export function parseSchedule(schedule: string): { kind: "interval"; minutes: number } | { kind: "daily"; hh: number; mm: number } | { kind: "weekly"; dow: number; hh: number; mm: number } {
  const interval = schedule.match(/^interval:(\d+)(m|h)$/);
  if (interval) {
    const minutes = Number(interval[1]) * (interval[2] === "h" ? 60 : 1);
    if (minutes > 31*24*60) throw new Error(`間隔が長すぎます（最大31日）: ${schedule}`);
    if (minutes < 5) throw new Error(`間隔が短すぎます（最小5分）: ${schedule}`);
    return { kind: "interval", minutes };
  }
  const daily = schedule.match(/^daily:([01]\d|2[0-3]):([0-5]\d)$/);
  if (daily) return { kind: "daily", hh: Number(daily[1]), mm: Number(daily[2]) };
  const weekly = schedule.match(/^weekly:(sun|mon|tue|wed|thu|fri|sat):([01]\d|2[0-3]):([0-5]\d)$/);
  if (weekly) return { kind: "weekly", dow: WEEKDAYS[weekly[1]], hh: Number(weekly[2]), mm: Number(weekly[3]) };
  throw new Error(`未知のスケジュール記法です: ${schedule}（interval:30m / daily:09:00 / weekly:mon:09:00）`);
}

/**
 * 次回実行時刻を返す。intervalは前回実行（なければ現在）起点。
 * daily / weekly の時刻・曜日は JST で判定する（#96、実行環境のTZに依存しない）。
 * 日本に夏時間はないため UTC+9 固定で換算できる。
 */
export function nextRunAt(schedule: string, from: Date, lastRun?: Date): Date {
  const parsed = parseSchedule(schedule);
  if (parsed.kind === "interval") {
    const base = lastRun ?? from;
    const next = new Date(base.getTime() + parsed.minutes * 60_000);
    return next > from ? next : new Date(from.getTime() + parsed.minutes * 60_000);
  }
  const JST_MS = 9 * 60 * 60 * 1000;
  const jstNow = new Date(from.getTime() + JST_MS);
  // JSTの当日 hh:mm をUTC時刻へ換算する
  const candidateAt = (addDays: number) => new Date(Date.UTC(
    jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate() + addDays,
    parsed.hh, parsed.mm, 0, 0,
  ) - JST_MS);
  if (parsed.kind === "daily") {
    const candidate = candidateAt(0);
    return candidate > from ? candidate : candidateAt(1);
  }
  // weekly（曜日もJST）
  let add = (parsed.dow - jstNow.getUTCDay() + 7) % 7;
  if (add === 0 && candidateAt(0) <= from) add = 7;
  return candidateAt(add);
}

/** 設定JSONを検証してジョブ一覧にする。書き込み系タスクは拒否する。 */
export function parseScheduleConfig(json: string): ScheduleJob[] {
  const raw = JSON.parse(json) as unknown;
  if (!Array.isArray(raw)) throw new Error("スケジュール設定は配列で指定してください");
  const names=new Set<string>();
  return raw.map((entry, i) => {
    if(!entry||typeof entry!=="object") throw new Error(`${i+1}件目: オブジェクトで指定してください`);
    const job = entry as Partial<ScheduleJob>;
    if(typeof job.name==="string"){if(names.has(job.name))throw new Error(`ジョブ名が重複しています: ${job.name}`);names.add(job.name);}
    if(job.threshold!==undefined&&(!Number.isInteger(job.threshold)||job.threshold<0))throw new Error(`${job.name}: thresholdは0以上の整数です`);
    if (typeof job.name !== "string" || job.name.length === 0) throw new Error(`${i + 1}件目: nameが必要です`);
    if (!(SCHEDULABLE_TASKS as readonly string[]).includes(job.task ?? "")) {
      throw new Error(
        `${job.name}: 自律実行できるのは ${SCHEDULABLE_TASKS.join(" / ")} のみです（書き込み・危険操作は対象外）: ${String(job.task)}`,
      );
    }
    if (typeof job.schedule !== "string") throw new Error(`${job.name}: scheduleが必要です`);
    parseSchedule(job.schedule);
    return { name: job.name, task: job.task as SchedulableTask, schedule: job.schedule, threshold: job.threshold };
  });
}

interface ItemLike { stock?: number; visible?: number }
interface OrderLike { status?: string; total?: number; ordered_at?: string }

/** 1ジョブを実行する（読み取りのみ、個人情報を含めない要約）。 */
export async function runScheduledJob(client: BaseClient, job: ScheduleJob, now = new Date()): Promise<ScheduleRunResult> {
  const base = { job: job.name, task: job.task, ran_at: now.toISOString() };
  if (job.task === "low_stock_check") {
    const threshold = job.threshold ?? 5;
    const items = await client.get<ItemLike[]>("/api/items", { limit: 100, offset: 0 });
    const low = items.filter((it) => typeof it.stock === "number" && it.stock <= threshold).length;
    return { ...base, summary: `在庫${threshold}以下の商品が${low}件あります（先頭100件中）`, detail: { low_stock: low, checked: items.length } };
  }
  const data = await client.post<{ orders: OrderLike[]; pagination?: { has_next?: boolean } }>("/api/orders/search", {
    limit: 200, page: 1, sort: "ordered_desc",
  });
  const orders = normalizeOrders(data.orders ?? []) as OrderLike[];
  if (job.task === "undispatched_check") {
    const undispatched = findUndispatched(orders as never, now).length;
    return { ...base, summary: `未発送の注文が${undispatched}件あります（直近200件中）`, detail: { undispatched, checked: orders.length } };
  }
  // 本日判定はJST日付で行う（#96）。ordered_at のUTC日付と混同しない。
  const today = jstToday(now);
  const todays = orders.filter((o) => o.ordered_at && jstDate(o.ordered_at) === today && o.status !== "cancelled");
  const total = todays.reduce((sum, o) => sum + (o.total ?? 0), 0);
  return { ...base, summary: `本日の売上は${todays.length}件・合計${total}円です（直近200件中${data.pagination?.has_next ? "、取得上限のため途中集計" : ""}）`, detail: { orders: todays.length, total, checked: orders.length, truncated: data.pagination?.has_next ? 1 : 0 } };
}

/**
 * スケジューラ本体。タイマーは注入可能（テスト用）。
 * 同一ジョブの重なり実行は防ぎ、失敗しても次回は継続する。
 */
export class Scheduler {
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private running = new Set<string>();
  private lastRun = new Map<string, Date>();

  constructor(
    private client: BaseClient,
    private jobs: ScheduleJob[],
    private onResult: (result: ScheduleRunResult) => void,
    private onError: (job: ScheduleJob, error: Error) => void = () => {},
    private nowFn: () => Date = () => new Date(),
  ) {}

  start(): void {
    for (const job of this.jobs) this.arm(job);
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private arm(job: ScheduleJob): void {
    const now = this.nowFn();
    const next = nextRunAt(job.schedule, now, this.lastRun.get(job.name));
    const delay = Math.max(0, next.getTime() - now.getTime());
    const capped = Math.min(delay, 2_147_483_647);
    const timer = setTimeout(() => {
      if (delay > capped) { this.arm(job); return; }
      void this.fire(job).finally(() => this.arm(job));
    }, capped);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.timers.push(timer);
  }

  /** 即時実行（手動トリガー・テスト用）。重なり実行はしない。 */
  async fire(job: ScheduleJob): Promise<ScheduleRunResult | null> {
    if (this.running.has(job.name)) return null;
    this.running.add(job.name);
    try {
      const result = await runScheduledJob(this.client, job, this.nowFn());
      this.lastRun.set(job.name, this.nowFn());
      this.onResult(result);
      return result;
    } catch (e) {
      this.onError(job, e instanceof Error ? e : new Error(String(e)));
      return null;
    } finally {
      this.running.delete(job.name);
    }
  }
}
