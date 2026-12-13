/**
 * BASE API v2 クライアント（読み取り専用）。
 *
 * - Personal Access Token は環境変数 BASE_ACCESS_TOKEN から読む。
 *   トークンの値をログ・エラー・戻り値に含めることは絶対にしない。
 * - 2027年1月からのレート制限（ショップ単位60リクエスト/分）を見越し、
 *   クライアント側で最小間隔を空け、429 は Retry-After を尊重して再試行する。
 */

import { TtlCache, cacheTtlForPath, newMetrics, metricsSummary, backoffMs, type Metrics } from "./quality.js";
import { envDisabled } from "./env.js";
import { readFileSync } from "node:fs";
export const DEFAULT_BASE_URL = "https://apiv2.thebase.com";

export interface BaseClientOptions {
  /** Personal Access Token。未指定時は環境変数 BASE_ACCESS_TOKEN を読む。 */
  token?: string;
  /** API ベースURL（テスト時にモックへ差し替える）。 */
  baseUrl?: string;
  /** fetch 実装（テスト時にモックへ差し替える）。 */
  fetchFn?: typeof fetch;
  /** リクエスト間の最小間隔ミリ秒（既定 1100ms ≒ 54回/分で上限60回/分に余裕を持たせる）。 */
  minIntervalMs?: number;
  /** 429 / 5xx の最大再試行回数（既定 2）。 */
  maxRetries?: number;
  /** 待機関数（テスト時に差し替える）。 */
  sleepFn?: (ms: number) => Promise<void>;
  /** 1リクエストのタイムアウト（既定30秒、#87）。 */
  timeoutMs?: number;
}

export class BaseApiError extends Error {
  readonly status: number;
  readonly problemType?: string;
  /** 書き込みが実行されたかどうか不明な失敗か（#83）。 */
  readonly outcomeUnknown: boolean;
  constructor(status: number, message: string, problemType?: string, outcomeUnknown = false) {
    super(message);
    this.name = "BaseApiError";
    this.status = status;
    this.problemType = problemType;
    this.outcomeUnknown = outcomeUnknown;
  }
}

/** Retry-After（秒数 / HTTP-date）をミリ秒へ。上限60秒（#87）。不正値は null。 */
export function parseRetryAfterMs(header: string | null, nowMs: number = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(60_000, Number(trimmed) * 1000);
  const at = Date.parse(trimmed);
  if (Number.isFinite(at)) return Math.min(60_000, Math.max(0, at - nowMs));
  return null;
}

const WRITE_UNKNOWN_NOTE =
  "書き込みが実行されたかどうかは不明です（結果不明）。自動再試行はしていません（非冪等な書き込みの二重実行防止）。" +
  "同じリクエストを再送する前に、対象を取得して現在の状態を確認してください。";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class BaseClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private lastRequestAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new TtlCache<unknown>();
  private cacheGeneration = 0;
  private inflight = new Map<string,{gen:number;promise:Promise<unknown>}>(); // #255/#286: 書き込み前のGETへ相乗り・再キャッシュしない
  readonly metrics: Metrics = newMetrics();
  metricsSummary() { return { ...metricsSummary(this.metrics), cache: this.cache.stats() }; }
  clearCache() { this.cacheGeneration++; this.cache.clear(); }

  constructor(options: BaseClientOptions = {}) {
    let token = (options.token ?? process.env.BASE_ACCESS_TOKEN)?.trim();
    if (!token && process.env.BASE_ACCESS_TOKEN_FILE) {
      try { token = readFileSync(process.env.BASE_ACCESS_TOKEN_FILE, "utf8").trim(); }
      catch { throw new Error("BASE_ACCESS_TOKEN_FILE のファイルを読み取れませんでした。パスと権限を確認してください（内容は表示しません）。"); }
    }
    if (!token) {
      throw new Error(
        "環境変数 BASE_ACCESS_TOKEN が設定されていません。" +
          "BASE Developers（https://developers.thebase.com）で Personal Access Token を発行し、" +
          "MCPクライアントの設定で環境変数として渡してください。トークンをコードや設定ファイルに直書きしないでください。",
      );
    }
    this.token = token;
    const rawBase = (options.baseUrl ?? process.env.BASE_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    if (options.baseUrl === undefined) { // #271 env経由の送信先固定（コード注入のモックは対象外、localhost例外）
      let u: URL; try { u = new URL(rawBase); } catch { throw new Error("BASE_API_BASE_URL がURLとして不正です。"); }
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      if (u.username||u.password||u.search||u.hash||(u.pathname!=="/"&&u.pathname!=="")) throw new Error("BASE_API_BASE_URL は origin のみ許可します（パス・クエリ・userinfo不可）。");
      if (!local && (u.protocol !== "https:" || u.hostname !== "apiv2.thebase.com"))
        throw new Error("BASE_API_BASE_URL は https://apiv2.thebase.com のみ許可します（トークンの誤送信防止。localhostはモック用に許可）。");
    }
    this.baseUrl = rawBase;
    this.fetchFn = options.fetchFn ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 1100;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleepFn = options.sleepFn ?? sleep;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** トークンが渡っているかだけを返す（セットアップ診断用。値は決して返さない）。 */
  hasToken(): boolean {
    return this.token.trim().length > 0;
  }

  /** GET リクエスト。クエリパラメータは undefined を除外する。 */
  async get<T>(path: string, query: Record<string, string | number | boolean | undefined> = {}, opts: { noCache?: boolean } = {}): Promise<T> { // #320 再照合用バイパス
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query).sort(([a],[b])=>a.localeCompare(b))) {
      if (v !== undefined) params.set(k, String(v));
    }
    const qs = params.toString();
    const full = qs ? `${path}?${qs}` : path;
    const ttl = opts.noCache || envDisabled(process.env.BASE_MCP_CACHE) ? 0 : cacheTtlForPath(path);
    if (ttl > 0) { const hit = this.cache.get(full); if (hit !== undefined) return structuredClone(hit) as T; const inflight=this.inflight.get(full); if(inflight && inflight.gen===this.cacheGeneration) return structuredClone(await inflight.promise) as T; }
    const gen = this.cacheGeneration;
    const req=this.request<T>("GET", full);
    if(ttl>0)this.inflight.set(full,{gen,promise:req as Promise<unknown>});
    try{ const data = await req;
    if (ttl > 0 && gen === this.cacheGeneration) this.cache.set(full, structuredClone(data), ttl);
    return data; } finally { if(this.inflight.get(full)?.promise===req) this.inflight.delete(full); }
  }

  /** POST リクエスト。 */
  async post<T>(path: string, body: unknown): Promise<T> {
    if (!path.startsWith("/api/orders/search")) this.clearCache(); // #272 読み取り専用検索で全消去しない
    return this.request<T>("POST", path, body);
  }

  /** PUT リクエスト（在庫設定・ショップメモ等の安全な書き込みに使う）。 */
  async put<T>(path: string, body?: unknown): Promise<T> {
    this.clearCache();
    return this.request<T>("PUT", path, body);
  }

  /** DELETE リクエスト。実行後（失敗・結果不明時も含む）にキャッシュを消去する（#92）。 */
  async delete<T>(path: string): Promise<T> {
    this.clearCache(); // #272 削除中に古いキャッシュを返さない
    try { return await this.request<T>("DELETE", path); }
    finally { this.clearCache(); }
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    // 直列化して最小間隔を守る（並列呼び出しでもレート制限を超えない）。
    const run = async (): Promise<T> => {
      let attempt = 0;
      for (;;) {
        const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
        if (wait > 0) await this.sleepFn(wait);
        this.lastRequestAt = Date.now();

        let res: Response;
        const t0 = Date.now();
        // #83: 自動再試行は冪等なGETのみ。書き込み（POST/PUT/DELETE）は
        // 結果不明のまま再送すると二重実行になるため再試行しない。
        const idempotent = method === "GET" || (method === "POST" && path.startsWith("/api/orders/search")); // 注文検索は読み取り専用POST
        try {
          this.metrics.requests++;
          res = await this.fetchFn(`${this.baseUrl}${path}`, {
            method,
            signal: AbortSignal.timeout(this.timeoutMs),
            headers: {
              Authorization: `Bearer ${this.token}`,
              Accept: "application/json",
              ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
        } catch (e) {
          this.metrics.errors++; // #288: 接続失敗・タイムアウトも試行単位でエラーに数える
          this.metrics.total_ms += Date.now() - t0; // #262: 接続失敗・タイムアウトも平均応答に含める
          if (idempotent && attempt < this.maxRetries) {
            attempt++;
            this.metrics.retries++; await this.sleepFn(backoffMs(attempt));
            continue;
          }
          const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
          const reason = timedOut
            ? `BASE API へのリクエストがタイムアウトしました（${Math.round(this.timeoutMs / 1000)}秒）。`
            : `BASE API への接続に失敗しました: ${(e as Error).message}`;
          throw new BaseApiError(0, idempotent ? reason : `${reason}${WRITE_UNKNOWN_NOTE}`, undefined, !idempotent);
        }

        this.metrics.total_ms += Date.now() - t0;
        this.metrics.by_status[String(res.status)] = (this.metrics.by_status[String(res.status)] ?? 0) + 1;
        if (!res.ok) this.metrics.errors++;
        if (res.ok) {
          if (res.status === 204) return undefined as T;
          let text: string;
          try { text = await res.text(); } catch (e) { this.metrics.errors++; // #288 本文読み取り失敗
            if (idempotent && attempt < this.maxRetries) { attempt++; this.metrics.retries++; await this.sleepFn(backoffMs(attempt)); continue; }
            throw new BaseApiError(res.status, `BASE API 応答本文の読み取りに失敗しました。${idempotent?"時間をおいて再試行してください。":WRITE_UNKNOWN_NOTE}`, undefined, !idempotent);
          }
          if (text.length > 20_000_000) { this.metrics.errors++; throw new BaseApiError(res.status, "BASE API 応答が大きすぎるため処理を中止しました。", undefined, !idempotent); } // #390
          if (text.trim() === "") return undefined as T;
          try {
            return JSON.parse(text) as T;
          } catch {
            this.metrics.errors++; // #288 非JSON応答
            // #87: 非JSON応答は成功として扱わずエラー化する。
            throw new BaseApiError(
              res.status,
              `BASE API がJSONでない応答を返しました（HTTP ${res.status}）。` +
                (idempotent ? "時間をおいて再試行してください。" : WRITE_UNKNOWN_NOTE),
              undefined,
              !idempotent,
            );
          }
        }

        // エラーは RFC 9457 Problem Details 形式。
        let problemType: string | undefined;
        let detail: string | undefined;
        try {
          const problem = (await res.json()) as { type?: string; title?: string; detail?: string };
          problemType = problem.type;
          detail = problem.detail ?? problem.title;
        } catch {
          // JSONでないエラー本文は無視する（本文をそのまま出さない）。
        }

        const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
        if (idempotent && retryable && attempt < this.maxRetries) {
          attempt++;
          this.metrics.retries++;
          const waitMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? backoffMs(attempt);
          await this.sleepFn(waitMs);
          continue;
        }

        const unknown = !idempotent && retryable;
        throw new BaseApiError(
          res.status,
          errorMessageJa(res.status, detail) + (unknown ? WRITE_UNKNOWN_NOTE : ""),
          problemType,
          unknown,
        );
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function errorMessageJa(status: number, detail?: string): string {
  const base = (() => {
    switch (status) {
      case 400:
        return "リクエストの形式が正しくありません（400）。パラメータを確認してください。";
      case 401:
        return "認証に失敗しました（401）。Personal Access Token の有効期限切れ、または未設定の可能性があります。BASE Developers で新しいトークンを発行して差し替えてください。";
      case 403:
        return "権限がありません（403）。トークンに必要なスコープ（user.read / items.read / orders.read）が含まれているか確認してください。スコープは発行後に変更できないため、不足している場合は新しいトークンを発行してください。";
      case 404:
        return "対象が見つかりませんでした（404）。IDや注文キーが正しいか確認してください。";
      case 429:
        return "レート制限に達しました（429）。しばらく待ってから再試行してください（2027年1月から60リクエスト/分の制限が導入予定です）。";
      default:
        return status >= 500
          ? `BASE API 側でエラーが発生しました（${status}）。時間をおいて再試行してください。`
          : `BASE API エラー（${status}）。`;
    }
  })();
  const safe=detail?.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,"***").replace(/\d[\d-]{8,}\d/g,"***").slice(0,200); return safe ? `${base} 詳細: ${safe}` : base;
}
