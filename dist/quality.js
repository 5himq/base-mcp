/** 外部評価（2026-12-13）対応 #71-81: 品質・効率・信頼性。 */
export class TtlCache {
    ttlMs;
    now;
    m = new Map();
    hits = 0;
    misses = 0;
    constructor(ttlMs = 60_000, now = Date.now) {
        this.ttlMs = ttlMs;
        this.now = now;
    }
    get(k) {
        const e = this.m.get(k);
        if (!e || e.exp <= this.now()) {
            this.misses++;
            this.m.delete(k);
            return undefined;
        }
        this.hits++;
        return e.v;
    }
    set(k, v, ttlMs = this.ttlMs) { this.m.set(k, { v, exp: this.now() + ttlMs }); }
    clear() { this.m.clear(); }
    stats() { return { hits: this.hits, misses: this.misses, size: this.m.size }; }
}
/** 鮮度重要（注文・在庫含む商品一覧）は短く、カテゴリ等は長く。 */
export function cacheTtlForPath(path) {
    if (path.startsWith("/api/categories") || path.startsWith("/api/user"))
        return 300_000;
    if (path.startsWith("/api/items"))
        return 30_000;
    return 0; // orders等はキャッシュしない
}
export function pickFields(value, fields) {
    if (!fields?.length)
        return value;
    if (Array.isArray(value))
        return value.map((v) => pickFields(v, fields));
    if (value && typeof value === "object") {
        const o = {};
        for (const f of fields)
            if (f in value)
                o[f] = value[f];
        return o;
    }
    return value;
}
/** 前回との差分（idキー配列・オブジェクト）。 */
export function diffValues(prev, next) {
    if (JSON.stringify(prev) === JSON.stringify(next))
        return { unchanged: true };
    if (Array.isArray(prev) && Array.isArray(next)) {
        const key = (x) => String(x?.id ?? x?.item_id ?? JSON.stringify(x));
        const pm = new Map(prev.map((x) => [key(x), x])), nm = new Map(next.map((x) => [key(x), x]));
        return {
            added: next.filter((x) => !pm.has(key(x))),
            removed_ids: [...pm.keys()].filter((k) => !nm.has(k)),
            changed: next.filter((x) => pm.has(key(x)) && JSON.stringify(pm.get(key(x))) !== JSON.stringify(x)),
        };
    }
    if (prev && next && typeof prev === "object" && typeof next === "object") {
        const o = {};
        for (const k of new Set([...Object.keys(prev), ...Object.keys(next)]))
            if (JSON.stringify(prev[k]) !== JSON.stringify(next[k]))
                o[k] = next[k];
        return o;
    }
    return { before: prev, after: next };
}
export const newMetrics = () => ({ requests: 0, errors: 0, retries: 0, total_ms: 0, by_status: {} });
export function metricsSummary(m) {
    return { ...m, avg_ms: m.requests ? Math.round(m.total_ms / m.requests) : 0, error_rate: m.requests ? +(m.errors / m.requests).toFixed(4) : 0 };
}
/** 構造化レスポンス統一エンベロープ。 */
export const envelope = (data, meta = {}) => ({ ok: true, data, meta });
/** 一括操作の部分成功を明示（途中失敗でも成功分を捨てない）。 */
export async function runBulk(items, fn) {
    const results = [];
    for (let i = 0; i < items.length; i++) {
        try {
            results.push({ index: i, ok: true, result: await fn(items[i], i) });
        }
        catch (e) {
            results.push({ index: i, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { total: items.length, succeeded, failed: items.length - succeeded, partial: succeeded > 0 && succeeded < items.length, results };
}
const TOOL_HINTS = [
    [/売上|sales/, ["sales_summary", "sales_report", "best_sellers"]],
    [/未発送|発送|注文/, ["search_orders", "notify_undispatched", "get_order"]],
    [/在庫|売り切れ/, ["low_stock_items", "list_items", "bulk_update_stock"]],
    [/商品.*(説明|コピー|文章)/, ["suggest_item_copy", "get_item"]],
    [/価格|値段/, ["suggest_price", "competitor_price_check"]],
    [/改善|分析|インサイト/, ["shop_insights", "shop_overview", "category_insights"]],
    [/カテゴリ/, ["list_categories", "category_insights"]],
    [/顧客|リピート/, ["customer_insights", "dormant_customers"]],
];
export function recommendTools(query) {
    const out = [];
    for (const [re, tools] of TOOL_HINTS)
        if (re.test(query))
            for (const t of tools)
                if (!out.includes(t))
                    out.push(t);
    return out.length ? out : ["shop_overview", "get_shop", "shop_insights"];
}
/** 指数バックオフ＋ジッター（Retry-After優先は呼び出し側）。 */
export function backoffMs(attempt, rand = Math.random) {
    return Math.min(30_000, 500 * 2 ** attempt) + Math.floor(rand() * 250);
}
//# sourceMappingURL=quality.js.map