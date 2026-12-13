/** 外部評価（2026-12-13）対応 #71-81: 品質・効率・信頼性。 */
export class TtlCache<V> {
  private m = new Map<string, { v: V; exp: number }>();
  hits = 0; misses = 0;
  /** 件数上限（#92）。超過時は古いものから落とす。 */
  constructor(private ttlMs = 60_000, private now = Date.now, private maxEntries = 500) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e || e.exp <= this.now()) { this.misses++; this.m.delete(k); return undefined; }
    this.hits++; return e.v;
  }
  set(k: string, v: V, ttlMs = this.ttlMs) {
    this.m.delete(k); // 更新時は最新として扱う
    this.m.set(k, { v, exp: this.now() + ttlMs });
    while (this.m.size > this.maxEntries) {
      const oldest = this.m.keys().next().value;
      if (oldest === undefined) break;
      this.m.delete(oldest);
    }
  }
  clear() { this.m.clear(); }
  stats() { return { hits: this.hits, misses: this.misses, size: this.m.size }; }
}
/** 鮮度重要（注文・在庫含む商品一覧）は短く、カテゴリ等は長く。 */
export function cacheTtlForPath(path: string): number {
  if (path.startsWith("/api/item_categories") || path.startsWith("/api/user")) return 300_000;
  if (path.startsWith("/api/items")) return 30_000;
  return 0; // orders等はキャッシュしない
}
export function pickFields(value: unknown, fields?: string[]): unknown {
  if (!fields?.length) return value;
  if (Array.isArray(value)) return value.map((v) => pickFields(v, fields));
  if (value && typeof value === "object") {
    const o: Record<string, unknown> = {};
    for (const f of fields) if (f in (value as object)) o[f] = (value as Record<string, unknown>)[f];
    return o;
  }
  return value;
}
/** 前回との差分（idキー配列・オブジェクト）。 */
export function diffValues(prev: unknown, next: unknown): unknown {
  if (JSON.stringify(prev) === JSON.stringify(next)) return { unchanged: true };
  if (Array.isArray(prev) && Array.isArray(next)) {
    const key = (x: unknown) => String((x as { id?: unknown; item_id?: unknown })?.id ?? (x as { item_id?: unknown })?.item_id ?? JSON.stringify(x));
    const pm = new Map(prev.map((x) => [key(x), x])), nm = new Map(next.map((x) => [key(x), x]));
    return {
      added: next.filter((x) => !pm.has(key(x))),
      removed_ids: [...pm.keys()].filter((k) => !nm.has(k)),
      changed: next.filter((x) => pm.has(key(x)) && JSON.stringify(pm.get(key(x))) !== JSON.stringify(x)),
    };
  }
  if (prev && next && typeof prev === "object" && typeof next === "object") {
    const o: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(prev), ...Object.keys(next)]))
      if (JSON.stringify((prev as Record<string, unknown>)[k]) !== JSON.stringify((next as Record<string, unknown>)[k]))
        o[k] = (next as Record<string, unknown>)[k];
    return o;
  }
  return { before: prev, after: next };
}
export interface Metrics { requests: number; errors: number; retries: number; total_ms: number; by_status: Record<string, number>; }
export const newMetrics = (): Metrics => ({ requests: 0, errors: 0, retries: 0, total_ms: 0, by_status: {} });
export function metricsSummary(m: Metrics) {
  return { ...m, avg_ms: m.requests ? Math.round(m.total_ms / m.requests) : 0, error_rate: m.requests ? +(m.errors / m.requests).toFixed(4) : 0 };
}
/** 構造化レスポンス統一エンベロープ。 */
export const envelope = (data: unknown, meta: Record<string, unknown> = {}) => ({ ok: true, data, meta });
/** 一括操作の部分成功を明示（途中失敗でも成功分を捨てない）。 */
export async function runBulk<T>(items: T[], fn: (item: T, i: number) => Promise<unknown>) {
  const results: Array<{ index: number; ok: boolean; result?: unknown; error?: string }> = [];
  for (let i = 0; i < items.length; i++) {
    try { results.push({ index: i, ok: true, result: await fn(items[i], i) }); }
    catch (e) { results.push({ index: i, ok: false, error: e instanceof Error ? e.message : String(e) }); }
  }
  const succeeded = results.filter((r) => r.ok).length;
  return { total: items.length, succeeded, failed: items.length - succeeded, partial: succeeded > 0 && succeeded < items.length, results };
}
const TOOL_HINTS: Array<[RegExp, string[]]> = [
  [/売上|sales/, ["sales_summary", "sales_report", "best_sellers", "order_value_distribution"]],
  [/送料/, ["shipping_fee_analysis"]],
  [/まとめ買い|点数/, ["order_item_count_distribution"]],
  [/未発送|発送|注文/, ["search_orders", "notify_undispatched", "get_order"]],
  [/在庫|売り切れ/, ["low_stock_items", "list_items", "bulk_update_stock"]],
  [/商品.*(説明|コピー|文章)/, ["suggest_item_copy", "get_item"]],
  [/価格|値段/, ["suggest_price", "competitor_price_check"]],
  [/改善|分析|インサイト/, ["shop_insights", "shop_overview", "category_insights"]],
  [/カテゴリ/, ["list_categories", "category_insights"]],
  [/書き出し|バックアップ|移行|棚卸し|CSV/, ["export_catalog", "validate_item_csv"]],
  [/複製|コピー|クローン/, ["clone_item_draft", "create_item_draft"]],
  [/入荷|在庫.*(増|減|調整)/, ["adjust_stock", "update_stock", "low_stock_items"]],
  [/最新.*(取得|状態)|キャッシュ/, ["clear_cache", "shop_overview"]],
  [/顧客|リピート/, ["customer_insights", "dormant_customers"]],
  [/需要予測|発注.*(量|数)|欠品.*予測/, ["demand_forecast_plan", "reorder_suggestions"]],
  [/価格階段|価格帯.*設計|松竹梅/, ["price_ladder_plan", "assortment_gap_plan"]],
  [/LTV|生涯価値|上位顧客.*集中/, ["customer_ltv_plan", "revenue_concentration_plan"]],
  [/季節|ピーク月/, ["seasonal_item_plan", "seasonal_forecast"]],
  [/SLA|発送.*(日数|遅れ|所要)/, ["fulfillment_sla_plan", "fulfillment_aging"]],
  [/損益分岐|キャンペーン.*費用/, ["campaign_roi_plan"]],
  [/送料無料.*ライン|無料ライン/, ["free_shipping_threshold_plan"]],
  [/作業キュー|優先順位.*作業|今日.*やること/, ["work_queue_plan"]],
  [/セット販売|同時購入|バンドル/, ["bundle_candidate_plan"]],
  [/発売準備|公開.*準備.*チェック/, ["launch_readiness_checklist"]],
];
export function recommendTools(query: string): string[] {
  const out: string[] = [];
  for (const [re, tools] of TOOL_HINTS) if (re.test(query)) for (const t of tools) if (!out.includes(t)) out.push(t);
  return out.length ? out : ["shop_overview", "get_shop", "shop_insights"];
}
/** 指数バックオフ＋ジッター（Retry-After優先は呼び出し側）。 */
export function backoffMs(attempt: number, rand = Math.random): number {
  return Math.min(30_000, 500 * 2 ** attempt) + Math.floor(rand() * 250);
}
