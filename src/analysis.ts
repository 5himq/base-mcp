import { isCancelled, hasTimestamp, undispatchedOrderState, orderStatusKey, orderStatusConflict, pickOrderLines, uniqueKeyOf } from "./normalize.js"; // #540 #647 #764
import { validNum, firstValidNum, orderTotal, orderSubtotal, idKeyOf, firstIdKey, nameKeyOf, firstIdValue, idValue, normalizeMail, validItemCount, statusKeyOf, customerHashKey , sampleScale, meanOf, hasVisibleText, INVISIBLE_RE  , tieCmp  , clampFinite , satAdd , satMul , firstVisibleText , sumFinite } from "./values.js"; // 判定71
import { jstDateOf, isValidDateString, parseTimestampMs, jstToday, dateDiffDays, dateStringMs, monthKeyOfDateString, normalizeDateString } from "./dates.js"; // 判定70
/**
 * ローカル計算による分析（BASE API に分析系エンドポイントがない空白を埋める）。
 * ここは純粋関数だけを置き、モックテストで検証する。
 */

/** #969 ordered_at 不正・欠落時は有効な created_at へ倒す（計画系 dateOf・normalizeOrder と統一）。 */
const orderJstDate=(o:any):string|null=>jstDateOf(o?.ordered_at)??jstDateOf(o?.created_at);
const orderMs=(o:any):number|null=>parseTimestampMs(o?.ordered_at)??parseTimestampMs(o?.created_at);
/** #974 非文字列名を素通しせず、name 空・非文字列は title へ倒す（practical系 name() と統一）。 */
const itemNameOf=(i:any):string=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 判定73 不可視のみの名前は欠落としてtitleへ

export interface OrderSummaryLike {
  unique_key: string;
  status: string;
  ordered_at: string;
  item_count?: number;
  /** #844 数量不明明細数。>0 の場合 item_count / total_items は既知分の下限。 */
  item_count_unknown_lines?: number;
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
  /** 判定65 未発送のうち unique_key が欠落・非文字列でキー一覧に入れられなかった件数。 */
  undispatched_missing_key_orders: number;
  /** 日別売上（JST日付 → 売上円・件数）。 */
  by_date: Record<string, { sales: number; orders: number; total_missing_orders?: number }>;
  /** 決済手段別件数。 */
  by_payment_method: Record<string, number>;
  /** 注文状態別件数。 */
  by_status: Record<string, number>;
  /** #599 合計金額が欠落・不正で売上に含められなかった注文件数（0円として平均分母に入れない）。 */
  total_missing_orders: number;
  /** 平均注文単価の分母（合計金額が判明している注文件数）。 */
  average_order_value_orders: number;
  /** 小計が欠落・不正だった注文件数。 */
  subtotal_missing_orders: number;
  /** #613 注文日時が不正で日別集計に入れられなかった注文件数。 */
  invalid_ordered_at_orders: number;
  /** #655 item_count が欠落・負数・小数等で点数不明だった注文件数（total_items は既知分の下限）。 */
  item_count_unknown_orders: number;
  /** #655 うち item_count はあるが負数・小数・非数値で無効だった注文件数。 */
  item_count_invalid_orders: number;
  /** #655/#844 点数不明注文・数量不明明細がある場合 true（total_items は下限）。 */
  total_items_is_lower_bound: boolean;
  /** #844 数量不明明細の合計（item_count_unknown_lines の伝播）。 */
  item_count_unknown_lines: number;
  /** #844 数量不明明細を持つ注文件数。 */
  item_count_unknown_line_orders: number;
  /** #855 小計が負数の注文件数（subtotal_sales は純合計のまま分離開示）。 */
  negative_subtotal_orders: number;
  /** #855 負小計の合計（負数）。 */
  negative_subtotal_sales: number;
  negative_total_orders: number; // #688
  negative_total_sales: number;
  /** 判定67 小数（円未満）の合計・小計だった注文件数。純合計には含めたまま開示する。 */
  decimal_total_orders: number;
  decimal_subtotal_orders: number;
  /** 判定58: ステータスが未知・完了等で未発送集合に入らない注文件数（キャンセル除く）。
   * 売上・注文件数には含めたまま分離開示する（未発送には数えない）。 */
  unknown_status_orders: number;
  /** 判定72 直下 status と detail.status が食い違っていた注文件数（正規キーで統一済み）。 */
  status_conflict_orders: number;
}

const UNDISPATCHED_STATUSES = new Set(["ordered", "unpaid", "unshippable", "shipping"]);

/** 注文一覧から売上サマリーをローカル計算する。 */
export function summarizeSales(orders: OrderSummaryLike[]): SalesSummary {
  const byDate: SalesSummary["by_date"] = {};
  // #717 外部文字列キー（__proto__ 等）で件数が消えたり Object.prototype を汚染したりしないよう Map で集計する
  const byPayment = new Map<string, number>();
  const byStatus = new Map<string, number>();
  let orderCount = 0;
  let cancelled = 0;
  // 判定78 合計は補償付き加算（sumFinite）で求める。逐次加算では
  // [1e308,100,-1e308] の100が巨大値相殺で消えて合計0になる。
  const totalSalesList: number[] = [];
  const subtotalSalesList: number[] = [];
  let totalItems = 0;
  let totalMissing = 0, totalKnown = 0, subtotalMissing = 0, invalidDate = 0;
  let itemCountUnknown = 0, itemCountInvalid = 0; let negativeTotalOrders = 0; const negativeTotalSalesList: number[] = []; // #655/#688 判定78
  let itemCountUnknownLines = 0, itemCountUnknownLineOrders = 0, itemCountUnknownLinesInvalidOrders = 0; // #844 / 判定75
  let negativeSubtotalOrders = 0; const negativeSubtotalSalesList: number[] = []; // #855 判定78
  let decimalTotalOrders = 0, decimalSubtotalOrders = 0; // 判定67
  let unknownStatusOrders = 0; // 判定58
  let statusConflictOrders = 0; // 判定72
  const undispatchedKeys: string[] = [];
  let undispatchedCount = 0, undispatchedMissingKey = 0; // 判定65
  const knownTotals: number[] = []; // 判定77 平均は補償付き加算の meanOf で求める（逐次平均は巨大値相殺で小さい実値を消す）
  const byDateSalesList: Record<string, number[]> = {}; // 判定78

  for (const o of orders) {
    const statusKey = orderStatusKey(o); // #963 detail.status も状態別へ // #732/#540 canceled綴り・cancelled:true・cancelled_at等もcancelledへ統一
    byStatus.set(statusKey, satAdd(byStatus.get(statusKey)??0,1));
    if (orderStatusConflict(o) || (o as any).status_conflict === true) statusConflictOrders++; // 判定72 競合を開示（キャンセル含む全注文）
    if (isCancelled(o)) {
      cancelled++;
      continue;
    }
    orderCount++;
    if (undispatchedOrderState(o) === "unknown") unknownStatusOrders++; // 判定58 #764 と同基準で分離開示
    const total = orderTotal(o); // #599 欠落を0円で混ぜない
    if (total === null) totalMissing++; else { totalSalesList.push(total); totalKnown++; knownTotals.push(total); /* 判定77 */ if (total < 0) { negativeTotalOrders++; negativeTotalSalesList.push(total); } if (!Number.isInteger(total)) decimalTotalOrders++; } // #688 判定67/78
    const subtotal = orderSubtotal(o);
    if (subtotal === null) subtotalMissing++; else { subtotalSalesList.push(subtotal); if (subtotal < 0) { negativeSubtotalOrders++; negativeSubtotalSalesList.push(subtotal); } if (!Number.isInteger(subtotal)) decimalSubtotalOrders++; } // #855 負小計を黙って相殺せず分離開示 判定67/78
    // #655 負数・小数の item_count で total_items を減らさない。不明として件数開示する
    const ic = validItemCount(o.item_count);
    // #844 数量不明明細がある注文は、既知 item_count があっても点数不明として伝播する
    const unknownLinesRawValue = (o as any).item_count_unknown_lines;
    const unknownLinesRaw = validNum(unknownLinesRawValue);
    const unknownLines = unknownLinesRaw !== null && Number.isInteger(unknownLinesRaw) && unknownLinesRaw > 0 ? unknownLinesRaw : 0;
    // 判定75 数量不明明細数が小数・負数・非数値でも、存在自体を消して
    // total_items を確定値にしない（下限として開示する）。
    const unknownLinesInvalid = unknownLinesRawValue !== null && unknownLinesRawValue !== undefined
      && !(typeof unknownLinesRawValue === "string" && !hasVisibleText(unknownLinesRawValue))
      && !(unknownLinesRaw !== null && Number.isInteger(unknownLinesRaw) && unknownLinesRaw >= 0);
    if (unknownLines > 0) { itemCountUnknownLines=satAdd(itemCountUnknownLines,unknownLines); itemCountUnknownLineOrders++; }
    if (unknownLinesInvalid) { itemCountUnknownLinesInvalidOrders++; itemCountUnknownLineOrders++; }
    if (ic === null) { itemCountUnknown++; if (o.item_count !== null && o.item_count !== undefined && !(typeof o.item_count === "string" && (o.item_count as string).trim() === "")) itemCountInvalid++; }
    else { totalItems=satAdd(totalItems,ic); if (unknownLines > 0 || unknownLinesInvalid) itemCountUnknown++; }

    const date = orderJstDate(o); // #613/#969 不正な ordered_at は created_at へ、両方不正は日別に入れない
    if (date === null) invalidDate++;
    else {
      byDate[date] ??= { sales: 0, orders: 0 };
      (byDateSalesList[date] ??= []); // 判定78 日別も補償付き加算
      // #599 欠落がある日だけ開示フィールドを付ける（既存形状互換）
      if (total === null) byDate[date].total_missing_orders = (byDate[date].total_missing_orders ?? 0) + 1;
      else byDateSalesList[date].push(total); // 判定78
      byDate[date].orders += 1;
    }

    const method = statusKeyOf(typeof o.payment === "string" ? o.payment : o.payment?.method) ?? statusKeyOf((o as any).payment_method) ?? "unknown"; // 判定68 payment文字列形状も読む // #732 判定63 payment_method別名（server側表示と統一）
    byPayment.set(method, satAdd(byPayment.get(method)??0,1));

    if (undispatchedOrderState(o) === "pending") { // #963 detail.status/shipped_at 含む統一判定
      undispatchedCount++;
      // 判定65 欠落・非文字列・空白の unique_key をキー一覧へ入れない（件数は維持し欠落を開示）
      const uk = uniqueKeyOf(o.unique_key); if (uk !== null) undispatchedKeys.push(uk); // 判定73 不可視のみは欠落・混入は除去して表示
      else undispatchedMissingKey++;
    }
  }

  return {
    order_count: orderCount,
    cancelled_count: cancelled,
    total_sales: clampFinite(sumFinite(totalSalesList)), // 判定73/78 溢れでInfinity（JSON null）にしない
    subtotal_sales: clampFinite(sumFinite(subtotalSalesList)), // 判定78
    average_order_value: totalKnown > 0 ? clampFinite(Math.round(meanOf(knownTotals))) : 0, /* 判定77 */ // #599 分母は合計判明分のみ
    total_items: clampFinite(totalItems),
    undispatched_count: undispatchedCount,
    undispatched_keys: undispatchedKeys.slice(0, 50),
    undispatched_missing_key_orders: undispatchedMissingKey,
    // 判定67 日別は日付順、決済・状態別は件数降順（同数は名前順）で返す
    // （注文の出現順に依存した並びで推移を読み違えないため）
    by_date: Object.fromEntries(Object.entries(byDate).map(([d, v]) => [d, { ...v, sales: clampFinite(sumFinite(byDateSalesList[d] ?? [])) }]) /* 判定78 */.sort(([a], [b]) => (dateStringMs(a) ?? 0) - (dateStringMs(b) ?? 0))), // 判定70 年10000を9999より前に置かない / 判定73
    by_payment_method: Object.fromEntries([...byPayment.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))), // #717 __proto__ も自前キーとして残る
    by_status: Object.fromEntries([...byStatus.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
    total_missing_orders: totalMissing,
    average_order_value_orders: totalKnown,
    subtotal_missing_orders: subtotalMissing,
    invalid_ordered_at_orders: invalidDate,
    item_count_unknown_orders: itemCountUnknown,
    item_count_invalid_orders: itemCountInvalid,
    total_items_is_lower_bound: itemCountUnknown > 0 || itemCountUnknownLines > 0 || itemCountUnknownLinesInvalidOrders > 0, // #844 / 判定75
    item_count_unknown_lines: itemCountUnknownLines, item_count_unknown_line_orders: itemCountUnknownLineOrders, // #844
    negative_subtotal_orders: negativeSubtotalOrders, negative_subtotal_sales: clampFinite(sumFinite(negativeSubtotalSalesList)), // 判定78 // #855 判定73
    negative_total_orders: negativeTotalOrders, negative_total_sales: clampFinite(sumFinite(negativeTotalSalesList)), // 判定78 // #688
    decimal_total_orders: decimalTotalOrders, decimal_subtotal_orders: decimalSubtotalOrders, // 判定67
    unknown_status_orders: unknownStatusOrders, // 判定58
    status_conflict_orders: statusConflictOrders, // 判定72
  };
}

/** ISO 8601（UTC）日時を JST の YYYY-MM-DD に変換する。 */
export function jstDate(iso: string): string {
  // #613 実在しない日付・不正日時は ""（呼び出し側で開示する）。TZなしはJST壁時計。
  return jstDateOf(iso) ?? "";
}

import { effectiveStock, hasVariationStock, stockUnknown, hasNegativeStock, stockAnomalies, dedupedVariations } from "./stock.js";
/** 判定52: null/空文字価格を0円に化けさせない。数値文字列は数値化。 */
const validPrice=(v:any):number|null=>validNum(v); // #601 true/[]等を価格にしない
/** 判定52: detail空文字/空白はdescriptionへフォールバック。 */
const descOf=(i:any):string=>hasVisibleText(i?.detail)?i.detail:(hasVisibleText(i?.description)?i.description:""); // 判定73 不可視のみの説明は欠落として次候補へ
import { hasImage } from "./images.js";
export interface ItemLike {
  id: number;
  name: string;
  stock: number;
  visible?: boolean;
  price?: number | null;
  variations?: Array<{ id: number; name?: string; stock: number }>;
}

export interface LowStockEntry {
  item_id: number | string | null; // 判定74 不可視のみIDはnull表示
  item_name: string;
  /** 種類名（種類単位で僅少な場合）。商品本体の場合は null。 */
  variation_name: string | null;
  stock: number;
  /** 公開状態。不明（未取得）は null で、公開/非公開どちらにも数えない。#477 */
  visible: boolean | null;
}

/** 在庫がしきい値以下の商品・種類を抽出する（売り切れ=0を含む）。
 * 判定58: 小数・負の在庫は通常の僅少として扱わず除外する
 * （異常として analyzeShop / scheduler 側で分離開示する）。 */
export function findLowStock(items: ItemLike[], threshold: number): LowStockEntry[] {
  // 判定70 NaN・負のしきい値で僅少0件を捏造しない（analyzeShop の推奨文も同基準）
  if (!Number.isFinite(threshold) || threshold < 0) throw new Error("thresholdは0以上の数値で指定してください。");
  const out: LowStockEntry[] = [];
  const vis = (item: any) => item.visible === true ? true : item.visible === false ? false : null;
  const isLow = (n: number) => Number.isInteger(n) && n >= 0 && n <= threshold; // 判定58
  for (const item of items) {
    if (!item || typeof item !== "object") continue; // 判定109 null・非オブジェクト要素で全体を落とさず、正常要素だけ判定する
    const variations = dedupedVariations(Array.isArray(item.variations) ? item.variations : []); // 判定61 判定67 同一種の完全同一重複行は1行 文字列variationsを1文字ずつ種類に数えない
    // #648 種類在庫が一部欠落していても、既知の種類は種類単位で判定する
    // （親フォールバックで既知の種類在庫0を消さない。欠落種類は不明として出さない）
    if (hasVariationStock(item)) { // #416 種類在庫なしは親在庫で判定
      for (const v of variations) {
        const vs = validNum((v as any)?.stock);
        if (vs === null) continue; // #598 空白/非数値/真偽値/配列は不明（0と確定しない）
        if (isLow(vs)) out.push({ item_id:firstIdValue(item.id,(item as any).item_id) /* 判定77 */, item_name: itemNameOf(item), variation_name: firstVisibleText(v.name,(v as any).variation_name,(v as any).title) /* 判定77 */ || `種類ID ${firstIdValue((v as any).id,(v as any).variation_id) ?? "不明"}` /* 判定74 */, stock: vs, visible: vis(item) }); // 判定61 非文字列名を素通ししない
      }
    } else if (validNum(item.stock) !== null && isLow(validNum(item.stock)!)) {
      // #597 親在庫欠落は在庫0・僅少と確定しない
      out.push({ item_id:firstIdValue(item.id,(item as any).item_id) /* 判定77 */, item_name: itemNameOf(item), variation_name: null, stock: validNum(item.stock)!, visible: vis(item) });
    }
  }
  return out.sort((a, b) => a.stock - b.stock || tieCmp(a, b)); // 判定73 同点はID順
}

export interface ShopInsights {
  item_count: number;
  visible_count: number;
  hidden_count: number;
  unknown_count: number; // #477 visible不明
  sold_out_visible: Array<{ item_id: number | string | null; item_name: string }>; sold_out_visible_total: number; no_detail_visible_total: number; no_image_visible_total: number;
  /** 判定58: 公開中で負在庫（種類相殺で合計0を含む）の商品。売り切れには数えない。 */
  negative_stock_visible: Array<{ item_id: number | string | null; item_name: string }>; negative_stock_visible_total: number;
  /** 判定58: 小数在庫・負在庫の異常商品数（僅少 low_stock_count には含めない）。 */
  decimal_stock_count: number; negative_stock_count: number;
  low_stock_count: number;
  /** #597 在庫不明（親欠落・種類一部欠落）商品数。売り切れ・僅少には数えていない。 */
  stock_unknown_count: number;
  /** 説明文が空の公開商品（検索・転換の改善候補）。 */
  no_detail_visible: Array<{ item_id: number | string | null; item_name: string }>;
  /** 画像がない公開商品。 */
  no_image_visible: Array<{ item_id: number | string | null; item_name: string }>;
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
  const visible = items.filter((i) => i.visible === true); // #477 不明はどちらにも入れない
  const hidden = items.filter((i) => i.visible === false);
  const unknownVis = items.filter((i) => i.visible !== true && i.visible !== false);
  const effStock=(i:any)=>effectiveStock(i); const soldOut = visible.filter((i) => effStock(i) === 0 && !stockUnknown(i) && !hasNegativeStock(i)) /* #539 一部欠落は売り切れ確定しない 判定58 種類相殺で合計0も売り切れにしない */.map((i) => ({ item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i) }));
  const negativeVisible = visible.filter((i) => hasNegativeStock(i)).map((i) => ({ item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i) })); // 判定58
  const decimalStockCount = items.filter((i) => stockAnomalies(i).decimal).length; // 判定58
  const negativeStockCount = items.filter((i) => stockAnomalies(i).negative || hasNegativeStock(i)).length;
  const noDetail = visible
    .filter((i) => descOf(i).trim() === "") // 判定52 detail:""でもdescriptionがあれば説明あり
    .map((i) => ({ item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i) }));
  const noImage = visible
    .filter((i) => !hasImage(i)) // #488 img形状も画像として数える
    .map((i) => ({ item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i) }));
  const prices = visible.map((i) => validPrice((i as any).price)).filter((p): p is number => p!==null && p>0); // #535 数値文字列価格 / 判定52 null・""は0円に混ぜない / #734 0円・負価格で平均を薄めない（価格分布と同基準）
  const low = findLowStock(items, threshold);
  const sales = summarizeSales(orders);

  const recommendations: string[] = [];
  if (sales.undispatched_count > 0) recommendations.push(`未発送が${sales.undispatched_count}件あります。発送漏れ防止を最優先にしてください。`);
  if (soldOut.length > 0) recommendations.push(`公開中の売り切れが${soldOut.length}件あります。再入荷するか非公開化を検討してください。`);
  if (negativeVisible.length > 0) recommendations.push(`公開中で負在庫の商品が${negativeVisible.length}件あります（売り切れには数えていません。在庫データの異常として確認してください）。`);
  if (decimalStockCount > 0) recommendations.push(`小数在庫の商品が${decimalStockCount}件あります（僅少には数えていません。在庫データの異常として確認してください）。`);
  if (low.length > 0) recommendations.push(`在庫${threshold}以下の商品・種類が${low.length}件あります。補充優先順位を確認してください。`);
  if (noDetail.length > 0) recommendations.push(`説明文が空の公開商品が${noDetail.length}件あります。説明追加は検索と購入率の改善候補です。`);
  if (noImage.length > 0) recommendations.push(`画像がない公開商品が${noImage.length}件あります。画像追加を検討してください。`);
  if (hidden.length > 0) recommendations.push(`非公開商品が${hidden.length}件あります。下書きの公開忘れがないか確認してください。`);
  const stockUnknownItems = items.filter((i) => stockUnknown(i));
  if (stockUnknownItems.length > 0) recommendations.push(`在庫が不明な商品が${stockUnknownItems.length}件あります（売り切れ・僅少とは確定していません。在庫データの取得状態を確認してください）。`);
  if (unknownVis.length > 0) recommendations.push(`公開状態が不明な商品が${unknownVis.length}件あります（公開/非公開どちらにも数えていません）。`);
  if (recommendations.length === 0) recommendations.push("大きな問題は見つかりませんでした。売上推移と在庫を定期確認してください。");

  return {
    item_count: items.length,
    visible_count: visible.length,
    hidden_count: hidden.length,
    unknown_count: unknownVis.length,
    sold_out_visible: soldOut.slice(0, 50), sold_out_visible_total: soldOut.length,
    negative_stock_visible: negativeVisible.slice(0, 50), negative_stock_visible_total: negativeVisible.length, // 判定58
    decimal_stock_count: decimalStockCount, negative_stock_count: negativeStockCount,
    low_stock_count: low.length,
    stock_unknown_count: items.filter((i) => stockUnknown(i)).length,
    no_detail_visible: noDetail.slice(0, 50), no_detail_visible_total: noDetail.length,
    no_image_visible: noImage.slice(0, 50), no_image_visible_total: noImage.length,
    price_stats: {
      min: prices.length ? prices.reduce((a, b) => Math.min(a, b)) : null, // 判定67 大量商品でspreadがスタック超過しない
      max: prices.length ? prices.reduce((a, b) => Math.max(a, b)) : null,
      average: prices.length ? Math.round(meanOf(prices)) : null, // 判定71 巨大価格の合計溢れで平均をInfinityにしない
    },
    sales,
    recommendations,
  };
}

export interface UndispatchedEntry {
  unique_key: string | null;
  status: string;
  /** 判定72 直下 status と detail.status の競合（表示 status は正規キー）。 */
  status_conflict: boolean;
  ordered_at: string;
  /** 注文からの経過日数（JST日付差）。 */
  /** #613 注文日時が不正な場合は null（NaNにしない）。 */
  age_days: number | null;
  /** #599 合計欠落は null（0円にしない）。 */
  total: number | null;
}

/** 未発送注文を古い順に抽出する（個人情報は含めない）。 */
export function findUndispatched(orders: OrderSummaryLike[], now: Date = new Date()): UndispatchedEntry[] {
  const today = jstToday(now); // 判定70 不正な基準日時を Invalid time value でなく明示エラーにする
  return orders
    .filter((o) => undispatchedOrderState(o) === "pending") // #963 統一判定
    .map((o) => {
      const d = orderJstDate(o); // #969
      return {
        unique_key: uniqueKeyOf(o.unique_key), // 判定73
        status: orderStatusKey(o), // 判定72 一覧表示も正規キー（by_status・未発送判定と一致）
        status_conflict: orderStatusConflict(o) || (o as any).status_conflict === true,
        ordered_at: parseTimestampMs(o.ordered_at)!==null?o.ordered_at:((o as any).created_at??o.ordered_at), // #969
        age_days: d === null ? null : Math.max(0, dateDiffDays(today, d) ?? 0), // #613 判定70 拡張年でもNaNにしない
        total: orderTotal(o),
      };
    })
    .sort((a, b) => (b.age_days ?? -1) - (a.age_days ?? -1) || (orderMs(a) ?? Infinity) - (orderMs(b) ?? Infinity)); // #726 同日は時刻順・不正日時は末尾
}

export interface CustomerInsights {
  order_count: number;
  /** メールアドレスが取れた注文数。 */
  identified_orders: number;
  unique_customers: number;
  repeat_customers: number;
  repeat_rate_percent: number;
  /** リピート率の分母（識別可能な顧客数）。識別不能な注文は分母に入らない。#418 */
  repeat_rate_denominator_customers: number;
  unidentified_orders: number;
  /** ハッシュ化IDごとの購入回数上位（生の個人情報は含めない）。 */
  top_repeat: Array<{ customer_hash: string; orders: number; total_sales: number; total_missing_orders: number; negative_total_orders: number; negative_total_sales: number; last_ordered_at: string | null }>;
  /** 判定65 識別可能注文のうち合計が負数だった件数とその合計（累計は純合計のまま分離開示）。 */
  negative_total_orders: number;
  negative_total_sales: number;
  /** #599 識別可能注文のうち合計欠落で累計に含められなかった件数。 */
  total_missing_orders: number;
  /** #613 注文日時が不正だった識別可能注文件数。 */
  invalid_ordered_at_orders: number;
  note: string;
}

interface OrderCustomerLike extends OrderSummaryLike {
  customer_id_hash?: string | null; // #472
  customer_hash?: string | null; // #765 別名
  customer?: { mail_address?: string | null; email?: string | null } | null; // #472
}

interface CustomerAggregate {
  orders: number;
  total: number;
  totalMissing: number;
  negativeOrders: number; // 判定65
  negativeSales: number;
  last: string | null; // #692
  lastDate: string | null;
  lastMs: number | null; // #718 同日内の時刻順判定用
}

/**
 * 顧客単位の集計（customer_insights / dormant_customers 共通）。
 * キャンセル注文とメールアドレスが取れない注文は除外し、キーはハッシュ化IDのみ。
 * 生の個人情報は集計結果に残さない。
 */
function aggregateCustomers(
  orders: OrderCustomerLike[],
  hashFn: (mail: string) => string,
): { byHash: Map<string, CustomerAggregate>; identified: number; totalMissing: number; invalidDate: number; negativeOrders: number; negativeSales: number } {
  let identified = 0, totalMissing = 0, invalidDate = 0, negativeOrders = 0, negativeSales = 0; // 判定65
  // 判定58: prehash とメールハッシュで同一顧客が分裂しないよう、両方のキーを
  // union-find で結ぶ。メールがある注文はメール照合も併用し、prehash だけの注文と
  // メールだけの注文（ハッシュ値が prehash と異なる場合も）を同一顧客化する。
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = k;
    while (parent.get(cur) !== root) { const next = parent.get(cur)!; parent.set(cur, root); cur = next; }
    return root;
  };
  const ensureKey = (k: string) => { if (!parent.has(k)) parent.set(k, k); };
  const union = (a: string, b: string) => { ensureKey(a); ensureKey(b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  type Entry = { o: OrderCustomerLike; keys: string[]; preHash: string | null; cancelled: boolean };
  const entries: Entry[] = [];
  for (const o of orders) {
    const cancelled = isCancelled(o); // 判定63 キャンセル注文は集計しないが同一顧客の橋渡しには使う
    // #618 mail_address 非文字列で例外にせず email へ倒す。空白ゆれは正規化して同一顧客にする
    const mail = normalizeMail((o.customer as any)?.mail_address) ?? normalizeMail((o.customer as any)?.email) ?? normalizeMail((o as any).mail_address) ?? normalizeMail((o as any).email);
    const preHash = customerHashKey(o); // #765 customer_hash 別名も identified にする
    if (!mail && !preHash) continue;
    if (!cancelled) identified++;
    const keys: string[] = [];
    if (preHash) keys.push(preHash); // #472 既存ハッシュは再ハッシュしない
    if (mail) { const mh = hashFn(mail); if (!keys.includes(mh)) keys.push(mh); }
    for (const k of keys) ensureKey(k);
    for (let i = 1; i < keys.length; i++) union(keys[0], keys[i]);
    entries.push({ o, keys, preHash, cancelled });
  }
  // 代表ハッシュは出現順で最初の prehash（無ければ最初のキー）を採用する
  const representative = new Map<string, string>();
  const repIsPreHash = new Set<string>();
  for (const e of entries) {
    const root = find(e.keys[0]);
    if (!representative.has(root)) {
      representative.set(root, e.preHash ?? e.keys[0]);
      if (e.preHash) repIsPreHash.add(root);
    } else if (e.preHash && !repIsPreHash.has(root)) {
      representative.set(root, e.preHash);
      repIsPreHash.add(root);
    }
  }
  const byHash = new Map<string, CustomerAggregate>();
  for (const e of entries) {
    if (e.cancelled) continue; // 判定63 橋渡し専用エントリは集計に入れない
    const o = e.o;
    const h = representative.get(find(e.keys[0]))!;
    const cur = byHash.get(h) ?? { orders: 0, total: 0, totalMissing: 0, negativeOrders: 0, negativeSales: 0, last: null, lastDate: null, lastMs: null }; // #692
    cur.orders++;
    const total = orderTotal(o); // #599 欠落を0円で累計に混ぜず件数開示
    if (total === null) { cur.totalMissing++; totalMissing++; }
    else { cur.total=satAdd(cur.total,total); if (total < 0) { cur.negativeOrders++; cur.negativeSales=satAdd(cur.negativeSales,total); negativeOrders++; negativeSales=satAdd(negativeSales,total); } } // 判定65 負合計を黙って相殺しない
    const d = orderJstDate(o); // #613/#969 不正な ordered_at は created_at へ
    const ms = orderMs(o);
    if (d === null || ms === null) invalidDate++;
    // #718 JST日付だけでなく実時刻で比較する（同日23時の注文が同日01時より後でも上書き漏れしない）
    else if (cur.lastMs === null || ms > cur.lastMs) { cur.lastDate = d; cur.last = parseTimestampMs(o.ordered_at)!==null?o.ordered_at:(o as any).created_at; cur.lastMs = ms; }
    byHash.set(h, cur);
  }
  return { byHash, identified, totalMissing, invalidDate, negativeOrders, negativeSales };
}

/**
 * リピーター分析。メールアドレスは呼び出し側でハッシュ化した値だけを渡すこと。
 * ここではハッシュをキーに集計し、生の個人情報を一切返さない。
 */
export function analyzeCustomers(
  orders: OrderCustomerLike[],
  hashFn: (mail: string) => string,
): CustomerInsights {
  const { byHash, identified, totalMissing, invalidDate, negativeOrders, negativeSales } = aggregateCustomers(orders, hashFn);
  const repeat = [...byHash.values()].filter((c) => c.orders >= 2);
  return {
    order_count: orders.filter((o) => !isCancelled(o)).length,
    identified_orders: identified,
    unique_customers: byHash.size,
    repeat_customers: repeat.length,
    repeat_rate_percent: byHash.size ? Math.round((repeat.length / byHash.size) * 1000) / 10 : 0,
    repeat_rate_denominator_customers: byHash.size,
    unidentified_orders: orders.filter((o) => !isCancelled(o)).length - identified,
    top_repeat: [...byHash.entries()]
      .filter(([, c]) => c.orders >= 2)
      .sort((a, b) => b[1].orders - a[1].orders || b[1].total - a[1].total || a[0].localeCompare(b[0])) // 判定73
      .slice(0, 20)
      .map(([customer_hash, c]) => ({
        customer_hash,
        orders: c.orders,
        total_sales: c.total,
        total_missing_orders: c.totalMissing,
        negative_total_orders: c.negativeOrders,
        negative_total_sales: c.negativeSales,
        last_ordered_at: c.last,
      })),
    total_missing_orders: totalMissing,
    negative_total_orders: negativeOrders,
    negative_total_sales: negativeSales,
    invalid_ordered_at_orders: invalidDate,
    note: "顧客はハッシュ化IDでのみ表示します。氏名・住所・メールアドレスそのものは返しません。リピート率の分母は識別可能な顧客（repeat_rate_denominator_customers）のみで、識別不能な注文（unidentified_orders）は含みません。",
  };
}

export interface DormantCustomer {
  /** ハッシュ化IDのみ（氏名・住所・メールアドレスそのものは含めない）。 */
  customer_hash: string;
  orders: number;
  total_sales: number;
  total_missing_orders: number;
  negative_total_orders: number; // 判定65
  negative_total_sales: number;
  last_ordered_at: string | null;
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
  total_missing_orders: number;
  negative_total_orders: number; // 判定65
  negative_total_sales: number;
  invalid_ordered_at_orders: number;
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
  // 判定69 NaN閾値で黙って0件・負limitで末尾欠落にしない（他計画系と統一）
  if (!Number.isFinite(thresholdDays) || thresholdDays < 0) throw new Error("threshold_daysは0以上の数値で指定してください。");
  if (!Number.isFinite(limit) || limit < 0) throw new Error("limitは0以上の数値で指定してください。");
  if (!Number.isFinite(minOrders) || minOrders < 1) throw new Error("min_ordersは1以上の数値で指定してください。");
  const asOf = jstToday(now); // 判定70
  const scoped = orders.filter((o) => { const d = orderJstDate(o); return d !== null && (dateDiffDays(d, asOf) ?? 1) <= 0; }); // #969 判定70 拡張年の文字列比較で未来注文を混ぜない
  // 判定65 キャンセル注文は集計に入らないが同一顧客の橋渡しには使うため、
  // 期間外・日時不正のキャンセル注文も橋渡し専用として集計へ渡す（分裂防止）
  const forAggregate = orders.filter((o) => { const d = orderJstDate(o); return (d !== null && (dateDiffDays(d, asOf) ?? 1) <= 0) || isCancelled(o); }); // 判定70
  const { byHash, identified, totalMissing, invalidDate, negativeOrders, negativeSales } = aggregateCustomers(forAggregate, hashFn);
  const all = [...byHash.entries()]
    .filter(([, c]) => c.orders >= minOrders)
    .map(([customer_hash, c]) => ({
      customer_hash,
      orders: c.orders,
      total_sales: c.total,
      total_missing_orders: c.totalMissing,
      negative_total_orders: c.negativeOrders,
      negative_total_sales: c.negativeSales,
      last_ordered_at: c.last,
      days_since_last_order: c.lastDate === null ? -1 : Math.max(0, dateDiffDays(asOf, c.lastDate) ?? -1), // #613 判定70
    }))
    .filter((c) => c.days_since_last_order >= thresholdDays)
    .sort((a, b) => b.days_since_last_order - a.days_since_last_order || b.total_sales - a.total_sales || String((a as any).customer_hash ?? "").localeCompare(String((b as any).customer_hash ?? ""))); // 判定73
  return {
    threshold_days: thresholdDays,
    as_of_date: asOf,
    order_count: scoped.filter((o) => !isCancelled(o)).length, // #379
    identified_orders: identified,
    unique_customers: byHash.size,
    dormant_count: all.length,
    total_missing_orders: totalMissing,
    negative_total_orders: negativeOrders,
    negative_total_sales: negativeSales,
    invalid_ordered_at_orders: orders.filter((o) => !isCancelled(o) && orderJstDate(o) === null).length, // #613/#969
    customers: all.slice(0, Math.floor(limit)),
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

/** #766 amount が小数・不正でも整数 quantity/count へ倒す（quantityOf と同じフォールバック。amount 優先は維持）。 */
const lineQuantity = (line: any): number | null => {
  for (const v of [line?.amount, line?.quantity, line?.count]) {
    const n = validNum(v);
    if (n !== null && Number.isInteger(n)) return n;
  }
  return null;
};
/** 判定61: 明細形状の優先順位を practical 系と統一する（items→lines→order_items）。
 * 非配列の items/lines（文字列等）で例外にせず次候補へ倒す。空配列は欠落として扱う。 */
const orderLinesOf = (o: any): any[] => pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない
/** 注文明細から売れ筋を集計する。キャンセル注文・明細は除外。 */
export function analyzeBestSellers(details: OrderDetailLike[], items: ItemLike[] = [], judgmentUncertain = false, scale = 1) { // #470/#481 明細標本は絶対額も拡大推定
  const sc = sampleScale(scale) /* 判定69 */;
  type Row = { item_id: number | string | null; title: string; title_placeholder?: boolean; quantity: number; sales: number; orders: number; sales_missing_lines: number; negative_sales_lines: number; negative_sales_yen: number };
  const byItem = new Map<string, Row>();
  let missingIdLines = 0, quantityUnknownLines = 0, salesMissingLines = 0, negativeSalesLines = 0, negativeSalesYen = 0; // #654
  let negativeQuantityLines = 0, negativeQuantityUnits = 0; // #849 負数量明細を黙って捨てず分離開示
  // #970 IDなし名前だけ明細は一意な商品名でのみ結び付ける（他計画系 #653/#735 と統一。
  // これが無いと売れた商品が死に筋候補に残る。同名複数は結び付けず開示する）
  let nameMatchedLines = 0, nameAmbiguousLines = 0;
  const nameCounts = new Map<string, number>(); const uniqueNameId = new Map<string, string>();
  const seenNameId = new Set<string>(); // 判定63 同一IDの重複行は同名複数にしない
  for (const i of items) { const n = nameKeyOf(itemNameOf(i)); // 判定67 全角・空白ゆれを名前照合で吸収 if (!n) continue;
    const ik = firstIdKey(i.id,(i as any).item_id) /* 判定77 */; const dk = n + "\u0000" + (ik ?? ("row" + seenNameId.size));
    if (!seenNameId.has(dk)) { seenNameId.add(dk); nameCounts.set(n, satAdd(nameCounts.get(n)??0,1)); }
    if (ik !== null && !uniqueNameId.has(n)) uniqueNameId.set(n, ik); }
  details.forEach((o, oi) => {
    if (isCancelled(o)) return;
    const seen = new Set<string>();
    orderLinesOf(o).forEach((line: any, li: number) => { // #602/判定61 items/lines/order_items を読む
      if (isCancelled(line)) return;
      const amt = lineQuantity(line); // #720/#766 amount不正・小数時は quantity へ倒す
      if (amt === null || !Number.isInteger(amt)) { quantityUnknownLines++; return; } // #601/#689 小数数量は不明として分離
      if (amt < 0) { negativeQuantityLines++; negativeQuantityUnits=satAdd(negativeQuantityUnits,amt); return; } // #849
      if (amt === 0) { // #343 判定68 数量0でも負の明細合計は分離開示する
        const zeroSales = validNum(line.total) ?? (validNum(line.price) !== null ? satMul(validNum(line.price)!, amt) : null);
        if (zeroSales !== null && zeroSales < 0) { negativeSalesLines++; negativeSalesYen=satAdd(negativeSalesYen,zeroSales); }
        return;
      }
      let key = firstIdKey(line.item_id,line.id);
      if (key === null) {
        const ln = nameKeyOf(firstVisibleText(line.name,line.title,line.item_name)); // 判定74 不可視のみ明細名で実名を塞がない // 判定67
        if (ln && nameCounts.get(ln) === 1 && uniqueNameId.has(ln)) { key = uniqueNameId.get(ln)!; nameMatchedLines++; }
        else if (ln && (nameCounts.get(ln) ?? 0) > 1) nameAmbiguousLines++;
      }
      // #603 ID欠落明細は同一商品へ合算せず明細ごとに分け、非数値IDは文字列で区別する
      const mapKey = key === null ? `missing:${oi}:${li}` : `id:${key}`;
      if (key === null) missingIdLines++;
      const lineTitle = firstVisibleText(line.title,line.name,line.item_name);
      const cur = byItem.get(mapKey) ?? { item_id: key !== null ? idValue(key) : firstIdValue(line.item_id,line.id),
        title: lineTitle || (key === null ? "商品ID不明" : `商品ID ${key}`), /* 判定74 */ // 判定66 空白名を素通ししない
        title_placeholder: !lineTitle, // 判定76 先行明細が無名でも後続明細の実名で補う
        quantity: 0, sales: 0, orders: 0, sales_missing_lines: 0, negative_sales_lines: 0, negative_sales_yen: 0 };
      if (cur.title_placeholder && lineTitle) { cur.title = lineTitle; cur.title_placeholder = false; } // 判定76
      cur.quantity=satAdd(cur.quantity,amt);
      const lineSales = validNum(line.total) ?? (validNum(line.price) !== null ? satMul(validNum(line.price)!, amt) : null);
      if (lineSales === null) { cur.sales_missing_lines++; salesMissingLines++; } // #604 価格欠落を0円売上にしない
      else if (lineSales < 0) { cur.negative_sales_lines++; cur.negative_sales_yen=satAdd(cur.negative_sales_yen,lineSales); negativeSalesLines++; negativeSalesYen=satAdd(negativeSalesYen,lineSales); } // #654 負の明細合計を売上に混ぜず分離開示
      else cur.sales=satAdd(cur.sales,lineSales);
      if (!seen.has(mapKey)) { cur.orders++; seen.add(mapKey); }
      byItem.set(mapKey, cur);
    });
  });
  const ranking = [...byItem.values()].map(({ title_placeholder: _tp, ...r }) => ({ ...r, sales_is_lower_bound: r.sales_missing_lines > 0, quantity: clampFinite(Math.round(satMul(r.quantity, sc))), sales: clampFinite(Math.round(satMul(r.sales, sc))), negative_sales_yen: clampFinite(Math.round(satMul(r.negative_sales_yen, sc))), orders: clampFinite(Math.round(satMul(r.orders, sc))), quantity_sampled: clampFinite(r.quantity), sales_sampled: clampFinite(r.sales), orders_sampled: clampFinite(r.orders), sample_scale: sc })).sort((a, b) => b.sales - a.sales || b.quantity - a.quantity || tieCmp(a, b)); // #481 判定73
  const soldKeys = new Set([...byItem.keys()].filter(k => k.startsWith("id:")).map(k => k.slice(3)));
  const effS = (i: any) => effectiveStock(i); // #416
  // #848 小数・負在庫（種類相殺で正味正を含む）は死に筋候補へ混ぜず異常として分離する
  const anomalyOf = (i: any) => { const a = stockAnomalies(i); return { ...a, negative: a.negative || hasNegativeStock(i) }; };
  const isAnomaly = (i: any) => { const a = anomalyOf(i); return a.decimal || a.negative; };
  const unsoldVisible = items.filter((i) => i.visible === true && !(firstIdKey(i.id,(i as any).item_id) /* 判定77 */ !== null && soldKeys.has(firstIdKey(i.id,(i as any).item_id) /* 判定77 */!))); // #603/#477
  const deadStock = unsoldVisible
    .filter((i) => effS(i) > 0 && !isAnomaly(i))
    .map((i) => { const pr = validPrice((i as any).price); return { item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i), stock: effS(i), stock_unknown: stockUnknown(i), price: pr, price_missing: pr === null || pr < 0, stock_value: satMul(Math.max(0, pr ?? 0), effS(i)), /* 判定73 */ stock_value_is_lower_bound: stockUnknown(i) || pr === null || pr < 0 }; }) // 判定66
    .sort((a, b) => b.stock_value - a.stock_value || tieCmp(a, b)); // 判定73
  const deadAnomaly = unsoldVisible.filter((i) => isAnomaly(i))
    .map((i) => { const a = anomalyOf(i); return { item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */, item_name: itemNameOf(i), stock: effS(i), stock_unknown: stockUnknown(i), price: validPrice((i as any).price), decimal_stock: a.decimal, negative_stock: a.negative, negative_stock_units: a.negative_units }; });
  return {
    analyzed_orders: details.filter((o) => !isCancelled(o)).length,
    ranking: ranking.slice(0, 50), ranking_count: ranking.length, ranking_shown: Math.min(ranking.length, 50), dead_stock_count: deadStock.length, // #404
    dead_stock_candidates: deadStock.slice(0, 50), stock_unknown_items: deadStock.filter(r => r.stock_unknown).length,
    dead_stock_price_missing_items: deadStock.filter(r => r.price_missing).length, // 判定66 価格欠落・負価格の在庫金額0を確定値と偽らない
    dead_stock_value_is_lower_bound: deadStock.some(r => r.stock_value_is_lower_bound),
    missing_item_id_lines: missingIdLines, name_matched_lines: nameMatchedLines, name_ambiguous_lines: nameAmbiguousLines, quantity_unknown_lines: quantityUnknownLines, sales_missing_lines: salesMissingLines,
    negative_sales_lines: negativeSalesLines, negative_sales_yen: clampFinite(Math.round(satMul(negativeSalesYen, sc))), // #654
    negative_quantity_lines: negativeQuantityLines, negative_quantity_units: clampFinite(Math.round(satMul(negativeQuantityUnits, sc))), // #849
    decimal_stock_items: items.filter((i) => stockAnomalies(i).decimal).length, // #848
    negative_stock_items: items.filter((i) => hasNegativeStock(i) || stockAnomalies(i).negative).length, // #620/#848 負在庫は死に筋評価に入れず件数開示
    stock_anomaly_items: items.filter((i) => isAnomaly(i)).length,
    dead_stock_anomaly_count: deadAnomaly.length, dead_stock_anomaly_items: deadAnomaly.slice(0, 50),
    judgment_uncertain: judgmentUncertain, // #470
    note: (judgmentUncertain ? "明細は標本（または取得失敗あり）のため、死に筋候補は判定不確実です（未抽出注文で売れた商品が混ざる可能性があります）。" : "明細取得できた注文だけの集計です。死に筋候補は期間内に明細がなかった公開在庫あり商品です。")
      + (missingIdLines ? `商品ID欠落明細${missingIdLines}件は合算せず個別に数えています。` : "")
      + (nameMatchedLines ? `商品IDのない明細${nameMatchedLines}件は一意な商品名で結び付けています。` : "")
      + (nameAmbiguousLines ? `同名商品が複数あるため結び付けなかった明細${nameAmbiguousLines}件があります。` : "")
      + (salesMissingLines ? `価格・明細合計が欠落した明細${salesMissingLines}件は売上に含めていません（0円扱いしません）。` : "")
      + (negativeSalesLines ? `明細合計が負数の明細${negativeSalesLines}件は売上から分離し negative_sales_* に開示しています。` : "")
      + (negativeQuantityLines ? `数量が負数の明細${negativeQuantityLines}件は販売数・売上から分離し negative_quantity_* に開示しています。` : "")
      + (deadAnomaly.length ? `小数・負在庫の未販売公開商品${deadAnomaly.length}件は死に筋候補に数えず dead_stock_anomaly_items に分離しています。` : "")
      + (deadStock.some(r => r.price_missing) ? `価格欠落・負価格の死に筋候補${deadStock.filter(r => r.price_missing).length}件は stock_value が既知分の下限です（price_missing）。` : ""),
  };
}

interface CategoryItemLike extends ItemDetailLike {
  categories?: Array<{ id: number; name: string }>;
}

/** カテゴリ別の商品構成・在庫金額と、明細がある場合のカテゴリ別売上。
 * #541 階層: 子カテゴリの商品・売上は親カテゴリへも集計する。同一idの重複は排除し、
 * 同名でもidが違えば別カテゴリとして分ける。 */
export function analyzeCategories(items: CategoryItemLike[], details: OrderDetailLike[] = [], scale = 1) { const sc = sampleScale(scale) /* 判定69 */; // #481
  type Cat = { id: number | string | null; name: string; parent_id: number | string | null; key: string; synthetic?: boolean };
  // #603 ID欠落カテゴリは同名でも合算せず出現ごとに分け、非数値IDは文字列で区別する。
  // 先行ゼロ・型違いの数値IDは同一視する（"0012"＝12）。
  // #649 parent_id だけから合成した名前（カテゴリID N）は、後から正式名が来たら順序によらず上書きする。
  const mergeCat = (dst: { name: string; parent_id: number | string | null; synthetic?: boolean }, src: Cat) => {
    if (dst.synthetic && !src.synthetic) { dst.name = src.name; dst.synthetic = false; }
    if (src.parent_id !== null && (dst.parent_id === null || !src.synthetic)) dst.parent_id = src.parent_id;
  };
  // #960 カテゴリ要素の別名（category_id/category_name）も id/name と同等に読む
  const catIdRaw = (c: any) => firstIdValue(c?.id,c?.category_id); // 判定67 空白・無効な id で category_id を隠さない
  const catNameRaw = (c: any): string | null => hasVisibleText(c?.name) ? c.name
    : hasVisibleText(c?.category_name) ? c.category_name : null; // 判定72 不可視のみのカテゴリ名は欠落
  // 判定94 parent がオブジェクトでなく数値ID形状の文字列・数値（parent:"2"）でも
  // 親カテゴリIDとして読む。名前文字列はIDと誤認しないため数値形状に限り、
  // 自分自身を指す値は循環・自己親化を避けて無視する。parent_id が明示されればそちらを優先する。
  const scalarParentId = (c: any): number | string | null => {
    const v = c?.parent;
    if (typeof v !== "number" && typeof v !== "string") return null;
    const k = idKeyOf(v);
    return k !== null && /^[+-]?\d+(\.\d+)?$/.test(k) && k !== idKeyOf(catIdRaw(c)) ? v : null;
  };
  // 判定58: 親子関係を全商品から先に収集する。商品をまたいで階層が分かれていても
  // （孫は商品A、子→親は商品B）祖先まで遡って集計できるようにする。
  type CatInfo = { id: number | string | null; name: string; parent_id: number | string | null; synthetic: boolean };
  const catInfo = new Map<string, CatInfo>();
  // 判定72 深さ上限で祖先を黙って切らない。循環は訪問済みオブジェクト集合で防ぐ
  const collectCat = (start: any): void => { // 判定73 深い階層でも再帰スタック超過にしない（反復）
    const visited = new Set<any>();
    for (let c: any = start; c && typeof c === "object" && !visited.has(c);) {
    visited.add(c);
    const idKey = idKeyOf(catIdRaw(c));
    const parent = c.parent && typeof c.parent === "object" ? c.parent : null;
    const parentIdRaw = firstIdValue(parent ? catIdRaw(parent) : null, c.parent_id, scalarParentId(c)); // 判定67/94
    const parentKey = idKeyOf(parentIdRaw);
    const realName = catNameRaw(c); const hasRealName = realName !== null;
    if (idKey !== null) {
      const info: CatInfo = { id: idValue(catIdRaw(c)),
        name: hasRealName ? realName! : `カテゴリID ${idKey}`,
        parent_id: idValue(parentIdRaw), synthetic: !hasRealName };
      const prev = catInfo.get(idKey);
      if (!prev) catInfo.set(idKey, info);
      else { const view = { ...prev }; mergeCat(view, { ...info, key: `id:${idKey}` }); catInfo.set(idKey, { ...prev, ...view }); }
    }
    if (parent) { c = parent; continue; }
    if (parentKey !== null && !catInfo.has(parentKey)) {
      const parentName = hasVisibleText(c.parent_name) ? c.parent_name : null;
      catInfo.set(parentKey, { id: idValue(parentIdRaw),
        name: parentName ?? `カテゴリID ${parentKey}`, parent_id: null, synthetic: parentName === null });
    }
    break;
    }
  };
  for (const item of items) {
    if (Array.isArray(item.categories)) for (const c of item.categories) collectCat(c);
    const it: any = item;
    // 判定72 フラット形状（category_id/category_name + parent_id/parent_name）も
    // 親子関係として収集する。category_id単独形状でも祖先展開できるようにする。
    // 判定65 category_id と一致する category_name は、そのIDの正式名として収集する
    const fname = hasVisibleText(it?.category_name) ? it.category_name.trim()
      : hasVisibleText(it?.category) ? it.category.trim() : null;
    if (idKeyOf(it?.category_id) !== null || fname) {
      collectCat({ id: it.category_id, name: fname ?? undefined,
        parent_id: it.parent_id, parent_name: it.parent_name });
    }
    if (it.category && typeof it.category === "object" && !Array.isArray(it.category)) {
      collectCat({ ...it.category,
        parent_id: it.category.parent_id ?? it.parent_id,
        parent_name: it.category.parent_name ?? it.parent_name });
    }
  }
  const expand = (cats: any[], itemIdx: number): Cat[] => {
    const out: Cat[] = []; const seen = new Map<string, Cat>();
    // 判定72 深さ上限で切らない。循環は訪問済みID＋オブジェクト集合で防ぐ
    const push = (start: any, startPath: string, visited: Set<string>) => { // 判定73 反復化
      // 判定104 有効要素と混在する null・非オブジェクト要素も黙って落とさず
      // 「カテゴリ不明」として個別に開示する（{} 要素のID不明開示と同基準）
      if (!start || typeof start !== "object" || Array.isArray(start)) {
        const key = `missing:${itemIdx}:${startPath}`;
        if (!seen.has(key)) { const cat: Cat = { id: null, name: "カテゴリ不明", parent_id: null, key }; seen.set(key, cat); out.push(cat); }
        return;
      }
      const visitedObj = new Set<any>();
      for (let c: any = start, path = startPath; c && typeof c === "object" && !visitedObj.has(c);) {
      visitedObj.add(c);
      const idKey = idKeyOf(catIdRaw(c));
      const parent = c.parent && typeof c.parent === "object" ? c.parent : null;
      const known = idKey !== null ? catInfo.get(idKey) : undefined;
      const parentIdRaw = firstIdValue(parent ? catIdRaw(parent) : null, c.parent_id, scalarParentId(c), known?.parent_id); // 判定67/94
      const parentKey = idKeyOf(parentIdRaw);
      const realName = catNameRaw(c); const hasRealName = realName !== null;
      // 判定78 名前だけカテゴリは形状によらず名前キーで合算する
      // （categories:[{name:C}] と category_name:C を別カテゴリに分裂させない。
      // assortmentGapPlan と同基準。ID欄に無効値が入っている要素は従来どおり
      // 商品ごとに分け、特定できないID欠落として開示する）。
      const hasIdField = (("id" in c && c.id !== null && c.id !== undefined && c.id !== "")
        || ("category_id" in c && c.category_id !== null && c.category_id !== undefined && c.category_id !== ""));
      const key = idKey !== null ? `id:${idKey}`
        : (realName && (c._nameKey || !hasIdField) ? `name:${nameKeyOf(realName)}` : `missing:${itemIdx}:${path}`);
      const cat: Cat = { id: idValue(catIdRaw(c)),
        name: hasRealName ? realName! : (known && !known.synthetic ? known.name : (idKey === null ? "カテゴリID不明" : `カテゴリID ${idKey}`)),
        parent_id: idValue(parentIdRaw), key, synthetic: !hasRealName && !(known && !known.synthetic) && idKey !== null };
      const prev = seen.get(key);
      if (!prev) { seen.set(key, cat); out.push(cat); } else mergeCat(prev, cat); // #649 同一商品内でも合成名→正式名へ更新
      if (idKey !== null) { if (visited.has(idKey)) break; visited.add(idKey); } // 循環防止
      path = `${path}.p`;
      if (parent) { c = parent; continue; }
      if (parentKey !== null) {
        const info = catInfo.get(parentKey);
        c = { id: info?.id ?? parentIdRaw,
          name: info && !info.synthetic ? info.name : (hasVisibleText(c.parent_name) ? c.parent_name : undefined),
          parent_id: info?.parent_id ?? null };
        continue;
      }
      break;
      }
    };
    cats.forEach((c, i) => push(c, String(i), new Set<string>()));
    return out;
  };
  const itemCats = new Map<string, Cat[]>();
  type CatRow = { category_id: number | string | null; category_name: string; parent_category_id: number | string | null; item_count: number; visible_count: number; hidden_count: number; unknown_count: number; stock_units: number; stock_value: number; stock_unknown_count: number; negative_stock_count: number; negative_stock_units: number; negative_stock_value: number; decimal_stock_count: number; price_missing_count: number; no_detail_count: number; no_image_count: number; sales: number; quantity: number; sales_missing_lines: number; negative_sales_lines: number; negative_sales: number; negative_quantity_lines: number; negative_quantity_units: number };
  const byCat = new Map<string, CatRow>();
  const syntheticRow = new Map<string, boolean>(); // #649 合成名のままの行かどうか
  const lowerBoundKeys = new Set<string>(); // 判定58 異常分離で正味在庫が残るカテゴリは下限
  const ensure = (cat: Cat, keyOverride?: string): CatRow => {
    const key = keyOverride ?? cat.key;
    if (!byCat.has(key)) { byCat.set(key, { category_id: cat.id, category_name: cat.name, parent_category_id: cat.parent_id, item_count: 0, visible_count: 0, hidden_count: 0, unknown_count: 0, stock_units: 0, stock_value: 0, stock_unknown_count: 0, negative_stock_count: 0, negative_stock_units: 0, negative_stock_value: 0, decimal_stock_count: 0, price_missing_count: 0, no_detail_count: 0, no_image_count: 0, sales: 0, quantity: 0, sales_missing_lines: 0, negative_sales_lines: 0, negative_sales: 0, negative_quantity_lines: 0, negative_quantity_units: 0 });
      syntheticRow.set(key, cat.synthetic === true); }
    else { // #649 後から来た正式名・parent_id で合成名を上書きする（出現順に依存しない）
      const row = byCat.get(key)!;
      const view = { name: row.category_name, parent_id: row.parent_category_id, synthetic: syntheticRow.get(key) === true };
      mergeCat(view, cat);
      row.category_name = view.name; row.parent_category_id = view.parent_id; syntheticRow.set(key, view.synthetic === true);
    }
    return byCat.get(key)!;
  };
  let missingCategoryIdItems = 0; let invalidCategoryItems = 0; // #682
  const duplicateItemIds = new Set<string>(); // #971 同一商品ID重複行で売上先カテゴリを上書きしない
  items.forEach((item, itemIdx) => {
    const hasCats = Array.isArray(item.categories) && item.categories.length > 0;
    // 判定68 IDも名前も無い要素だけの categories は単独形状フォールバックへ倒す
    // （assortmentGapPlan/emptyCategories と統一。「カテゴリID不明」に化けさせない）
    const hasValidCat = hasCats && item.categories!.some((c: any) => c && typeof c === "object" && !Array.isArray(c)
      && (firstIdKey(c.id, c.category_id) !== null || catNameRaw(c) !== null));
    let expanded = hasValidCat ? expand(item.categories!, itemIdx) : [];
    if (!expanded.length) {
      // #960 categories 配列が無い形状（category_name/category 文字列・category オブジェクト・categories 文字列）も
      // 品揃え空白（assortmentGapPlan）と同基準でカテゴリとして読む。「カテゴリなし」に化けさせない。
      const it: any = item;
      const single = it.category && typeof it.category === "object" ? it.category : null;
      const fallbackName = (hasVisibleText(it.category_name) ? it.category_name.trim() : null)
        ?? (hasVisibleText(it.category) ? it.category.trim() : null); // categories文字列は判定58どおり未設定扱い
      // 判定72 フラット parent_id/parent_name を読み、category_id単独形状でも祖先展開する
      if (single) expanded = expand([{ ...single,
        name: hasVisibleText(single.name) ? single.name : (fallbackName ?? single.name),
        parent_id: single.parent_id ?? it.parent_id,
        parent_name: single.parent_name ?? it.parent_name }], itemIdx);
      else if (fallbackName || idKeyOf(it.category_id) !== null) {
        expanded = expand([{ id: it.category_id, name: fallbackName ?? undefined,
          parent_id: it.parent_id, parent_name: it.parent_name, _nameKey: true }], itemIdx);
      }
    }
    // #682/判定104 不正要素（null・非オブジェクト・配列）は有効要素と混在しても開示する
    if (hasCats && (item.categories!.some((c: any) => !c || typeof c !== "object" || Array.isArray(c))
      || (!hasValidCat && expanded.length === 0))) invalidCategoryItems++;
    const cats = expanded.length ? expanded : [{ id: null, name: hasCats ? "カテゴリ不明" : "カテゴリなし", parent_id: null, key: hasCats ? "invalid" : "none" }];
    if ((hasCats || expanded.length) && cats.some(c => c.id === null && !c.key.startsWith("name:"))) missingCategoryIdItems++;
    const itemKey = firstIdKey(item.id,(item as any).item_id) /* 判定77 */;
    if (itemKey !== null) {
      const prevCats = itemCats.get(itemKey);
      if (prevCats) { // #971 重複行のカテゴリは和集合にし、後行で前行の売上先を消さない
        duplicateItemIds.add(itemKey);
        const merged = [...prevCats];
        for (const c of cats) if (!merged.some(x => x.key === c.key)) merged.push(c);
        itemCats.set(itemKey, merged);
      } else itemCats.set(itemKey, cats);
    } // #603/#682/#767 不正カテゴリは「カテゴリ不明」行へ売上も寄せる（空配列で「カテゴリなし」にしない）
    for (const cat of cats) {
      const row = ensure(cat);
      row.item_count++;
      if (item.visible === false) row.hidden_count++; else if (item.visible === true) row.visible_count++; else row.unknown_count++; // #477
      const _es = effectiveStock(item);
      const rawPrice = validPrice((item as any).price);
      const price = Math.max(0, rawPrice ?? 0);
      // #650 価格欠落・負価格で在庫がある商品は stock_value を下限として開示する
      if (_es > 0 && (rawPrice === null || rawPrice < 0)) row.price_missing_count++;
      // 判定58: 種類要素の小数・負数は相殺させず分離する（[{1.5},{-0.5}] を stock_units 1 にしない）
      const anom = stockAnomalies(item);
      if (anom.decimal) row.decimal_stock_count++;
      if (anom.negative) { row.negative_stock_count++; row.negative_stock_units=satAdd(row.negative_stock_units,anom.negative_units); row.negative_stock_value=satAdd(row.negative_stock_value,satMul(price, anom.negative_units)); } // #620 負在庫を評価額から分離
      if (anom.decimal || anom.negative) { if (_es > 0) lowerBoundKeys.add(cat.key); }
      else { row.stock_units=satAdd(row.stock_units,_es); row.stock_value=satAdd(row.stock_value,satMul(price, _es)); }
      if (stockUnknown(item)) row.stock_unknown_count++;
      if (!descOf(item).trim()) row.no_detail_count++;
      if (!hasImage(item)) row.no_image_count++; // #488
    }
  });
  let missingItemIdLines = 0, quantityUnknownLines = 0, salesMissingLines = 0, negativeSalesLines = 0; // #654
  // #970 IDなし名前だけ明細は一意な商品名でのみカテゴリへ結び付ける（「商品未取得」に化けさせない）
  let nameMatchedLines = 0, nameAmbiguousLines = 0;
  const itemNameCounts = new Map<string, number>(); const uniqueItemNameKey = new Map<string, string>();
  const seenItemNameId = new Set<string>(); // 判定63 同一IDの重複行は同名複数にしない
  for (const i of items) { const n = nameKeyOf(itemNameOf(i)); // 判定67 全角・空白ゆれを名前照合で吸収 if (!n) continue;
    const ik = firstIdKey(i.id,(i as any).item_id) /* 判定77 */; const dk = n + "\u0000" + (ik ?? ("row" + seenItemNameId.size));
    if (!seenItemNameId.has(dk)) { seenItemNameId.add(dk); itemNameCounts.set(n, satAdd(itemNameCounts.get(n)??0,1)); }
    if (ik !== null && !uniqueItemNameKey.has(n)) uniqueItemNameKey.set(n, ik); }
  let negativeQuantityLines = 0, negativeQuantityUnits = 0; // #849
  for (const o of details) {
    if (isCancelled(o)) continue;
    for (const line of orderLinesOf(o)) { // #602/判定61
      if (isCancelled(line)) continue;
      const amt = lineQuantity(line); // #720/#766 amount不正・小数時は quantity へ倒す
      if (amt === null || !Number.isInteger(amt)) { quantityUnknownLines++; continue; } // #601/#689
      let lineKey = firstIdKey(line.item_id,line.id);
      if (lineKey === null) {
        const ln = nameKeyOf(firstVisibleText(line.name,line.title,line.item_name)); // 判定74 不可視のみ明細名で実名を塞がない // 判定67
        if (ln && itemNameCounts.get(ln) === 1 && uniqueItemNameKey.has(ln)) { lineKey = uniqueItemNameKey.get(ln)!; nameMatchedLines++; }
        else if (ln && (itemNameCounts.get(ln) ?? 0) > 1) nameAmbiguousLines++;
      }
      if (lineKey === null) missingItemIdLines++;
      const cats = lineKey !== null ? itemCats.get(lineKey) : undefined;
      const targets: Array<{ cat: Cat; key?: string }> = cats?.length ? cats.map(c => ({ cat: c }))
        : cats ? [{ cat: { id: null, name: "カテゴリなし", parent_id: null, key: "none" }, key: "none" }]
        : [{ cat: { id: null, name: "商品未取得", parent_id: null, key: "unknown_item" }, key: "unknown_item" }];
      if (amt < 0) { // #849 負数量は売上・数量へ混ぜずカテゴリ別にも分離開示する
        negativeQuantityLines++; negativeQuantityUnits=satAdd(negativeQuantityUnits,amt);
        for (const t of targets) { const row = ensure(t.cat, t.key); row.negative_quantity_lines++; row.negative_quantity_units=satAdd(row.negative_quantity_units,satMul(amt, sc)); }
        continue;
      }
      const lineSales = validNum(line.total) ?? (validNum(line.price) !== null ? satMul(validNum(line.price)!, amt) : null);
      if (amt === 0) { // 判定68 数量0でも負の明細合計はカテゴリ別に分離開示する
        if (lineSales !== null && lineSales < 0) {
          negativeSalesLines++;
          for (const t of targets) { const row = ensure(t.cat, t.key); row.negative_sales_lines++; row.negative_sales=satAdd(row.negative_sales,satMul(lineSales, sc)); }
        }
        continue;
      }
      if (lineSales === null) salesMissingLines++;
      else if (lineSales < 0) negativeSalesLines++; // #654 負の明細合計は売上へ混ぜない
      for (const t of targets) {
        const row = ensure(t.cat, t.key);
        if (lineSales === null) row.sales_missing_lines++;
        else if (lineSales < 0) { row.negative_sales_lines++; row.negative_sales=satAdd(row.negative_sales,satMul(lineSales, sc)); }
        else row.sales=satAdd(row.sales,satMul(lineSales, sc)); // #359/#481/#604
        row.quantity=satAdd(row.quantity,satMul(amt, sc));
      }
    }
  }
  return {
    categories: [...byCat.entries()].map(([key, r]) => ({ ...r, sales: clampFinite(Math.round(r.sales)), quantity: clampFinite(Math.round(r.quantity)), negative_sales: clampFinite(Math.round(r.negative_sales)), negative_quantity_units: clampFinite(Math.round(r.negative_quantity_units)), stock_value: clampFinite(r.stock_value), stock_units: clampFinite(r.stock_units), negative_stock_value: clampFinite(r.negative_stock_value), /* 判定73 */ stock_value_is_lower_bound: r.stock_unknown_count > 0 || r.price_missing_count > 0 || lowerBoundKeys.has(key), sample_scale: sc })).sort((a, b) => b.sales - a.sales || b.stock_value - a.stock_value || tieCmp(a, b)), // #650 判定58/73
    analyzed_order_details: details.filter((o) => !isCancelled(o)).length, // #733 キャンセル明細を分析対象に数えない
    cancelled_order_details: details.filter((o) => isCancelled(o)).length,
    missing_category_id_items: missingCategoryIdItems, invalid_category_items: invalidCategoryItems, // #682
    missing_item_id_lines: missingItemIdLines, name_matched_lines: nameMatchedLines, name_ambiguous_lines: nameAmbiguousLines,
    duplicate_item_ids: duplicateItemIds.size,
    quantity_unknown_lines: quantityUnknownLines, sales_missing_lines: salesMissingLines, negative_sales_lines: negativeSalesLines,
    negative_quantity_lines: negativeQuantityLines, negative_quantity_units: clampFinite(Math.round(satMul(negativeQuantityUnits, sc))), // #849
    note: (details.length ? "複数カテゴリ商品の売上は各カテゴリへ重複計上されます。子カテゴリ分は親カテゴリへも集計されます。" : "注文明細未取得のため売上は0です。max_order_detailsを指定するとカテゴリ別売上も集計します。子カテゴリ分は親カテゴリへも集計されます。")
      + "stock_unknown_count>0またはprice_missing_count>0のカテゴリは在庫金額（stock_value）が既知分の下限です（stock_value_is_lower_bound）。負在庫は negative_stock_count / negative_stock_value へ、負の明細合計は negative_sales へ分離しています。"
      + (missingCategoryIdItems ? `カテゴリIDが特定できない商品${missingCategoryIdItems}件は合算せず個別に数えています（名前だけのカテゴリは名前で合算しています）。` : "")
      + (negativeQuantityLines ? `数量が負数の明細${negativeQuantityLines}件は売上・数量から分離し negative_quantity_* に開示しています。` : ""),
  };
}

/** キャンペーン観点：クーポン・コイン割引、流入元、注文経路。 */
export function analyzeCampaign(orders: OrderDetailLike[]) {
  // 判定78 合計は補償付き加算（sumFinite）。[1e308,100,-1e308] の100を消さない。
  let couponOrders = 0, coinOrders = 0, totalMissing = 0;
  const couponAmountList: number[] = [], coinAmountList: number[] = [], salesList: number[] = [];
  let negativeTotalOrders = 0; const negativeTotalSalesList: number[] = []; // #724 負合計を黙って売上へ相殺しない
  let negativeDiscountOrders = 0, invalidDiscountOrders = 0; // #724 負・不正な割引額の開示
  // #717 __proto__ 等の外部文字列キーで Object.prototype を汚染しないよう Map で集計する
  const byReferrer = new Map<string, { orders: number; salesList: number[]; total_missing_orders: number }>();
  const byVia = new Map<string, { orders: number; salesList: number[]; total_missing_orders: number }>();
  for (const o of orders) {
    if (isCancelled(o)) continue;
    const total = orderTotal(o); // #599/#600 欠落を0円・小計代用にしない
    if (total === null) totalMissing++; else { salesList.push(total); if (total < 0) { negativeTotalOrders++; negativeTotalSalesList.push(total); } } // #724 判定78
    // #720 amounts側が不正でも直下 coupon_discount/coin_discount へ倒す（normalize と同基準）
    const coupon = firstValidNum(o.amounts?.coupon_discount?.amount, (o as any).coupon_discount?.amount);
    const coin = firstValidNum(o.amounts?.coin_discount?.amount, (o as any).coin_discount?.amount);
    const discountPresent = (v: any) => v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");
    // 判定58: coupon_discount 自体が数値等の非オブジェクト形状でも invalid として数える
    // （{amount} 形状でない割引を黙って無視しない）
    // 判定63 割引オブジェクトが存在するのに amount が取れない場合（空オブジェクト{}含む）も割引額不明として開示する
    const discountMalformed = (v: any) => discountPresent(v);
    if ((coupon !== null && coupon < 0) || (coin !== null && coin < 0)) negativeDiscountOrders++;
    if ((coupon === null && (discountMalformed(o.amounts?.coupon_discount) || discountMalformed((o as any).coupon_discount)))
      || (coin === null && (discountMalformed(o.amounts?.coin_discount) || discountMalformed((o as any).coin_discount)))) invalidDiscountOrders++;
    if (coupon !== null && coupon > 0) { couponOrders++; couponAmountList.push(coupon); }
    if (coin !== null && coin > 0) { coinOrders++; coinAmountList.push(coin); }
    // 判定67 流入元はドメインへ正規化する（URL・パス・ポート・末尾ドット・
    // 全角ドットゆれで同一流入元を分裂させない。www等のサブドメインは区別する）
    // 判定75 空白・不可視のみの site_domain で domain/url を塞がない
    const refValue = typeof o.referrer === "string" ? o.referrer
      : [o.referrer?.site_domain, (o.referrer as any)?.domain, (o.referrer as any)?.url]
          .find((v: any) => hasVisibleText(v)); // 判定68 referrer文字列・別名形状も読む
    const refRaw = typeof refValue === "string" ? refValue.normalize("NFKC").replace(INVISIBLE_RE, "").trim().toLowerCase() : ""; // 判定76 タグ文字等でも同一流入元を分裂させない
    // 判定69 プロトコル相対URL（//example.com）・国際化ドメイン（例え.jp＝xn--…）・
    // IPv6・既定ポートゆれで同一流入元を分裂させない。URL解釈できない値は従来の切り出しへ倒す。
    let refHost = "";
    if (refRaw) {
      try { refHost = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(refRaw) ? refRaw : `https://${refRaw.replace(/^\/\//, "")}`).hostname.replace(/\.+$/, ""); }
      catch { refHost = refRaw.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^\/\//, "").split(/[\/?#]/)[0].split("@").pop()!.replace(/:\d+$/, "").replace(/\.+$/, ""); }
    }
    const ref = refHost || "記録なし"; // #732
    const refRow = byReferrer.get(ref) ?? { orders: 0, salesList: [], total_missing_orders: 0 };
    refRow.orders++; if (total === null) refRow.total_missing_orders++; else refRow.salesList.push(total); // 判定78
    byReferrer.set(ref, refRow);
    const via = statusKeyOf(o.via) ?? "default"; // #732
    const viaRow = byVia.get(via) ?? { orders: 0, salesList: [], total_missing_orders: 0 };
    viaRow.orders++; if (total === null) viaRow.total_missing_orders++; else viaRow.salesList.push(total); // 判定78
    byVia.set(via, viaRow);
  }
  const count = orders.filter((o) => !isCancelled(o)).length;
  return {
    order_count: count, total_sales: sumFinite(salesList), total_missing_orders: totalMissing, // 判定78
    negative_total_orders: negativeTotalOrders, negative_total_sales: sumFinite(negativeTotalSalesList), // #724 判定78
    negative_discount_orders: negativeDiscountOrders, invalid_discount_orders: invalidDiscountOrders,
    coupon: { orders: couponOrders, discount_amount: sumFinite(couponAmountList), /* 判定78 */ usage_rate_percent: count ? Math.round(couponOrders / count * 1000) / 10 : 0 },
    coin: { orders: coinOrders, discount_amount: sumFinite(coinAmountList), /* 判定78 */ usage_rate_percent: count ? Math.round(coinOrders / count * 1000) / 10 : 0 },
    by_referrer_domain: Object.fromEntries([...byReferrer.entries()].sort((a, b) => b[1].orders - a[1].orders || a[0].localeCompare(b[0]))
      .map(([k, v]) => [k, { orders: v.orders, sales: sumFinite(v.salesList), total_missing_orders: v.total_missing_orders }])), // 判定78
    by_via: Object.fromEntries([...byVia.entries()].sort((a, b) => b[1].orders - a[1].orders || a[0].localeCompare(b[0]))
      .map(([k, v]) => [k, { orders: v.orders, sales: sumFinite(v.salesList), total_missing_orders: v.total_missing_orders }])), // #717 判定67 件数降順 判定78
    note: "流入元は記録がある注文だけです。キャンペーン名そのものはAPIから取得できないため、期間指定と組み合わせて比較してください。"
      + (totalMissing ? `合計金額が欠落した注文${totalMissing}件は売上に含めていません（0円・小計代用しません）。` : ""),
  };
}

/** #479 対象期間の補完。省略時は直近3ヶ月〜当日（JST）、片側指定は他方を補う。 */
export function resolveSeasonalPeriod(period?: { from?: string; to?: string }, today = jstDate(new Date().toISOString())): { from: string; to: string } {
  // 判定76 不可視混入・前後空白の日付は正規形へ寄せてから補完・比較する
  // （そのまま split("-") すると月が NaN 化し "0NaN-NaN-NaN" 期間になる）
  const rawFrom = period?.from, rawTo = period?.to;
  period = { from: normalizeDateString(rawFrom) ?? undefined, to: normalizeDateString(rawTo) ?? undefined };
  today = normalizeDateString(today) ?? today;
  // 判定78 指定された期間が実在しない日付（2026-02-30等）・形式不正なら、
  // 黙って直近3ヶ月等へ置換せず明示エラーにする（指定したつもりの期間と
  // 違う範囲を集計しない）。空文字・空白のみは未指定として補完する。
  // 拡張年（10000-01-01 / -0001-01-01）も実在日付として受ける。
  const valid=(s?:string)=>!!s&&dateStringMs(s)!==null; // #613 実在しない日付を期間にしない
  if (rawFrom !== undefined && rawFrom !== null && period.from !== undefined && !valid(period.from))
    throw new Error(`開始日が実在しない日付です: ${period.from}（YYYY-MM-DDで指定してください）。`);
  if (rawFrom !== undefined && rawFrom !== null && typeof rawFrom !== "string")
    throw new Error("開始日が実在しない日付です（YYYY-MM-DDで指定してください）。");
  if (rawTo !== undefined && rawTo !== null && period.to !== undefined && !valid(period.to))
    throw new Error(`終了日が実在しない日付です: ${period.to}（YYYY-MM-DDで指定してください）。`);
  if (rawTo !== undefined && rawTo !== null && typeof rawTo !== "string")
    throw new Error("終了日が実在しない日付です（YYYY-MM-DDで指定してください）。");
  const minus3=(d:string)=>{const m=/^(-?\d+)-(\d{2})-(\d{2})$/.exec(d)!;const y=Number(m[1]),mo=Number(m[2]),dd=Number(m[3]);const t=y*12+(mo-1)-3;const ny=Math.floor(t/12),nm=t-ny*12;const lastD=new Date(0);lastD.setUTCFullYear(ny,nm+1,0);const last=lastD.getUTCDate();return `${ny<0?"-"+String(-ny).padStart(4,"0"):String(ny).padStart(4,"0")}-${String(nm+1).padStart(2,"0")}-${String(Math.min(dd,last)).padStart(2,"0")}`;}; // 判定58/70/78 負年・拡張年でも壊さない
  const safeToday=valid(today)?today:jstDate(new Date().toISOString()); // 判定69 不正な基準日でNaN期間にしない
  let to=valid(period?.to)?period!.to!:safeToday;
  let from=valid(period?.from)?period!.from!:minus3(to);
  if((dateStringMs(from)??0)>(dateStringMs(to)??0)){ const t=from; from=to; to=t; } // 判定69 逆転指定を空期間として黙って集計しない（入替で解釈）判定78 拡張年比較
  return { from, to };
}

/** 月別・曜日別推移と、直近月平均による単純な翌月見込み（予測の断定はしない）。 */
export function analyzeSeasonality(orders: OrderSummaryLike[], period?: { from?: string; to?: string }) { // #479 曜日平均の分母は補完後の対象期間
  const byMonth: Record<string, { sales: number; orders: number; total_missing_orders: number }> = {};
  const byWeekday: Record<string, { sales: number; orders: number; total_missing_orders: number; occurrences: number; avg_sales_per_occurrence: number; avg_orders_per_occurrence: number }> = {}; // #419
  const names = ["日", "月", "火", "水", "木", "金", "土"];
  let totalMissing = 0, invalidDate = 0, outOfPeriod = 0, negativeOrders = 0, negativeSales = 0; // 判定65
  const resolvedEarly = resolveSeasonalPeriod(period);
  // #723/判定64 期間外注文は月・曜日集計へ混ぜない。期間省略時も補完期間（直近3ヶ月）で絞る
  // （曜日平均の分母は補完期間内の出現回数のため、期間外を入れると平均が水増しされる）。
  // 除外した期間外注文は out_of_period_orders で開示する。
  for (const o of orders) {
    if (isCancelled(o)) continue;
    const date = orderJstDate(o); // #613/#969 不正な ordered_at は created_at へ
    if (date === null) { invalidDate++; continue; }
    if ((dateDiffDays(date, resolvedEarly.from) ?? -1) < 0 || (dateDiffDays(date, resolvedEarly.to) ?? 1) > 0) { outOfPeriod++; continue; } // 判定70 拡張年比較
    const total = orderTotal(o); // #599 欠落を0円で平均に混ぜない
    if (total === null) totalMissing++;
    else if (total < 0) { negativeOrders++; negativeSales=satAdd(negativeSales,total); } // 判定65 負合計を黙って相殺しない
    const month = monthKeyOfDateString(date); // 判定70
    byMonth[month] ??= { sales: 0, orders: 0, total_missing_orders: 0 };
    if (total === null) byMonth[month].total_missing_orders++; else byMonth[month].sales=satAdd(byMonth[month].sales,total);
    byMonth[month].orders++;
    const wd = names[new Date(dateStringMs(date)!).getUTCDay()]; // 判定70 拡張年で曜日を undefined にしない
    byWeekday[wd] ??= { sales: 0, orders: 0, total_missing_orders: 0, occurrences: 0, avg_sales_per_occurrence: 0, avg_orders_per_occurrence: 0 };
    if (total === null) byWeekday[wd].total_missing_orders++; else byWeekday[wd].sales=satAdd(byWeekday[wd].sales,total);
    byWeekday[wd].orders++;
  }
  const resolved=resolveSeasonalPeriod(period); // #479 省略・片側指定を補完
  const todayStr=jstDate(new Date().toISOString());
  const periodInFuture=resolved.from>todayStr; // 判定52 未来期間は実績が無く見込みを出さない
  { // #419 曜日別は出現回数で割った平均も併記（期間内の偏りで合計が歪まない）
    const pFrom=resolved.from, pTo=resolved.to; // #479 分母は指定期間全体
    if (pFrom <= pTo) {
      // 判定70 広い期間でも日数分ループしない（週単位＋端数で出現回数を数える）
      const totalDays = (dateDiffDays(pTo, pFrom) ?? -1) + 1;
      const startDow = new Date(dateStringMs(pFrom)!).getUTCDay();
      for (let i = 0; i < 7; i++) {
        const wd = names[(startDow + i) % 7];
        byWeekday[wd] ??= { sales: 0, orders: 0, total_missing_orders: 0, occurrences: 0, avg_sales_per_occurrence: 0, avg_orders_per_occurrence: 0 };
        byWeekday[wd].occurrences += Math.floor(totalDays / 7) + (i < totalDays % 7 ? 1 : 0);
      }
      for (const v of Object.values(byWeekday)) {
        v.avg_sales_per_occurrence = v.occurrences ? Math.round(v.sales / v.occurrences) : 0;
        v.avg_orders_per_occurrence = v.occurrences ? Math.round((v.orders / v.occurrences) * 100) / 100 : 0;
      }
    }
  }
  const months = Object.keys(byMonth).sort((a,b)=>(dateStringMs(a+"-01")??0)-(dateStringMs(b+"-01")??0)); // 判定70
  // 判定67 月別は月順、曜日別は月曜始まりの曜日順で返す（出現順に依存させない）
  const sortedMonth = Object.fromEntries(Object.entries(byMonth).sort(([a], [b]) => (dateStringMs(a+"-01")??0)-(dateStringMs(b+"-01")??0))); // 判定70
  const weekdayOrder = ["月", "火", "水", "木", "金", "土", "日"];
  const sortedWeekday = Object.fromEntries(Object.entries(byWeekday).sort(([a], [b]) => weekdayOrder.indexOf(a) - weekdayOrder.indexOf(b)));
  const curMonth = monthKeyOfDateString(jstDate(new Date().toISOString())); // 判定70
  const filled: number[] = [];
  const excludedPartialMonths: string[] = []; // 判定64 境界の部分月は見込み平均から除外して開示する
  if(months.length||isValidDateString(normalizeDateString(period?.from) ?? "")){ let [y,m]=(isValidDateString(normalizeDateString(period?.from) ?? "")?monthKeyOfDateString(resolved.from):months[0]).split("-").map(Number); // 判定76 // 判定70 // #528 期間開始月から0埋め / 判定52 注文0件・期間省略でmonths[0]参照クラッシュしない
    // #480 ゼロ月を直近完了月（当月の前月）まで0埋めする。ただし対象期間の終了月を超えない
    // （過去期間指定で未来側のゼロ月を見込みに入れない）。期間終了が当月以降なら前月まで。
    const prevMonth=(()=>{const [cy,cm]=curMonth.split("-").map(Number);const t=cy*12+(cm-1)-1;const py=Math.floor(t/12),pm=t-py*12;return `${String(py).padStart(4,"0")}-${String(pm+1).padStart(2,"0")}`;})(); // 年0099等を1900年代に読み替えない
    const periodEndMonth=monthKeyOfDateString(resolved.to); // 判定70
    const endMonth=periodEndMonth<curMonth?periodEndMonth:prevMonth;
    const [cy,cm]=endMonth.split("-").map(Number);
    while(y<cy||(y===cy&&m<=cm)){ const k=`${String(y).padStart(4,"0")}-${String(m).padStart(2,"0")}`;
      // 判定64 完了暦月のみ見込みへ入れる（期間開始・終了で切れた部分月を丸ごと1か月として数えない）
      const lastD=new Date(0); lastD.setUTCFullYear(y,m,0);
      const monthEnd=`${k}-${String(lastD.getUTCDate()).padStart(2,"0")}`;
      const completeMonth = `${k}-01` >= resolved.from && monthEnd <= resolved.to && k < curMonth;
      if(completeMonth) filled.push(byMonth[k]?.sales??0);
      else if(k!==curMonth) excludedPartialMonths.push(k);
      m++; if(m>12){m=1;y++;} } }
  const firstDate = orders.filter(o=>!isCancelled(o)).map(o=>orderJstDate(o)).filter((d): d is string => d !== null && (dateDiffDays(d,resolved.from)??-1)>=0 && (dateDiffDays(d,resolved.to)??1)<=0).sort((a,b)=>(dateStringMs(a)??0)-(dateStringMs(b)??0))[0] ?? ""; // #723 判定70
  const recent = filled.slice(-3); // #380
  const lastDataMonth = months[months.length-1];
  const stale = !!lastDataMonth && lastDataMonth < curMonth && filled.length>0 && (()=>{const [ly,lm]=lastDataMonth.split("-").map(Number); const [cy2,cm2]=curMonth.split("-").map(Number); return (cy2-ly)*12+(cm2-lm)>1;})();
  // 判定65 未来期間（当月内でも）では部分月の売上を見込みにしない
  if (!recent.length && byMonth[curMonth] && !periodInFuture) { const est=byMonth[curMonth].sales; return { by_month: sortedMonth, by_weekday: sortedWeekday, period: resolved, total_missing_orders: totalMissing, negative_total_orders: negativeOrders, negative_total_sales: negativeSales, invalid_ordered_at_orders: invalidDate, out_of_period_orders: outOfPeriod, next_month_simple_estimate: est, estimate_basis: "当月の途中売上（部分月）", estimate_excluded_partial_months: excludedPartialMonths, estimate_first_month_may_be_partial: true, note: "当月のみのデータのため部分月の売上を目安として返します。季節性の判定には12か月以上のデータが必要です。" }; } // #396 部分月の可能性は下で明示（初販売月中と区別できないため除外しない）
  const estimate = periodInFuture ? 0 : recent.length ? Math.round(meanOf(recent)) : 0; // 判定74 // 判定52 未来期間の0を見込みと誤認させない
  return {
    by_month: sortedMonth, by_weekday: sortedWeekday, period: resolved,
    total_missing_orders: totalMissing, negative_total_orders: negativeOrders, negative_total_sales: negativeSales, invalid_ordered_at_orders: invalidDate, out_of_period_orders: outOfPeriod, // #723
    next_month_simple_estimate: estimate,
    estimate_period_in_future: periodInFuture,
    estimate_basis: periodInFuture ? "対象期間が未来のため見込みなし（実績のある期間を指定してください）" : stale ? `直近${recent.length}か月（完了暦月）の売上平均（最終データ${lastDataMonth}で鮮度が低い）` : recent.length ? `直近${recent.length}か月（完了暦月）の売上平均` : "データなし", estimate_stale: stale, estimate_excluded_partial_months: excludedPartialMonths, estimate_first_month_may_be_partial: !!(firstDate && !firstDate.endsWith("-01") && filled.length<=3),
    note: "単純平均による目安です。売上ゼロの月も直近完了月まで含めます。イベント・新刊・セール等の要因は含みません。季節性の判定には12か月以上のデータが必要です。"
      + (outOfPeriod ? `補完・指定期間外の注文${outOfPeriod}件は月・曜日集計に含めていません。` : "")
      + (excludedPartialMonths.length ? `境界の部分月（${excludedPartialMonths.join("、")}）は見込み平均から除外しています。` : "")
      + (negativeOrders ? `合計金額が負数の注文${negativeOrders}件（負合計${negativeSales}円）は月別・曜日別売上に純額で含めています。` : "")
      + (periodInFuture ? "対象期間が未来のため、翌月見込みは算出していません（0は売上予測ではありません）。" : ""),
  };
}

/** Markdown / CSV レポート生成（個人情報なし）。 */
export function buildSalesReport(orders: OrderDetailLike[], format: "markdown" | "csv" = "markdown", period?: { from?: string; to?: string }): string { // #479
  const s = summarizeSales(orders);
  const campaign = analyzeCampaign(orders);
  const season = analyzeSeasonality(orders, period); // #479
  if (format === "csv") {
    const rows = [["date", "sales", "orders", "total_missing_orders"], ...Object.entries(s.by_date).sort(([a],[b])=>(dateStringMs(a)??0)-(dateStringMs(b)??0)).map(([d, v]) => [d, String(v.sales), String(v.orders), String(v.total_missing_orders ?? 0)])]; // #847 判定70
    return rows.map((r) => r.join(",")).join("\n") + "\n";
  }
  const lines = [
    "# 売上レポート", "",
    `- 売上合計: ${s.total_sales.toLocaleString("ja-JP")}円`,
    `- 注文件数: ${s.order_count}件（キャンセル${s.cancelled_count}件）`,
    `- 平均注文単価: ${s.average_order_value.toLocaleString("ja-JP")}円`,
    ...(s.total_missing_orders ? [`- 合計金額が欠落した注文: ${s.total_missing_orders}件（売上・平均に含めていません）`] : []),
    ...(s.invalid_ordered_at_orders ? [`- 注文日時が不正な注文: ${s.invalid_ordered_at_orders}件（日別・月別集計に含めていません。売上合計・注文件数には含めています）`] : []), // #847
    ...(s.negative_total_orders ? [`- 合計金額が負数の注文: ${s.negative_total_orders}件（負合計${s.negative_total_sales.toLocaleString("ja-JP")}円。売上合計は純合計です）`] : []),
    ...(s.negative_subtotal_orders ? [`- 小計が負数の注文: ${s.negative_subtotal_orders}件（負小計合計${s.negative_subtotal_sales.toLocaleString("ja-JP")}円）`] : []), // #855
    ...(s.decimal_total_orders || s.decimal_subtotal_orders ? [`- 金額が小数（円未満）の注文: 合計${s.decimal_total_orders}件・小計${s.decimal_subtotal_orders}件（売上合計は純合計です）`] : []), // 判定67
    ...(s.total_items_is_lower_bound ? [`- 販売点数: ${s.total_items}点以上（数量不明明細${s.item_count_unknown_lines}件・点数不明注文${s.item_count_unknown_orders}件のため下限です）`] : []), // #844
    ...(s.unknown_status_orders ? [`- ステータスが未知・完了等の注文: ${s.unknown_status_orders}件（未発送には数えていません。売上・注文件数には含めています）`] : []), // 判定58
    `- 未発送: ${s.undispatched_count}件`,
    `- クーポン利用: ${campaign.coupon.orders}件 / 割引${campaign.coupon.discount_amount.toLocaleString("ja-JP")}円`,
    "", "## 日別売上", "", "| 日付 | 売上 | 件数 |", "|---|---:|---:|",
    ...Object.entries(s.by_date).sort(([a],[b])=>(dateStringMs(a)??0)-(dateStringMs(b)??0)).map(([d, v]) => `| ${d} | ${v.sales.toLocaleString("ja-JP")}円 | ${v.orders} |`), // 判定70
    "", "## 月別売上", "", "| 月 | 売上 | 件数 |", "|---|---:|---:|",
    ...Object.entries(season.by_month).sort(([a],[b])=>(dateStringMs(a+"-01")??0)-(dateStringMs(b+"-01")??0)).map(([m, v]) => `| ${m} | ${v.sales.toLocaleString("ja-JP")}円 | ${v.orders} |`), // 判定70
  ];
  return lines.join("\n") + "\n";
}
