/** #417 商品・注文のページング取得。同一バッチ内重複も排除し、
 * paginationが無い応答でも満杯なら続きを取得する（打ち切り開示と整合）。 */
import { normalizeOrders, hasUniqueKey, uniqueKeyOf } from "./normalize.js"; // 判定70
import { assertDateRange, normalizeDateString } from "./dates.js"; // 判定76
import { dedupeItemsById } from "./values.js"; // 判定78
import type { BaseClient } from "./client.js";
import type { ItemLike, OrderSummaryLike } from "./analysis.js";

const isPlainObj = (v: any): boolean => !!v && typeof v === "object" && !Array.isArray(v);
// 判定66 配列でも null・文字列等の非オブジェクト要素が混ざると集計全体が例外で消える。
// 黙って落として件数を偽らず、非配列応答（判定65）と同様に明示エラーにする。
const assertObjectElements = (rows: any[], label: string): void => {
  if (rows.some((r) => !isPlainObj(r))) throw new Error(`${label}APIの応答にオブジェクトでない要素が含まれていました。取得結果を確認してください。`);
};

export async function fetchItemsWith(c: BaseClient, maxItems: number, visible?: boolean): Promise<ItemLike[]> {
  // 判定70 NaN・0以下・小数の上限で空一覧を「0件」と偽らない
  if (!Number.isInteger(maxItems) || maxItems < 1) throw new Error("max_itemsは1以上の整数で指定してください。");
  let items: ItemLike[] = []; const rawItems: ItemLike[] = [];
  let pagesUsed = 0, lastBatchFull = false, lastAdded = 0;
  for (let offset = 0, pages = 0; items.length < maxItems && pages < 50; offset += 100, pages++) { const before = items.length; pagesUsed = pages + 1;
    const batch = await c.get<ItemLike[]>("/api/items", { visible: visible === undefined ? undefined : String(visible), limit: 100, offset });
    // 判定65 非配列応答を空一覧と誤認しない（0件集計に化けさせず明示エラーにする）
    if (!Array.isArray(batch)) throw new Error("商品一覧APIの応答が配列ではありませんでした。取得結果を確認してください。");
    assertObjectElements(batch, "商品一覧"); // 判定66
    // #614 ID型違い・先行ゼロ（12 / "12" / "0012"）を同一商品として重複排除する
    // 判定78 item_id 別名の重複も排除し、重複行は捨てず dedupeItemsById で
    // マージする（先行行の欠落項目を後行の実値で補い、種類・カテゴリ・
    // 画像は和集合にする）。ID欠落行は個別扱い（重複排除で消さない）。
    rawItems.push(...batch);
    items = dedupeItemsById(rawItems) as ItemLike[];
    lastBatchFull = batch.length >= 100; lastAdded = items.length - before;
    if (batch.length < 100 || items.length === before) break; // 満杯でなければ最終ページ。新規0件（offset無視等）は無限ループ防止で終了
  }
  // 判定73 重複行が多く50ページ上限に達し、まだ続きがあり得るのに
  // 部分取得を全件として返さない（集計の母数を黙って欠かさない）
  if (pagesUsed >= 50 && items.length < maxItems && lastBatchFull && lastAdded > 0)
    throw new Error("商品一覧の取得がページ上限（50ページ）に達し、全件を取得できたか確認できませんでした。max_itemsを下げるか、公開状態で絞って再実行してください。");
  return items.slice(0, maxItems);
}

export async function fetchOrdersWith(c: BaseClient, from?: string, to?: string, maxPages = 5): Promise<{ orders: OrderSummaryLike[]; truncated: boolean }> {
  // 判定70 NaN・0以下・小数のページ上限で注文0件・打ち切りなしを捏造しない
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error("max_pagesは1以上の整数で指定してください。");
  assertDateRange(from, to);
  // 判定76 不可視混入・前後空白の日付は正規形でAPIへ送る（そのまま送ると期間がずれる・弾かれる）
  from = from === undefined ? undefined : normalizeDateString(from) ?? from;
  to = to === undefined ? undefined : normalizeDateString(to) ?? to;
  const orders: OrderSummaryLike[] = []; const seen = new Set<string>(); let truncated = false;
  const fetchPage = (page: number) => c.post<{ orders: OrderSummaryLike[]; pagination?: { has_next?: boolean } }>(
    "/api/orders/search", { ordered_from_date: from, ordered_to_date: to, limit: 200, page, sort: "ordered_desc" });
  for (let page = 1; page <= maxPages; page++) {
    const data = await fetchPage(page);
    // 判定65 非配列応答を注文0件と誤認しない
    if (!Array.isArray(data?.orders)) throw new Error("注文検索APIの応答 orders が配列ではありませんでした。取得結果を確認してください。");
    assertObjectElements(data.orders, "注文検索"); // 判定66
    const raw = data.orders;
    const fresh = raw.filter(o => { const k = uniqueKeyOf(o.unique_key); if (k === null) return true; if (seen.has(k)) return false; seen.add(k); return true; }); // #543 判定70 不可視文字ゆれの同一注文を二重に数えない
    orders.push(...normalizeOrders(fresh));
    // 判定65 has_next は真偽値のみ信頼する。"false" 等の非真偽値は pagination 無しとして扱い、
    // 満杯でないページで余分な取得を繰り返さない
    const hasNextRaw = data.pagination?.has_next;
    const hasNext = typeof hasNextRaw === "boolean" ? hasNextRaw : undefined;
    if (hasNext === false) break;
    if (hasNext === undefined && raw.length < 200) break; // paginationなしでも満杯なら続きを取得
    if (page === maxPages) {
      if (hasNext === true) { truncated = true; break; }
      // #614 ちょうど上限件数で pagination が無い場合は、次ページを1回だけ確認して
      // 続きが実在する場合のみ truncated とする（ちょうど全件を打ち切りと誤検知しない）。
      // 確認ページの注文は上限超過のため結果には含めない。
      try {
        const probe = await fetchPage(maxPages + 1);
        if (!Array.isArray(probe?.orders)) throw new Error("注文検索APIの応答 orders が配列ではありませんでした。");
        assertObjectElements(probe.orders, "注文検索"); // 判定66 確認ページの不正要素も打ち切り可能性として扱う（catch側）
        const probeRaw = probe.orders;
        const probeFresh = probeRaw.filter(o => { const k = uniqueKeyOf(o.unique_key); return k === null || !seen.has(k); }); // 判定70
        // 判定72 確認ページ自体が has_next:true なら、確認ページが空・全重複でも打ち切りとして開示する
        truncated = probe.pagination?.has_next === true || probeFresh.length > 0 || probeRaw.length >= 200; // 満杯の重複応答は終了確認にならない
      } catch { truncated = true; } // 確認できない場合は打ち切り可能性として開示側に倒す
    }
  }
  return { orders, truncated };
}
