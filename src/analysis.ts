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

    if (UNDISPATCHED_STATUSES.has(o.status) && !(o as any).dispatched && !(o as any).dispatched_at && !o.delivery?.dispatched_at) { // #341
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
  const effStock=(i:any)=>Array.isArray(i.variations)&&i.variations.length?i.variations.reduce((a:number,v:any)=>a+(Number(v.stock)||0),0):(i.stock??0); const soldOut = visible.filter((i) => effStock(i) === 0).map((i) => ({ item_id: i.id, item_name: i.name }));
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

export interface UndispatchedEntry {
  unique_key: string;
  status: string;
  ordered_at: string;
  /** 注文からの経過日数（JST日付差）。 */
  age_days: number;
  total: number;
}

/** 未発送注文を古い順に抽出する（個人情報は含めない）。 */
export function findUndispatched(orders: OrderSummaryLike[], now: Date = new Date()): UndispatchedEntry[] {
  const today = jstDate(now.toISOString());
  return orders
    .filter((o) => UNDISPATCHED_STATUSES.has(o.status) && !(o as any).dispatched && !(o as any).dispatched_at && !o.delivery?.dispatched_at) // #341
    .map((o) => ({
      unique_key: o.unique_key,
      status: o.status,
      ordered_at: o.ordered_at,
      age_days: Math.max(
        0,
        Math.round((Date.parse(today) - Date.parse(jstDate(o.ordered_at))) / 86_400_000),
      ),
      total: o.amounts?.total ?? 0,
    }))
    .sort((a, b) => b.age_days - a.age_days);
}

export interface CustomerInsights {
  order_count: number;
  /** メールアドレスが取れた注文数。 */
  identified_orders: number;
  unique_customers: number;
  repeat_customers: number;
  repeat_rate_percent: number;
  /** ハッシュ化IDごとの購入回数上位（生の個人情報は含めない）。 */
  top_repeat: Array<{ customer_hash: string; orders: number; total_sales: number; last_ordered_at: string }>;
  note: string;
}

interface OrderCustomerLike extends OrderSummaryLike {
  customer?: { mail_address?: string | null } | null;
}

interface CustomerAggregate {
  orders: number;
  total: number;
  last: string;
}

/**
 * 顧客単位の集計（customer_insights / dormant_customers 共通）。
 * キャンセル注文とメールアドレスが取れない注文は除外し、キーはハッシュ化IDのみ。
 * 生の個人情報は集計結果に残さない。
 */
function aggregateCustomers(
  orders: OrderCustomerLike[],
  hashFn: (mail: string) => string,
): { byHash: Map<string, CustomerAggregate>; identified: number } {
  const byHash = new Map<string, CustomerAggregate>();
  let identified = 0;
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    const mail = o.customer?.mail_address?.trim().toLowerCase();
    if (!mail) continue;
    identified++;
    const h = hashFn(mail);
    const cur = byHash.get(h) ?? { orders: 0, total: 0, last: o.ordered_at };
    cur.orders++;
    cur.total += o.amounts?.total ?? 0;
    if (o.ordered_at > cur.last) cur.last = o.ordered_at;
    byHash.set(h, cur);
  }
  return { byHash, identified };
}

/**
 * リピーター分析。メールアドレスは呼び出し側でハッシュ化した値だけを渡すこと。
 * ここではハッシュをキーに集計し、生の個人情報を一切返さない。
 */
export function analyzeCustomers(
  orders: OrderCustomerLike[],
  hashFn: (mail: string) => string,
): CustomerInsights {
  const { byHash, identified } = aggregateCustomers(orders, hashFn);
  const repeat = [...byHash.values()].filter((c) => c.orders >= 2);
  return {
    order_count: orders.filter((o) => o.status !== "cancelled").length,
    identified_orders: identified,
    unique_customers: byHash.size,
    repeat_customers: repeat.length,
    repeat_rate_percent: byHash.size ? Math.round((repeat.length / byHash.size) * 1000) / 10 : 0,
    top_repeat: [...byHash.entries()]
      .filter(([, c]) => c.orders >= 2)
      .sort((a, b) => b[1].orders - a[1].orders)
      .slice(0, 20)
      .map(([customer_hash, c]) => ({
        customer_hash,
        orders: c.orders,
        total_sales: c.total,
        last_ordered_at: c.last,
      })),
    note: "顧客はハッシュ化IDでのみ表示します。氏名・住所・メールアドレスそのものは返しません。",
  };
}

export interface DormantCustomer {
  /** ハッシュ化IDのみ（氏名・住所・メールアドレスそのものは含めない）。 */
  customer_hash: string;
  orders: number;
  total_sales: number;
  last_ordered_at: string;
  /** 最終購入日（JST）から基準日までの経過日数。 */
  days_since_last_order: number;
}

export interface DormantCustomers {
  threshold_days: number;
  /** 基準日（JST、YYYY-MM-DD）。 */
  as_of_date: string;
  order_count: number;
  identified_orders: number;
  unique_customers: number;
  dormant_count: number;
  /** 経過日数の長い順（同点は累計金額の大きい順）。 */
  customers: DormantCustomer[];
  note: string;
}

/**
 * 休眠顧客抽出。最終購入からの経過日数が thresholdDays 以上の顧客を、
 * ハッシュ化IDのみで返す（customer_insights と同じ集計を再利用）。
 * 取得範囲の外にある古い購入は見えないため、呼び出し側で期間指定に注意すること。
 */
export function findDormantCustomers(
  orders: OrderCustomerLike[],
  hashFn: (mail: string) => string,
  thresholdDays: number,
  now: Date = new Date(),
  limit = 50,
  minOrders = 1,
): DormantCustomers {
  const asOf = jstDate(now.toISOString());
  const scoped = orders.filter((o) => jstDate(o.ordered_at) <= asOf); // #379 基準日後の購入を混ぜない
  const { byHash, identified } = aggregateCustomers(scoped, hashFn);
  const all = [...byHash.entries()]
    .filter(([, c]) => c.orders >= minOrders)
    .map(([customer_hash, c]) => ({
      customer_hash,
      orders: c.orders,
      total_sales: c.total,
      last_ordered_at: c.last,
      days_since_last_order: Math.max(
        0,
        Math.round((Date.parse(asOf) - Date.parse(jstDate(c.last))) / 86_400_000),
      ),
    }))
    .filter((c) => c.days_since_last_order >= thresholdDays)
    .sort((a, b) => b.days_since_last_order - a.days_since_last_order || b.total_sales - a.total_sales);
  return {
    threshold_days: thresholdDays,
    as_of_date: asOf,
    order_count: scoped.filter((o) => o.status !== "cancelled").length, // #379
    identified_orders: identified,
    unique_customers: byHash.size,
    dormant_count: all.length,
    customers: all.slice(0, limit),
    note:
      "顧客はハッシュ化IDでのみ表示します。氏名・住所・メールアドレスそのものは返しません。" +
      "取得した注文範囲の外にある購入は見えないため、閾値より十分に古い ordered_from_date を指定してください" +
      "（範囲省略時は直近3ヶ月が対象で、それより前の最終購入は抽出できません）。",
  };
}

export interface OrderLineLike {
  item_id: number;
  title?: string;
  variation?: string | null;
  price?: number;
  amount?: number;
  total?: number;
  status?: string;
}
export interface OrderDetailLike extends OrderSummaryLike {
  lines?: OrderLineLike[];
  via?: string;
  referrer?: { site_domain?: string | null } | null;
  amounts?: OrderSummaryLike["amounts"] & {
    coupon_discount?: { amount?: number };
    coin_discount?: { amount?: number };
  };
}

/** 注文明細から売れ筋を集計する。キャンセル注文・明細は除外。 */
export function analyzeBestSellers(details: OrderDetailLike[], items: ItemLike[] = []) {
  const byItem = new Map<number, { item_id: number; title: string; quantity: number; sales: number; orders: number }>();
  for (const o of details) {
    if (o.status === "cancelled") continue;
    const seen = new Set<number>();
    for (const line of o.lines ?? []) {
      if (line.status === "cancelled" || (line.amount ?? 0) <= 0) continue; // #343
      const cur = byItem.get(line.item_id) ?? { item_id: line.item_id, title: line.title ?? `商品ID ${line.item_id}`, quantity: 0, sales: 0, orders: 0 };
      cur.quantity += line.amount ?? 0;
      cur.sales += line.total ?? (line.price ?? 0) * (line.amount ?? 0);
      if (!seen.has(line.item_id)) { cur.orders++; seen.add(line.item_id); }
      byItem.set(line.item_id, cur);
    }
  }
  const ranking = [...byItem.values()].sort((a, b) => b.sales - a.sales || b.quantity - a.quantity);
  const soldIds = new Set(ranking.map((r) => r.item_id));
  const deadStock = items
    .filter((i) => i.visible !== false && i.stock > 0 && !soldIds.has(i.id))
    .map((i) => ({ item_id: i.id, item_name: i.name, stock: i.stock, price: i.price ?? null, stock_value: (i.price ?? 0) * i.stock }))
    .sort((a, b) => b.stock_value - a.stock_value);
  return {
    analyzed_orders: details.filter((o) => o.status !== "cancelled").length,
    ranking: ranking.slice(0, 50),
    dead_stock_candidates: deadStock.slice(0, 50),
    note: "明細取得できた注文だけの集計です。死に筋候補は期間内に明細がなかった公開在庫あり商品です。",
  };
}

interface CategoryItemLike extends ItemDetailLike {
  categories?: Array<{ id: number; name: string }>;
}

/** カテゴリ別の商品構成・在庫金額と、明細がある場合のカテゴリ別売上。 */
export function analyzeCategories(items: CategoryItemLike[], details: OrderDetailLike[] = []) {
  const itemCats = new Map<number, Array<{ id: number; name: string }>>();
  const byCat = new Map<string, { category_id: number | null; category_name: string; item_count: number; visible_count: number; hidden_count: number; stock_units: number; stock_value: number; no_detail_count: number; no_image_count: number; sales: number; quantity: number }>();
  const ensure = (id: number | null, name: string) => {
    const key = id === null ? "none" : String(id);
    if (!byCat.has(key)) byCat.set(key, { category_id: id, category_name: name, item_count: 0, visible_count: 0, hidden_count: 0, stock_units: 0, stock_value: 0, no_detail_count: 0, no_image_count: 0, sales: 0, quantity: 0 });
    return byCat.get(key)!;
  };
  for (const item of items) {
    const cats = item.categories?.length ? item.categories : [{ id: null as unknown as number, name: "カテゴリなし" }];
    itemCats.set(item.id, item.categories ?? []);
    for (const cat of cats) {
      const row = ensure(cat.id ?? null, cat.name);
      row.item_count++;
      if (item.visible === false) row.hidden_count++; else row.visible_count++;
      const _es=Array.isArray((item as any).variations)&&(item as any).variations.length?(item as any).variations.reduce((a:number,v:any)=>a+(Number(v.stock)||0),0):(item.stock ?? 0); row.stock_units += _es; row.stock_value += (item.price ?? 0) * _es; // #397
      if (!item.detail?.trim()) row.no_detail_count++;
      if (!item.images?.length) row.no_image_count++;
    }
  }
  for (const o of details) {
    if (o.status === "cancelled") continue;
    for (const line of o.lines ?? []) {
      if (line.status === "cancelled" || (line.amount ?? 0) <= 0) continue; // #343
      const cats = itemCats.get(line.item_id);
      const targets = cats?.length ? cats : [{ id: null as unknown as number, name: "カテゴリなし／商品未取得" }];
      for (const cat of targets) {
        const row = ensure(cat.id ?? null, cat.name);
        row.sales += line.total ?? (line.price ?? 0) * (line.amount ?? 0); // #359
        row.quantity += line.amount ?? 0;
      }
    }
  }
  return {
    categories: [...byCat.values()].sort((a, b) => b.sales - a.sales || b.stock_value - a.stock_value),
    analyzed_order_details: details.length,
    note: details.length ? "複数カテゴリ商品の売上は各カテゴリへ重複計上されます。" : "注文明細未取得のため売上は0です。max_order_detailsを指定するとカテゴリ別売上も集計します。",
  };
}

/** キャンペーン観点：クーポン・コイン割引、流入元、注文経路。 */
export function analyzeCampaign(orders: OrderDetailLike[]) {
  let couponOrders = 0, couponAmount = 0, coinOrders = 0, coinAmount = 0, sales = 0;
  const byReferrer: Record<string, { orders: number; sales: number }> = {};
  const byVia: Record<string, { orders: number; sales: number }> = {};
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    const total = o.amounts?.total ?? 0;
    sales += total;
    const coupon = o.amounts?.coupon_discount?.amount ?? 0;
    const coin = o.amounts?.coin_discount?.amount ?? 0;
    if (coupon > 0) { couponOrders++; couponAmount += coupon; }
    if (coin > 0) { coinOrders++; coinAmount += coin; }
    const ref = o.referrer?.site_domain ?? "記録なし";
    byReferrer[ref] ??= { orders: 0, sales: 0 }; byReferrer[ref].orders++; byReferrer[ref].sales += total;
    const via = o.via ?? "default";
    byVia[via] ??= { orders: 0, sales: 0 }; byVia[via].orders++; byVia[via].sales += total;
  }
  const count = orders.filter((o) => o.status !== "cancelled").length;
  return {
    order_count: count, total_sales: sales,
    coupon: { orders: couponOrders, discount_amount: couponAmount, usage_rate_percent: count ? Math.round(couponOrders / count * 1000) / 10 : 0 },
    coin: { orders: coinOrders, discount_amount: coinAmount, usage_rate_percent: count ? Math.round(coinOrders / count * 1000) / 10 : 0 },
    by_referrer_domain: byReferrer, by_via: byVia,
    note: "流入元は記録がある注文だけです。キャンペーン名そのものはAPIから取得できないため、期間指定と組み合わせて比較してください。",
  };
}

/** 月別・曜日別推移と、直近月平均による単純な翌月見込み（予測の断定はしない）。 */
export function analyzeSeasonality(orders: OrderSummaryLike[]) {
  const byMonth: Record<string, { sales: number; orders: number }> = {};
  const byWeekday: Record<string, { sales: number; orders: number }> = {};
  const names = ["日", "月", "火", "水", "木", "金", "土"];
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    const date = jstDate(o.ordered_at);
    const month = date.slice(0, 7);
    byMonth[month] ??= { sales: 0, orders: 0 }; byMonth[month].sales += o.amounts?.total ?? 0; byMonth[month].orders++;
    const wd = names[new Date(`${date}T00:00:00Z`).getUTCDay()];
    byWeekday[wd] ??= { sales: 0, orders: 0 }; byWeekday[wd].sales += o.amounts?.total ?? 0; byWeekday[wd].orders++;
  }
  const months = Object.keys(byMonth).sort();
  const curMonth = jstDate(new Date().toISOString()).slice(0,7);
  const filled: number[] = [];
  if(months.length){ let [y,m]=months[0].split("-").map(Number);
    // #361 0埋め終端は当月直前とデータ最終月の早い方（過去期間指定で未来側を埋めない）
    const lastMonth=months[months.length-1]; const endMonth=lastMonth<curMonth?lastMonth:curMonth;
    const [cy,cm]=endMonth.split("-").map(Number); const incl=endMonth===lastMonth&&lastMonth<curMonth;
    while(y<cy||(y===cy&&m<cm)||(incl&&y===cy&&m===cm)){ const k=`${y}-${String(m).padStart(2,"0")}`; if(k!==curMonth) filled.push(byMonth[k]?.sales??0); m++; if(m>12){m=1;y++;} } }
  const firstDate = orders.filter(o=>o.status!=="cancelled").map(o=>jstDate(o.ordered_at)).sort()[0] ?? "";
  const recent = filled.slice(-3); // #380
  const lastDataMonth = months[months.length-1];
  const stale = !!lastDataMonth && lastDataMonth < curMonth && filled.length>0 && (()=>{const [ly,lm]=lastDataMonth.split("-").map(Number); const [cy2,cm2]=curMonth.split("-").map(Number); return (cy2-ly)*12+(cm2-lm)>1;})();
  if (!recent.length && byMonth[curMonth]) { const est=byMonth[curMonth].sales; return { by_month: byMonth, by_weekday: byWeekday, next_month_simple_estimate: est, estimate_basis: "当月の途中売上（部分月）", estimate_first_month_may_be_partial: true, note: "当月のみのデータのため部分月の売上を目安として返します。季節性の判定には12か月以上のデータが必要です。" }; } // #396 部分月の可能性は下で明示（初販売月中と区別できないため除外しない）
  const estimate = recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : 0;
  return {
    by_month: byMonth, by_weekday: byWeekday,
    next_month_simple_estimate: estimate,
    estimate_basis: stale ? `直近${recent.length}か月の売上平均（最終データ${lastDataMonth}で鮮度が低い）` : recent.length ? `直近${recent.length}か月の売上平均` : "データなし", estimate_stale: stale, estimate_first_month_may_be_partial: !!(firstDate && !firstDate.endsWith("-01") && filled.length<=3),
    note: "単純平均による目安です。イベント・新刊・セール等の要因は含みません。季節性の判定には12か月以上のデータが必要です。",
  };
}

/** Markdown / CSV レポート生成（個人情報なし）。 */
export function buildSalesReport(orders: OrderDetailLike[], format: "markdown" | "csv" = "markdown"): string {
  const s = summarizeSales(orders);
  const campaign = analyzeCampaign(orders);
  const season = analyzeSeasonality(orders);
  if (format === "csv") {
    const rows = [["date", "sales", "orders"], ...Object.entries(s.by_date).sort().map(([d, v]) => [d, String(v.sales), String(v.orders)])];
    return rows.map((r) => r.join(",")).join("\n") + "\n";
  }
  const lines = [
    "# 売上レポート", "",
    `- 売上合計: ${s.total_sales.toLocaleString("ja-JP")}円`,
    `- 注文件数: ${s.order_count}件（キャンセル${s.cancelled_count}件）`,
    `- 平均注文単価: ${s.average_order_value.toLocaleString("ja-JP")}円`,
    `- 未発送: ${s.undispatched_count}件`,
    `- クーポン利用: ${campaign.coupon.orders}件 / 割引${campaign.coupon.discount_amount.toLocaleString("ja-JP")}円`,
    "", "## 日別売上", "", "| 日付 | 売上 | 件数 |", "|---|---:|---:|",
    ...Object.entries(s.by_date).sort().map(([d, v]) => `| ${d} | ${v.sales.toLocaleString("ja-JP")}円 | ${v.orders} |`),
    "", "## 月別売上", "", "| 月 | 売上 | 件数 |", "|---|---:|---:|",
    ...Object.entries(season.by_month).sort().map(([m, v]) => `| ${m} | ${v.sales.toLocaleString("ja-JP")}円 | ${v.orders} |`),
  ];
  return lines.join("\n") + "\n";
}
