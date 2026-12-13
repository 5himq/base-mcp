/** 外部評価（2026-12-13）対応 #71-81: 品質・効率・信頼性。 */
export declare class TtlCache<V> {
    private ttlMs;
    private now;
    private m;
    hits: number;
    misses: number;
    constructor(ttlMs?: number, now?: () => number);
    get(k: string): V | undefined;
    set(k: string, v: V, ttlMs?: number): void;
    clear(): void;
    stats(): {
        hits: number;
        misses: number;
        size: number;
    };
}
/** 鮮度重要（注文・在庫含む商品一覧）は短く、カテゴリ等は長く。 */
export declare function cacheTtlForPath(path: string): number;
export declare function pickFields(value: unknown, fields?: string[]): unknown;
/** 前回との差分（idキー配列・オブジェクト）。 */
export declare function diffValues(prev: unknown, next: unknown): unknown;
export interface Metrics {
    requests: number;
    errors: number;
    retries: number;
    total_ms: number;
    by_status: Record<string, number>;
}
export declare const newMetrics: () => Metrics;
export declare function metricsSummary(m: Metrics): {
    requests: number;
    errors: number;
    retries: number;
    total_ms: number;
    by_status: Record<string, number>;
    avg_ms: number;
    error_rate: number;
};
/** 構造化レスポンス統一エンベロープ。 */
export declare const envelope: (data: unknown, meta?: Record<string, unknown>) => {
    ok: boolean;
    data: unknown;
    meta: Record<string, unknown>;
};
/** 一括操作の部分成功を明示（途中失敗でも成功分を捨てない）。 */
export declare function runBulk<T>(items: T[], fn: (item: T, i: number) => Promise<unknown>): Promise<{
    total: number;
    succeeded: number;
    failed: number;
    partial: boolean;
    results: {
        index: number;
        ok: boolean;
        result?: unknown;
        error?: string;
    }[];
}>;
export declare function recommendTools(query: string): string[];
/** 指数バックオフ＋ジッター（Retry-After優先は呼び出し側）。 */
export declare function backoffMs(attempt: number, rand?: () => number): number;
