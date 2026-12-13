/**
 * BASE API v2 クライアント（読み取り専用）。
 *
 * - Personal Access Token は環境変数 BASE_ACCESS_TOKEN から読む。
 *   トークンの値をログ・エラー・戻り値に含めることは絶対にしない。
 * - 2027年1月からのレート制限（ショップ単位60リクエスト/分）を見越し、
 *   クライアント側で最小間隔を空け、429 は Retry-After を尊重して再試行する。
 */
import { type Metrics } from "./quality.js";
export declare const DEFAULT_BASE_URL = "https://apiv2.thebase.com";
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
export declare class BaseApiError extends Error {
    readonly status: number;
    readonly problemType?: string;
    constructor(status: number, message: string, problemType?: string);
}
export declare class BaseClient {
    private readonly token;
    private readonly baseUrl;
    private readonly fetchFn;
    private readonly minIntervalMs;
    private readonly maxRetries;
    private readonly sleepFn;
    private lastRequestAt;
    private queue;
    private cache;
    readonly metrics: Metrics;
    metricsSummary(): {
        requests: number;
        errors: number;
        retries: number;
        total_ms: number;
        by_status: Record<string, number>;
        avg_ms: number;
        error_rate: number;
        cache: {
            hits: number;
            misses: number;
            size: number;
        };
    };
    clearCache(): void;
    constructor(options?: BaseClientOptions);
    /** トークンが渡っているかだけを返す（セットアップ診断用。値は決して返さない）。 */
    hasToken(): boolean;
    /** GET リクエスト。クエリパラメータは undefined を除外する。 */
    get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
    /** POST リクエスト。 */
    post<T>(path: string, body: unknown): Promise<T>;
    /** PUT リクエスト（在庫設定・ショップメモ等の安全な書き込みに使う）。 */
    put<T>(path: string, body?: unknown): Promise<T>;
    /** DELETE リクエスト。現時点ではツールから公開していない（将来の明示有効化用）。 */
    delete<T>(path: string): Promise<T>;
    private request;
}
