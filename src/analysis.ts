/**
 * ローカル計算による分析（BASE API に分析系エンドポイントがない空白を埋める）。
 * ここは純粋関数だけを置き、モックテストで検証する。
 */

export interface OrderSummaryLike {
  unique_key: string;
  status: string;
  ordered_at: string;
  item_count?: number;
  amounts?: { total?: number; subtotal?: number; shipping_fee?: number };
  delivery?: { dispatched_at?: string | null };
  payment?: { method?: string | null };
}

export interface SalesSummary {
  /** 集計対象の注文件数（キャンセル除外後）。 */
  order_count: number;
  /** キャンセル注文件数。 */
  cancelled_count: number;
  /** 売上合計（円、注文合計ベース、キャンセル除外）。 */
  total_sales: number;
  /** 商品小計合計（円、送料・手数料を除く）。 */
  subtotal_sales: number;
  /** 平均注文単価（円）。 */
  average_order_value: number;
  /** 販売点数合計。 */
  total_items: number;
  /** 未発送（発送待ち）注文件数。 */
  undispatched_count: number;
  /** 未発送注文のキー一覧（見落とし防止用、最大50件）。 */
  undispatched_keys: string[];
  /** 日別売上（JST日付 → 売上円・件数）。 */
  by_date: Record<string, { sales: number; orders: number }>;
  /** 決済手段別件数。 */
  by_payment_method: Record<string, number>;
  /** 注文状態別件数。 */
  by_status: Record<string, number>;
}

const UNDISPATCHED_STATUSES = new Set(["ordered", "unpaid", "unshippable", "shipping"]);

/** 注文一覧から売上サマリーをローカル計算する。 */
export function summarizeSales(orders: OrderSummaryLike[]): SalesSummary {
  const byDate: SalesSummary["by_date"] = {};
  const byPayment: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  let orderCount = 0;
  let cancelled = 0;
  let totalSales = 0;
  let subtotalSales = 0;
  let totalItems = 0;
  const undispatchedKeys: string[] = [];

  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    if (o.status === "cancelled") {
      cancelled++;
      continue;
    }
    orderCount++;
    const total = o.amounts?.total ?? 0;
    totalSales += total;
    subtotalSales += o.amounts?.subtotal ?? 0;
    totalItems += o.item_count ?? 0;

    const date = jstDate(o.ordered_at);
    byDate[date] ??= { sales: 0, orders: 0 };
    byDate[date].sales += total;
    byDate[date].orders += 1;

    const method = o.payment?.method ?? "unknown";
    byPayment[method] = (byPayment[method] ?? 0) + 1;

    if (UNDISPATCHED_STATUSES.has(o.status) && !o.delivery?.dispatched_at) {
      undispatchedKeys.push(o.unique_key);
    }
  }

  return {
    order_count: orderCount,
    cancelled_count: cancelled,
    total_sales: totalSales,
    subtotal_sales: subtotalSales,
    average_order_value: orderCount > 0 ? Math.round(totalSales / orderCount) : 0,
    total_items: totalItems,
    undispatched_count: undispatchedKeys.length,
    undispatched_keys: undispatchedKeys.slice(0, 50),
    by_date: byDate,
    by_payment_method: byPayment,
    by_status: byStatus,
  };
}

/** ISO 8601（UTC）日時を JST の YYYY-MM-DD に変換する。 */
export function jstDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

export interface ItemLike {
  id: number;
  name: string;
  stock: number;
  visible?: boolean;
  price?: number | null;
  variations?: Array<{ id: number; name?: string; stock: number }>;
}

export interface LowStockEntry {
  item_id: number;
  item_name: string;
  /** 種類名（種類単位で僅少な場合）。商品本体の場合は null。 */
  variation_name: string | null;
  stock: number;
  visible: boolean;
}

/** 在庫がしきい値以下の商品・種類を抽出する（売り切れ=0を含む）。 */
export function findLowStock(items: ItemLike[], threshold: number): LowStockEntry[] {
  const out: LowStockEntry[] = [];
  for (const item of items) {
    const variations = item.variations ?? [];
    if (variations.length > 0) {
      for (const v of variations) {
        if (v.stock <= threshold) {
          out.push({
            item_id: item.id,
            item_name: item.name,
            variation_name: v.name ?? `種類ID ${v.id}`,
            stock: v.stock,
            visible: item.visible ?? true,
          });
        }
      }
    } else if (item.stock <= threshold) {
      out.push({
        item_id: item.id,
        item_name: item.name,
        variation_name: null,
        stock: item.stock,
        visible: item.visible ?? true,
      });
    }
  }
  return out.sort((a, b) => a.stock - b.stock);
}

export interface ShopInsights {
  item_count: number;
  visible_count: number;
  hidden_count: number;
  sold_out_visible: Array<{ item_id: number; item_name: string }>;
  low_stock_count: number;
  /** 説明文が空の公開商品（検索・転換の改善候補）。 */
  no_detail_visible: Array<{ item_id: number; item_name: string }>;
  /** 画像がない公開商品。 */
  no_image_visible: Array<{ item_id: number; item_name: string }>;
  price_stats: { min: number | null; max: number | null; average: number | null };
  sales: SalesSummary;
  /** 日本語の改善提案（優先順）。 */
  recommendations: string[];
}

interface ItemDetailLike extends ItemLike {
  detail?: string | null;
  images?: unknown[];
}

/** 商品＋注文から運営改善の提案をローカル計算する。 */
export function analyzeShop(items: ItemDetailLike[], orders: OrderSummaryLike[], threshold = 5): ShopInsights {
  const visible = items.filter((i) => i.visible !== false);
  const hidden = items.filter((i) => i.visible === false);
  const soldOut = visible.filter((i) => i.stock === 0).map((i) => ({ item_id: i.id, item_name: i.name }));
  const noDetail = visible
    .filter((i) => !i.detail || i.detail.trim() === "")
    .map((i) => ({ item_id: i.id, item_name: i.name }));
  const noImage = visible
    .filter((i) => !i.images || i.images.length === 0)
    .map((i) => ({ item_id: i.id, item_name: i.name }));
  const prices = visible.map((i) => i.price).filter((p): p is number => typeof p === "number");
  const low = findLowStock(items, threshold);
  const sales = summarizeSales(orders);

  const recommendations: string[] = [];
  if (sales.undispatched_count > 0) recommendations.push(`未発送が${sales.undispatched_count}件あります。発送漏れ防止を最優先にしてください。`);
  if (soldOut.length > 0) recommendations.push(`公開中の売り切れが${soldOut.length}件あります。再入荷するか非公開化を検討してください。`);
  if (low.length > 0) recommendations.push(`在庫${threshold}以下の商品・種類が${low.length}件あります。補充優先順位を確認してください。`);
  if (noDetail.length > 0) recommendations.push(`説明文が空の公開商品が${noDetail.length}件あります。説明追加は検索と購入率の改善候補です。`);
  if (noImage.length > 0) recommendations.push(`画像がない公開商品が${noImage.length}件あります。画像追加を検討してください。`);
  if (hidden.length > 0) recommendations.push(`非公開商品が${hidden.length}件あります。下書きの公開忘れがないか確認してください。`);
  if (recommendations.length === 0) recommendations.push("大きな問題は見つかりませんでした。売上推移と在庫を定期確認してください。");

  return {
    item_count: items.length,
    visible_count: visible.length,
    hidden_count: hidden.length,
    sold_out_visible: soldOut.slice(0, 50),
    low_stock_count: low.length,
    no_detail_visible: noDetail.slice(0, 50),
    no_image_visible: noImage.slice(0, 50),
    price_stats: {
      min: prices.length ? Math.min(...prices) : null,
      max: prices.length ? Math.max(...prices) : null,
      average: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
    },
    sales,
    recommendations,
  };
}
