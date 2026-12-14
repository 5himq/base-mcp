/**
 * 時間駆動スケジュール自律実行（#61、ローカル実装）。
 *
 * Remote MCP内蔵を想定した設計だが、本実装はローカル（stdio併走）で完結し、
 * 外部公開はしない。安全上の線引き:
 * - 自律実行できるのは読み取り・集計だけ（許可リスト方式）。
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
import { normalizeOrders, isCancelled} from "./normalize.js";
import { findUndispatched, findLowStock } from "./analysis.js";
import { stockUnknown, stockAnomalies, hasNegativeStock } from "./stock.js";
import { orderTotal as orderTotalValue } from "./values.js";

/** 自律実行を許可するタスク（読み取り・集計のみ（要約は標準エラーへ出力、Webhook通知はしません））。 */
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
/** 判定76: ジョブ名の不可視文字（ソフトハイフン・結合文字・フィラー等）。ログ表示偽装を防ぐ。 */
const HIDDEN_NAME_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u070f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufffc\ufff0-\ufff8]/;
/** 判定74: エラー文への入力再掲を短く切り詰める（長大・秘密様式の値の再掲防止）。 */
const echoShort = (v: unknown): string => {
  const t = String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ");
  return t.length > 32 ? `${t.slice(0, 32)}…` : t;
};

/** スケジュール記法を検証する。不正なら例外。 */
export function parseSchedule(schedule: string): { kind: "interval"; minutes: number } | { kind: "daily"; hh: number; mm: number } | { kind: "weekly"; dow: number; hh: number; mm: number } {
  schedule = schedule.trim().toLowerCase(); // 判定75 前後空白・大文字小文字の揺れを許容（weekly:Mon等）
  const interval = schedule.match(/^interval:(\d+)(m|h)$/);
  if (interval) {
    const minutes = Number(interval[1]) * (interval[2] === "h" ? 60 : 1);
    if (minutes > 31*24*60) throw new Error(`間隔が長すぎます（最大31日）: ${echoShort(schedule)}`); // 判定74 再掲上限
    if (minutes < 5) throw new Error(`間隔が短すぎます（最小5分）: ${echoShort(schedule)}`); // 判定74
    return { kind: "interval", minutes };
  }
  const daily = schedule.match(/^daily:([01]\d|2[0-3]):([0-5]\d)$/);
  if (daily) return { kind: "daily", hh: Number(daily[1]), mm: Number(daily[2]) };
  const weekly = schedule.match(/^weekly:(sun|mon|tue|wed|thu|fri|sat):([01]\d|2[0-3]):([0-5]\d)$/);
  if (weekly) return { kind: "weekly", dow: WEEKDAYS[weekly[1]], hh: Number(weekly[2]), mm: Number(weekly[3]) };
  throw new Error(`未知のスケジュール記法です: ${echoShort(schedule)}（interval:30m / daily:09:00 / weekly:mon:09:00）`); // 判定74
}

/**
 * 次回実行時刻を返す。intervalは前回実行（なければ現在）起点。
 * daily / weekly の時刻・曜日は JST で判定する（#96、実行環境のTZに依存しない）。
 * 日本に夏時間はないため UTC+9 固定で換算できる。
 */
export function nextRunAt(schedule: string, from: Date, lastRun?: Date): Date {
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) throw new Error("基準日時が不正です。"); // 判定76 Invalid Dateを次回時刻として返さない
  const parsed = parseSchedule(schedule);
  if (parsed.kind === "interval") {
    // 判定65: 未来の前回実行時刻（時計ずれ）で次回が遠未来へ飛ばないようにする
    const base = lastRun && lastRun.getTime() <= from.getTime() ? lastRun : from;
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

/** 設定JSONを検証してジョブ一覧にする。書き込み系タスクは拒否する。
 * #577: 空配列・未知キー・制御文字入り/長すぎる名前・過大threshold・
 * ジョブ数上限も設定時点で拒否する（ログ汚染・暴走防止）。 */
export function parseScheduleConfig(json: string): ScheduleJob[] {
  if (json.length > 1_000_000) throw new Error("スケジュール設定が大きすぎます（最大100万文字）。"); // 判定67 過大ファイルでメモリを圧迫しない
  const raw = JSON.parse(json) as unknown;
  if (!Array.isArray(raw)) throw new Error("スケジュール設定は配列で指定してください");
  if (raw.length === 0) throw new Error("スケジュール設定が空です。ジョブを1件以上指定してください");
  if (raw.length > 100) throw new Error("スケジュール設定のジョブ数が多すぎます（最大100件）");
  const names=new Set<string>();
  return raw.map((entry, i) => {
    if(!entry||typeof entry!=="object"||Array.isArray(entry)) throw new Error(`${i+1}件目: オブジェクトで指定してください`);
    const job = entry as Partial<ScheduleJob>;
    const unknownKeys = Object.keys(entry as Record<string,unknown>).filter((k)=>!["name","task","schedule","threshold"].includes(k));
    if (unknownKeys.length) throw new Error(`${i+1}件目: 未知の設定キーがあります: ${unknownKeys.slice(0, 5).map(echoShort).join(", ")}${unknownKeys.length > 5 ? ` 他${unknownKeys.length - 5}件` : ""}（name/task/schedule/thresholdのみ）`); // 判定74 件数・再掲上限
    if (typeof job.name !== "string" || job.name.trim().length === 0) throw new Error(`${i + 1}件目: nameが必要です`);
    const jobName = job.name.trim(); // 判定65 前後空白を正規化して重複判定する
    if (jobName.length > 64 || HIDDEN_NAME_RE.test(jobName)) throw new Error(`${i+1}件目: nameは64文字以内で、改行・制御文字・不可視文字を含められません`);
    if(names.has(jobName))throw new Error(`ジョブ名が重複しています: ${jobName}`);names.add(jobName);
    if(job.threshold!==undefined&&(!Number.isInteger(job.threshold)||job.threshold<0||job.threshold>1_000_000))throw new Error(`${jobName}: thresholdは0〜1000000の整数です`);
    if(job.threshold!==undefined&&job.task!=="low_stock_check")throw new Error(`${jobName}: thresholdはlow_stock_check専用です（他のタスクでは指定できません）`); // 判定63 無言で無視しない
    if (!(SCHEDULABLE_TASKS as readonly string[]).includes(job.task ?? "")) {
      throw new Error(
        `${jobName}: 自律実行できるのは ${SCHEDULABLE_TASKS.join(" / ")} のみです（書き込み・危険操作は対象外）: ${echoShort(job.task)}`, // 判定74
      );
    }
    if (typeof job.schedule !== "string") throw new Error(`${jobName}: scheduleが必要です`);
    parseSchedule(job.schedule);
    return { name: jobName, task: job.task as SchedulableTask, schedule: job.schedule, threshold: job.threshold };
  });
}

interface ItemLike { stock?: number; visible?: number; variations?: Array<{stock?:number|null}> }
interface OrderLike { status?: string; total?: number; ordered_at?: string }

/** 1ジョブを実行する（読み取りのみ、個人情報を含めない要約）。 */
export async function runScheduledJob(client: BaseClient, job: ScheduleJob, now = new Date()): Promise<ScheduleRunResult> {
  // 判定70: 直接呼び出しでもジョブ名の検証を通す（改行・制御文字によるログ汚染防止）
  if (!job || typeof job !== "object" || typeof job.name !== "string" || job.name.trim().length === 0
    || job.name.trim().length > 64 || HIDDEN_NAME_RE.test(job.name.trim()))
    throw new Error("ジョブ名が不正です（64文字以内で、改行・制御文字・不可視文字を含められません）。");
  const jobName = job.name.trim();
  // 判定65: 直接呼び出しでも許可リスト外タスクを売上集計へ倒さない
  if (!(SCHEDULABLE_TASKS as readonly string[]).includes(job.task)) {
    throw new Error(`${jobName}: 自律実行できるのは ${SCHEDULABLE_TASKS.join(" / ")} のみです（書き込み・危険操作は対象外）`);
  }
  const base = { job: jobName, task: job.task, ran_at: now.toISOString() };
  if (job.task === "low_stock_check") {
    const threshold = job.threshold ?? 5;
    if (!Number.isInteger(threshold) || threshold < 0 || threshold > 1_000_000) throw new Error(`${jobName}: thresholdは0〜1000000の整数です`); // #577 直接呼び出しでも検証／判定65 上限も
    const rawItems = await client.get<ItemLike[]>("/api/items", { limit: 100, offset: 0 });
    // 判定72 非配列応答を0件と偽らず明示エラーにする（fetchers/注文側と統一）
    if (!Array.isArray(rawItems)) throw new Error(`${jobName}: 商品一覧の応答形式が不正です（配列ではありません）`);
    if (rawItems.some((it: any) => !it || typeof it !== "object" || Array.isArray(it)))
      throw new Error(`${jobName}: 商品一覧の応答にオブジェクトでない要素が含まれていました`);
    const items = rawItems;
    // 判定58: 小数・負在庫（種類相殺含む）は通常の僅少に数えず分離開示する
    const anomaly = (it: any) => { const a = stockAnomalies(it); return a.decimal || a.negative || hasNegativeStock(it); };
    // 判定72 種類単位で判定する（合計が閾値超でも種類在庫0・僅少を見逃さない）。
    // 異常在庫の商品は従来どおり僅少から分離し、既知の種類在庫は不明な兄弟種類があっても数える
    const low = findLowStock(items.filter((it) => !anomaly(it)) as never, threshold).length;
    const decimalStock = items.filter((it) => stockAnomalies(it).decimal).length;
    const negativeStock = items.filter((it) => stockAnomalies(it).negative || hasNegativeStock(it)).length;
    const unknownStock = items.filter((it) => stockUnknown(it)).length; // #597
    const truncated = items.length >= 100 ? 1 : 0; // #577 満杯は続きがある可能性を開示
    const anomalyNote = (decimalStock || negativeStock) ? `（小数在庫${decimalStock}件・負在庫${negativeStock}件は僅少に含めていません）` : "";
    return { ...base, summary: `在庫${threshold}以下の商品・種類が${low}件あります${anomalyNote}（先頭100件中${truncated ? "、取得上限のため途中集計" : ""}）`, detail: { low_stock: low, stock_unknown: unknownStock, decimal_stock: decimalStock, negative_stock: negativeStock, checked: items.length, truncated } };
  }
  const data = await client.post<{ orders: OrderLike[]; pagination?: { has_next?: boolean } }>("/api/orders/search", {
    limit: 200, page: 1, sort: "ordered_desc",
  });
  // 判定65: 不正応答（null・orders非配列）は型エラーでなく明示エラーにする
  if (!data || typeof data !== "object" || !Array.isArray(data.orders)) throw new Error(`${jobName}: 注文検索の応答形式が不正です（orders配列がありません）`);
  const orders = normalizeOrders(data.orders) as OrderLike[];
  // #542 pagination欠落でも満杯（200件）なら続きがある可能性として打ち切り開示する
  const pageTruncated = data.pagination?.has_next === true || (data.pagination?.has_next === undefined && (data.orders?.length ?? 0) >= 200);
  if (job.task === "undispatched_check") {
    const undispatched = findUndispatched(orders as never, now).length;
    return { ...base, summary: `未発送の注文が${undispatched}件あります（直近200件中${pageTruncated ? "、取得上限のため途中集計" : ""}）`, detail: { undispatched, checked: orders.length, truncated: pageTruncated ? 1 : 0 } };
  }
  // 本日判定はJST日付で行う（#96）。ordered_at のUTC日付と混同しない。
  const today = jstToday(now);
  const todays = orders.filter((o) => o.ordered_at && jstDate(o.ordered_at) === today && !isCancelled(o));
  const totalMissing = todays.filter((o) => orderTotalValue(o)===null).length; // #599 欠落を0円に混ぜず開示
  const total = todays.reduce((sum, o) => sum + (orderTotalValue(o) ?? 0), 0);
  // #477: 直近200件の中に本日より前の注文があれば本日分は全件取得済み（has_nextでも途中集計でない）
  const oldest = orders.map((o)=>o.ordered_at?jstDate(o.ordered_at):"").filter(Boolean).sort()[0];
  const truncatedToday = pageTruncated && orders.length >= 200 && (!oldest || oldest >= today); // #542
  return { ...base, summary: `本日の売上は${todays.length}件・合計${total}円です${totalMissing?`（合計金額が欠落した注文${totalMissing}件は含めていません）`:""}（直近200件中${truncatedToday ? "、取得上限のため途中集計" : ""}）`, detail: { orders: todays.length, total, total_missing_orders: totalMissing, checked: orders.length, truncated: truncatedToday ? 1 : 0 } };
}

/**
 * スケジューラ本体。タイマーは注入可能（テスト用）。
 * 同一ジョブの重なり実行は防ぎ、失敗しても次回は継続する。
 */
export class Scheduler {
  private timers = new Map<string, ReturnType<typeof setTimeout>>(); // #783 ジョブごとにタイマー1本
  private running = new Set<string>();
  private lastRun = new Map<string, Date>();
  private started = false;
  private stopped = false;

  constructor(
    // #559 クライアント実体か、実行ごとに解決する関数。index側は初期解決した
    // default実体に固定したクライアントを渡し、プロファイル切替と混線させない。
    private client: BaseClient | (() => BaseClient),
    private jobs: ScheduleJob[],
    private onResult: (result: ScheduleRunResult) => void,
    private onError: (job: ScheduleJob, error: Error) => void = () => {},
    private nowFn: () => Date = () => new Date(),
  ) {
    // 判定67/68: 直接生成でも設定JSONと同じ検証を通す（重複名・不正な
    // schedule/task/name/threshold・未知キー・空配列）。不正ジョブで
    // start() が途中までタイマーを張って止まる事態を防ぐ。
    if (!Array.isArray(jobs)) throw new Error("スケジュール設定は配列で指定してください");
    this.jobs = parseScheduleConfig(JSON.stringify(jobs));
  }

  start(): void {
    if (this.started) return; // #577 二重startでタイマーを増やさない
    this.started = true; this.stopped = false;
    for (const job of this.jobs) this.arm(job);
  }

  stop(): void {
    this.stopped = true; this.started = false; // #577 実行中ジョブ完了後の再armも止める
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private arm(job: ScheduleJob, fixedTarget?: Date): void {
    if (this.stopped || !this.started) return;
    // #783 実行中stop→startで張られたタイマーと、完了後の再armが重ならないよう
    // 既存タイマーは置き換える（ジョブごと常に1本）。
    const existing = this.timers.get(job.name);
    if (existing !== undefined) { clearTimeout(existing); this.timers.delete(job.name); }
    const now = this.nowFn();
    // #595 setTimeout上限（約24.8日）を超える間隔（最大31日）は、目標時刻を固定して
    // 残り時間で再armする。目標を再計算すると31日間隔が永遠に発火しない。
    const next = fixedTarget ?? nextRunAt(job.schedule, now, this.lastRun.get(job.name));
    const delay = Math.max(0, next.getTime() - now.getTime());
    const capped = Math.min(delay, 2_147_483_647);
    const timer = setTimeout(() => {
      if (this.timers.get(job.name) === timer) this.timers.delete(job.name); // #577/#783 発火済みタイマーを溜めない
      if (this.stopped) return;
      if (delay > capped) { this.arm(job, next); return; }
      void this.fire(job).finally(() => this.arm(job));
    }, capped);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.timers.set(job.name, timer);
  }

  /** 即時実行（手動トリガー・テスト用）。重なり実行はしない。 */
  async fire(job: ScheduleJob): Promise<ScheduleRunResult | null> {
    if (this.running.has(job.name)) return null;
    this.running.add(job.name);
    const reportError = (e: unknown) => {
      if (this.stopped) return;
      try { this.onError(job, e instanceof Error ? e : new Error(String(e))); } catch { /* 判定65 エラーハンドラ例外でfireを落とさない */ }
    };
    try {
      const client = typeof this.client === "function" ? (this.client as () => BaseClient)() : this.client;
      const result = await runScheduledJob(client, job, this.nowFn());
      this.lastRun.set(job.name, this.nowFn());
      // 判定65: 結果ハンドラ例外はジョブ失敗と区別し、成功結果は返す
      if (!this.stopped) { try { this.onResult(result); } catch (e) { reportError(e); } }
      return result;
    } catch (e) {
      reportError(e);
      return null;
    } finally {
      this.running.delete(job.name);
    }
  }
}
