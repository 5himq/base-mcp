/**
 * BASE API v2 クライアント（読み取り専用）。
 *
 * - Personal Access Token は環境変数 BASE_ACCESS_TOKEN から読む。
 *   トークンの値をログ・エラー・戻り値に含めることは絶対にしない。
 * - 2027年1月からのレート制限（ショップ単位60リクエスト/分）を見越し、
 *   クライアント側で最小間隔を空け、429 は Retry-After を尊重して再試行する。
 */

import { TtlCache, cacheTtlForPath, newMetrics, metricsSummary, backoffMs, type Metrics } from "./quality.js";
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
}

export class BaseApiError extends Error {
  readonly status: number;
  readonly problemType?: string;
  constructor(status: number, message: string, problemType?: string) {
    super(message);
    this.name = "BaseApiError";
    this.status = status;
    this.problemType = problemType;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class BaseClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private lastRequestAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new TtlCache<unknown>();
  readonly metrics: Metrics = newMetrics();
  metricsSummary() { return { ...metricsSummary(this.metrics), cache: this.cache.stats() }; }
  clearCache() { this.cache.clear(); }

  constructor(options: BaseClientOptions = {}) {
    const token = options.token ?? process.env.BASE_ACCESS_TOKEN;
    if (!token) {
      throw new Error(
        "環境変数 BASE_ACCESS_TOKEN が設定されていません。" +
          "BASE Developers（https://developers.thebase.com）で Personal Access Token を発行し、" +
          "MCPクライアントの設定で環境変数として渡してください。トークンをコードや設定ファイルに直書きしないでください。",
      );
    }
    this.token = token;
    this.baseUrl = (options.baseUrl ?? process.env.BASE_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 1100;
    this.maxRetries = options.maxRetries ?? 2;
    this.sleepFn = options.sleepFn ?? sleep;
  }

  /** トークンが渡っているかだけを返す（セットアップ診断用。値は決して返さない）。 */
  hasToken(): boolean {
    return this.token.trim().length > 0;
  }

  /** GET リクエスト。クエリパラメータは undefined を除外する。 */
  async get<T>(path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) params.set(k, String(v));
    }
    const qs = params.toString();
    const full = qs ? `${path}?${qs}` : path;
    const ttl = process.env.BASE_MCP_CACHE === "0" ? 0 : cacheTtlForPath(path);
    if (ttl > 0) { const hit = this.cache.get(full); if (hit !== undefined) return hit as T; }
    const data = await this.request<T>("GET", full);
    if (ttl > 0) this.cache.set(full, data, ttl);
    return data;
  }

  /** POST リクエスト。 */
  async post<T>(path: string, body: unknown): Promise<T> {
    this.cache.clear();
    return this.request<T>("POST", path, body);
  }

  /** PUT リクエスト（在庫設定・ショップメモ等の安全な書き込みに使う）。 */
  async put<T>(path: string, body?: unknown): Promise<T> {
    this.cache.clear();
    return this.request<T>("PUT", path, body);
  }

  /** DELETE リクエスト。現時点ではツールから公開していない（将来の明示有効化用）。 */
  async delete<T>(path: string): Promise<T> {
    return this.request<T>("DELETE", path);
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
        try {
          this.metrics.requests++;
          res = await this.fetchFn(`${this.baseUrl}${path}`, {
            method,
            headers: {
              Authorization: `Bearer ${this.token}`,
              Accept: "application/json",
              ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
        } catch (e) {
          if (attempt < this.maxRetries) {
            attempt++;
            this.metrics.retries++; await this.sleepFn(backoffMs(attempt));
            continue;
          }
          throw new BaseApiError(0, `BASE API への接続に失敗しました: ${(e as Error).message}`);
        }

        this.metrics.total_ms += Date.now() - t0;
        this.metrics.by_status[String(res.status)] = (this.metrics.by_status[String(res.status)] ?? 0) + 1;
        if (!res.ok) this.metrics.errors++;
        if (res.ok) {
          if (res.status === 204) return undefined as T;
          return (await res.json()) as T;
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

        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < this.maxRetries) {
          attempt++;
          const retryAfter = Number(res.headers.get("retry-after"));
          this.metrics.retries++; const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs(attempt);
          await this.sleepFn(waitMs);
          continue;
        }

        throw new BaseApiError(res.status, errorMessageJa(res.status, detail), problemType);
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
  return detail ? `${base} 詳細: ${detail}` : base;
}
