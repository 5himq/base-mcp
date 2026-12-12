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
