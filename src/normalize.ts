/** 実API注文形状とpractical系正規形状を双方向に寄せる。 */
import { customerHash } from "./pii.js";
import { validNum, firstValidNum, idValue, idKeyOf, firstIdKey, firstIdValue, normalizeMail, validItemCount, statusKeyOf, customerHashKey, INVISIBLE_RE, hasVisibleText, satAdd, satMul , nameKeyOf , isMeaningfulArrayElement } from "./values.js"; // 判定70
import { parseTimestampMs, parseEpochMs } from "./dates.js";
const num = (v: any) => validNum(v) ?? undefined; // #601 true/[]/"abc"を数値化しない
/** #484 空文字・空白のみは欠落として次候補へフォールバックする。0/falseは保持。 */
const pick = (...vs: any[]) => vs.find(v => v !== null && v !== undefined && !(typeof v === "string" && !hasVisibleText(v))); // 判定73 不可視のみの文字列は欠落
/** #482/#603 数値文字列IDは数値へ正規化（"0012"→12）。非数値IDは文字列のまま区別する。 */
const idNum = (...vs: any[]) => firstIdValue(...vs) ?? undefined; // 判定67 無効な先行IDで別名を隠さない
/** #647 日時として有効なのは parseTimestampMs で解釈できる文字列（実在日付・時刻のみ）か
 * 正の数値（epoch ms）だけ。"yes"/"2026-02-30"/"false" 等の日時でない文字列は
 * キャンセル・発送済みの根拠にしない。 */
export const hasTimestamp = (v: any): boolean => parseTimestampMs(v) !== null; // 判定64 epochは妥当範囲のみ
/** 判定64 epochミリ秒日時はISO文字列へ正規化する（文字列日時はそのまま）。 */
export const isoTimestamp = (v: any): any => { const e = parseEpochMs(v); return e !== null ? new Date(e).toISOString() : v; };
const isPlainObj = (v: any): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
/** 判定66 ネストオブジェクトのマージ。空値・不正な金額値で土台側の実値を消さない。
 * 判定67 再帰マージし、amounts.coupon_discount:{} や customer.mail_address:123、
 * payment.method:123、delivery.dispatched_at:"garbage" のようなネストした
 * 空・型不正・日時不正の値でも土台側の有効値を消さない。 */
const mergePlain = (base: Record<string, any>, over: Record<string, any>, depth = 0): Record<string, any> => {
  // 判定77 深いネスト（20000階層等）でスタック超過しないよう深さ上限で安全側（土台保持）に倒す
  if (depth > 200) return base;
  const out: Record<string, any> = { ...base };
  for (const [kk, vv] of Object.entries(over)) {
    if (pick(vv) === undefined) continue;
    if (isPlainObj(vv) && isPlainObj(base[kk])) { out[kk] = mergePlain(base[kk], vv, depth + 1); continue; }
    if (["total", "total_price", "subtotal", "shipping_fee", "amount", "price", "quantity", "count"].includes(kk) // 判定74 total_price も金額ガード
      && validNum(vv) === null && validNum(base[kk]) !== null) continue;
    // 判定78 item_count は点数として有効（0以上の整数）な場合だけ上書きする
    // （"abc"・負数・小数で一覧側の実値を消さない）
    if (kk === "item_count" && validItemCount(vv) === null && validItemCount(base[kk]) !== null) continue;
    if (["mail_address", "email", "method", "name", "title", "item_name", "unique_key", "status", "identifier", "code"].includes(kk)
      && !hasVisibleText(vv) && hasVisibleText(base[kk])) continue; // 判定73 不可視のみで実名を消さない
    if ((kk.endsWith("_at") || ["ordered_at", "created_at", "dispatched_at", "shipped_at", "cancelled_at", "canceled_at"].includes(kk))
      && !hasTimestamp(vv) && hasTimestamp(base[kk])) continue; // 判定74 paid_at/refunded_at等の日時も不正値で消さない
    // 判定75 発送・キャンセルの実証フラグ true を後段の false で消さない
    if (["cancelled", "canceled", "dispatched", "shipped", "fulfilled"].includes(kk)
      && vv === false && base[kk] === true) continue;
    // 判定75 空配列で土台側の実要素（カテゴリ・画像等）を消さない
    // 判定76/78 [null]/[""]/[{}]/[{id:null,name:""}] 等の無効要素だけの
    // 配列でも実要素を消さない（要素の実質はキー別に判定する）
    if (Array.isArray(vv) && Array.isArray(base[kk])
      && base[kk].some((e: any) => isMeaningfulArrayElement(kk, e))
      && !vv.some((e: any) => isMeaningfulArrayElement(kk, e))) continue;
    out[kk] = vv;
  }
  return out;
};
/** 判定64 明細として有効な要素か。null・空オブジェクト・意味のあるフィールドが無い要素は有効明細に数えない。 */
export const isValidOrderLine = (r: any): boolean => isPlainObj(r) && (
  firstIdKey(r.item_id,r.id) !== null
  || [r.name, r.title, r.item_name].some((x: any) => hasVisibleText(x)) // 判定73 不可視のみの名前は有効明細の根拠にしない
  || [r.quantity, r.amount, r.count, r.price, r.total].some((x: any) => validNum(x) !== null));
export const validOrderLines = (v: any): any[] => Array.isArray(v) ? v.filter(isValidOrderLine) : [];
/** 判定65 明細形状の選択統一。items:[null] のような無効要素だけの形状で
 * 後続の正常な lines/order_items/details を隠さない。有効明細のある最初の形状を
 * 要素そのまま（無効要素は数量不明として数えるため）返し、どの形状にも有効明細が
 * 無ければ最初の非空形状を返す（数量不明の開示を消さない）。 */
export function pickOrderLines(o: any): any[] {
  let firstNonEmpty: any[] | null = null;
  for (const v of [o?.items, o?.lines, o?.order_items, o?.details]) {
    if (!Array.isArray(v) || !v.length) continue;
    if (validOrderLines(v).length) return v;
    firstNonEmpty ??= v;
  }
  return firstNonEmpty ?? [];
}
/** #540 キャンセル判定の統一: canceled綴り・cancelled/canceled:true・detail.status・cancelled_at を全てキャンセルとして扱う。 */
export function isCancelled(x: any): boolean {
  if (!x || typeof x !== "object") return false;
  const sts = [x.status, x.detail?.status, x.cancellation_status, x.cancel_status,
    x.detail?.cancellation_status, x.detail?.cancel_status].map(v => statusKeyOf(v)); // #763 空白・大小ゆれを寄せる // 判定76 キャンセル状態の別名フィールドも証拠にする
  return sts.some(st => st === "cancelled" || st === "canceled") || x.cancelled === true || x.canceled === true
    || x.detail?.cancelled === true || x.detail?.canceled === true // 判定74 detail真偽フラグも証拠
    || x.delivery?.cancelled === true || x.delivery?.canceled === true // 判定76
    || hasTimestamp(x.cancelled_at) || hasTimestamp(x.canceled_at)
    || hasTimestamp(x.detail?.cancelled_at) || hasTimestamp(x.detail?.canceled_at); // 判定73 detail.statusと同様にdetail配下の日時も証拠にする
}
/** #764 未発送集合で限定する統一判定。未知・完了ステータスは未発送に入れず unknown として分離する。 */
export const UNDISPATCHED_STATUSES = new Set(["ordered", "unpaid", "unshippable", "shipping"]);
/** 判定72 注文状態の優先順位はここ一箇所で定義する。未発送判定・by_status・一覧表示は
 * 全てこの正規キーから導出し、直下 status と detail.status の競合で矛盾させない。
 * 優先順位: (1) キャンセルの実証（どちらかの cancelled/canceled・cancelled:true・cancelled_at）
 * (2) 発送の実証（dispatched:true・発送日時・どちらかの dispatched）
 * (3) 直下 status (4) detail.status (5) unknown。
 * 例: status:completed + detail.status:ordered は completed（未発送に数えない）。
 * 競合自体は orderStatusConflict で開示する。 */
export function orderStatusKey(o: any): string {
  if (!o || typeof o !== "object") return "unknown";
  if (isCancelled(o)) return "cancelled";
  // 判定64 発送の実証（dispatched:true・発送日時・detail.status）がある注文は
  // 直下statusがorderedのままでも by_status で dispatched に数える（未発送判定と統一）。
  // 判定75 shipped/delivered/fulfilled 状態・dispatch_status等の別名・shipped:true も発送の実証にする
  const dispatchStatuses = new Set(["dispatched", "shipped", "delivered", "fulfilled"]);
  if (o.dispatched === true || o.shipped === true || o.fulfilled === true
    || o.detail?.dispatched === true || o.detail?.shipped === true || o.detail?.fulfilled === true
    || o.delivery?.dispatched === true || o.delivery?.shipped === true || o.delivery?.fulfilled === true // 判定76 delivery配下の fulfilled も発送の実証
    || [o.status, o.detail?.status, o.dispatch_status, o.fulfillment_status, o.delivery_status,
        o.detail?.dispatch_status, o.detail?.fulfillment_status, o.detail?.delivery_status]
        .some((v: any) => dispatchStatuses.has(statusKeyOf(v) ?? ""))
    || hasTimestamp(o.dispatched_at) || hasTimestamp(o.shipped_at)
    || hasTimestamp(o.delivery?.dispatched_at) || hasTimestamp(o.delivery?.shipped_at)
    || hasTimestamp(o.detail?.dispatched_at) || hasTimestamp(o.detail?.shipped_at)) return "dispatched"; // 判定73/74
  return statusKeyOf(o.status) ?? statusKeyOf(o.detail?.status) ?? "unknown";
}
/** 判定72 直下 status と detail.status が両方あり食い違うか（canceled/cancelled 綴りは同一視）。 */
export function orderStatusConflict(o: any): boolean {
  if (!o || typeof o !== "object") return false;
  const canon = (v: any) => { const s = statusKeyOf(v); return s === "canceled" ? "cancelled" : s; };
  const top = canon(o.status), detail = canon(o.detail?.status);
  return top !== null && detail !== null && top !== detail;
}
export function undispatchedOrderState(o: any): "pending" | "dispatched" | "cancelled" | "unknown" {
  if (!o || typeof o !== "object") return "unknown";
  const key = orderStatusKey(o); // 判定72 正規キーから導出する（by_status・一覧と一致）
  if (key === "cancelled") return "cancelled";
  if (key === "dispatched") return "dispatched";
  return UNDISPATCHED_STATUSES.has(key) ? "pending" : "unknown";
}
/** #962 顧客識別キーの横展開。prehash（customer_id_hash/customer_hash）とメールのみの注文を
 * analyzeCustomers と同じく union-find で結び、同一顧客が分裂しないキーを注文順に返す。
 * 識別不能は null。生メールは返さない（ハッシュのみ）。 */
export function customerIdentityKeys(orders: any[]): Array<string | null> {
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const ensure = (k: string) => { if (!parent.has(k)) parent.set(k, k); };
  const entries = orders.map((o: any) => {
    if (!o || typeof o !== "object") return null;
    // 判定63 キャンセル注文自体は集計対象にしないが、prehashとメールの対応付け（橋渡し）には使う。
    // これが無いと、対応付け情報がキャンセル注文にしか無い同一顧客が2人に分裂する。
    const cancelled = isCancelled(o);
    const mail = normalizeMail(o.customer?.mail_address) ?? normalizeMail(o.customer?.email)
      ?? normalizeMail(o.mail_address) ?? normalizeMail(o.email);
    const preHash = customerHashKey(o);
    const keys: string[] = [];
    if (preHash) keys.push(preHash);
    if (mail) { const mh = customerHash(mail); if (mh && !keys.includes(mh)) keys.push(mh); } // 判定74 空ハッシュを顧客キーにしない
    if (!keys.length) return null;
    for (const k of keys) ensure(k);
    for (let i = 1; i < keys.length; i++) { const ra = find(keys[0]), rb = find(keys[i]); if (ra !== rb) parent.set(rb, ra); }
    return { keys, preHash, cancelled };
  });
  const representative = new Map<string, string>(); const repIsPreHash = new Set<string>();
  for (const e of entries) {
    if (!e) continue;
    const root = find(e.keys[0]);
    if (!representative.has(root)) { representative.set(root, e.preHash ?? e.keys[0]); if (e.preHash) repIsPreHash.add(root); }
    else if (e.preHash && !repIsPreHash.has(root)) { representative.set(root, e.preHash); repIsPreHash.add(root); }
  }
  return entries.map(e => e && !e.cancelled ? representative.get(find(e.keys[0]))! : null);
}
export function normalizeOrder(o: any): any {
  if (!o || typeof o !== "object") return o;
  if (isPlainObj(o.order)) { // wrapper
    // 判定64 外側に実質フィールド（status/amounts等）がある場合は単純展開で消さず、
    // 内側を土台に外側を優先マージする（外側cancelled/amountsを失わない）。空値は内側を上書きしない。
    const { order: inner, ...outer } = o;
    const outerSubstantive = Object.entries(outer).filter(([, v]) => pick(v) !== undefined);
    if (!outerSubstantive.length) o = inner;
    else {
      o = { ...inner };
      for (const [k, v] of outerSubstantive) {
        // 判定66 外側の無効要素だけの明細（[null]等）で内側の有効明細を消さない
        if (["items", "lines", "order_items", "details"].includes(k)
          && !validOrderLines(v).length && validOrderLines(inner[k]).length) continue;
        // 判定75 外側の不正な金額・日時・falseフラグ・空配列で内側の実値を消さない
        if (["total", "total_price", "subtotal", "shipping_fee", "item_count"].includes(k)
          && validNum(v) === null && validNum(inner[k]) !== null) continue;
        if (k.endsWith("_at") && !hasTimestamp(v) && hasTimestamp(inner[k])) continue;
        if (["cancelled", "canceled", "dispatched", "shipped", "fulfilled"].includes(k)
          && v === false && inner[k] === true) continue;
        if (Array.isArray(v) && v.length === 0 && Array.isArray(inner[k]) && inner[k].length > 0) continue;
        // 判定66 ネストした空値（customer:{mail_address:""}等）で内側の実値を消さない
        o[k] = isPlainObj(v) && isPlainObj(inner[k]) ? mergePlain(inner[k], v) : v;
      }
    }
  }
  const rawLines = Array.isArray(o.lines) ? o.lines : null;
  const rawItems = Array.isArray(o.items) ? o.items : null;
  // 判定61: order_items のみの明細形状も正規明細へ寄せる（items/lines が空なら第三候補）。
  // これが無いと item_count 不明・売れ筋/カテゴリ売上0・代表率0に化ける。
  const rawOrderItems = Array.isArray(o.order_items) ? o.order_items : null;
  // #959 details のみの明細形状（practical2 orderLines が既に明細として扱う）も正規明細へ寄せる。
  // これが無いと item_count 不明・売れ筋0・代表率0に化け、ツール間で数量が食い違う。
  const rawDetails = Array.isArray(o.details) ? o.details : null;
  // #601 数量・価格・合計の欠落/不正は null（1や0を捏造しない。true→1、[]→0 にしない）
  // 判定58: 先行候補が小数でも後続の整数候補へ倒す（quantityOf/lineQuantity と同基準）。
  // 整数候補が無い場合のみ小数値を残し、数量不明として開示側に回す。
  const qtyFirst = (...vs: any[]): number | null => {
    for (const v of vs) { const n = validNum(v); if (n !== null && Number.isInteger(n)) return n; }
    return firstValidNum(...vs);
  };
  const varNameOf = (x: any) => pick(hasVisibleText(x.variation_name) ? x.variation_name : undefined,
    hasVisibleText(x.variation) ? x.variation : undefined,
    (x.variation && typeof x.variation === "object" && hasVisibleText(x.variation.name)) ? x.variation.name : undefined,
    (x.variation && typeof x.variation === "object" && hasVisibleText(x.variation.title)) ? x.variation.title : undefined) ?? null; // 判定73 / 判定77 title別名
  const varIdOf = (x: any) => idNum(x.variation_id, (x.variation && typeof x.variation === "object") ? x.variation.id : undefined, (x.variation && typeof x.variation === "object") ? x.variation.variation_id : undefined) ?? null;
  // 判定63 非文字列の name/title（オブジェクト等）を素通しせず、文字列の候補へ倒す
  const strName = (...vs: any[]): string | null => { for (const v of vs) if (hasVisibleText(v)) return v; return null; }; // 判定73 不可視のみは次候補へ
  const normLine = (raw: any) => { const l = raw && typeof raw === "object" ? raw : {};
    const price = num(pick(l.price)), amount = num(qtyFirst(l.amount, l.quantity, l.count) ?? undefined);
    const total = num(pick(l.total)) ?? (price !== undefined && amount !== undefined ? satMul(price, amount) : null);
    return { ...l, status: isCancelled(l) ? "cancelled" : l.status, item_id: idNum(l.item_id, l.id),
      name: strName(l.name, l.title, l.item_name), title: strName(l.title, l.name, l.item_name),
      variation_name: varNameOf(l), variation_id: varIdOf(l),
      price: price ?? null, amount: amount ?? null, quantity: amount ?? null, count: amount ?? null, total }; // #846 数量別名を一致させる
  };
  const normItem = (raw: any) => { const i = raw && typeof raw === "object" ? raw : {};
    const q = qtyFirst(i.quantity, i.amount, i.count); // 判定58 quantity:1.5, amount:2 → 2
    const price = num(pick(i.price)) ?? null;
    return { ...i, status: isCancelled(i) ? "cancelled" : i.status, item_id: idNum(i.item_id, i.id), id: idNum(i.id, i.item_id),
      name: strName(i.name, i.title, i.item_name), title: strName(i.title, i.name, i.item_name),
      variation_name: varNameOf(i), variation_id: varIdOf(i),
      price, total: num(pick(i.total)) ?? (price !== null && q !== null ? satMul(price, q) : null),
      quantity: q, count: q, amount: q }; // #846
  };
  // 判定64 [null]/[{}] のような有効明細の無い配列は明細ありとして扱わない。
  // 有効明細がある側を保持し、無効要素は生成対象から除く（不整合自体は下で開示）。
  const validItems = validOrderLines(rawItems), validLines = validOrderLines(rawLines);
  const validOrderItems = validOrderLines(rawOrderItems), validDetails = validOrderLines(rawDetails);
  const hasItems = validItems.length > 0, hasLines = validLines.length > 0;
  const hasOrderItems = validOrderItems.length > 0, hasDetails = validDetails.length > 0; // #473 空配列は欠落として相互補完
  const itemsJunk = !!rawItems?.length && validItems.length < rawItems.length;
  const linesJunk = !!rawLines?.length && validLines.length < rawLines.length;
  const itemFromLine = (raw: any) => { const l = raw && typeof raw === "object" ? raw : {}; const q = qtyFirst(l.amount, l.quantity, l.count); return ({ item_id: idNum(l.item_id, l.id), id: idNum(l.item_id, l.id),
        name: strName(l.title, l.name, l.item_name), title: strName(l.title, l.name, l.item_name), price: num(pick(l.price)) ?? null,
        total: num(pick(l.total)) ?? (num(pick(l.price)) !== undefined && q !== null ? satMul(num(pick(l.price))!, q) : null), // 判定64 lines生成でも price×quantity を補完
        quantity: q, count: q, amount: q, // #846 判定58 amount:1.5, quantity:2 → 2
        variation_name: varNameOf(l),
        variation_id: varIdOf(l), // #769
        status: isCancelled(l) ? "cancelled" : l.status }); };
  // 有効明細のある側を採用する。採用側の無効要素は数量不明明細として残し開示する（判定61）
  let items = hasItems ? rawItems!.map(normItem)
    : hasLines ? rawLines!.map(itemFromLine)
    : hasOrderItems ? rawOrderItems!.map(normItem) // 判定61 order_items→items/lines を生成する
    : hasDetails ? rawDetails!.map(normItem) // #959 details→items/lines を生成する
    : (rawItems ? rawItems.map(normItem) : undefined);
  const lines = hasLines ? rawLines!.map(normLine)
    : (items?.length ? items.map((i: any) => ({ item_id: i.item_id, title: pick(i.title, i.name),
        price: num(pick(i.price)) ?? null, amount: num(pick(i.quantity)) ?? null, quantity: num(pick(i.quantity)) ?? null, count: num(pick(i.quantity)) ?? null,
        total: num(pick(i.total)) ?? (num(pick(i.price)) !== undefined && num(pick(i.quantity)) !== undefined
          ? satMul(num(pick(i.price))!, num(pick(i.quantity))!) : null),
        status: isCancelled(i) ? "cancelled" : i.status, variation: i.variation_name, variation_id: i.variation_id ?? null })) // #769
    : (rawLines ? rawLines.map(normLine) : undefined));
  // #846 items と lines が併存して数量・価格・合計・キャンセル・種類が食い違う場合は
  // 実API形状の lines を優先し、items を lines から再生成してツール間の数量を一致させる。
  // 不整合があったこと自体は items_lines_mismatch で開示する（黙って片方を捨てない）。
  let itemsLinesMismatch = false;
  let itemsLinesMismatchSource = "lines";
  if (hasItems !== hasLines && ((hasItems && linesJunk) || (hasLines && itemsJunk))) {
    // 判定64 片側だけ有効明細・他側は [null]/[{}] 等の無効要素のみ: 有効側を保持し不整合を開示する
    itemsLinesMismatch = true;
    itemsLinesMismatchSource = hasItems ? "items" : "lines";
  }
  if (hasItems && hasLines) {
    const sig = (rows: any[], qtyKey: string) => rows.map((r: any) => {
      const q = validNum(r[qtyKey]); const price = validNum(r.price);
      const total = validNum(r.total) ?? (price !== null && q !== null ? satMul(price, q) : null);
      const vid = firstIdValue(r.variation_id, (r.variation && typeof r.variation === "object") ? r.variation.id : undefined, (r.variation && typeof r.variation === "object") ? r.variation.variation_id : undefined); // 判定67
      // 判定77 全角・不可視ゆれだけの種類名・明細名は不整合にしない（nameKeyOfで比較）
      const vname = nameKeyOf(typeof r.variation_name === "string" ? r.variation_name : (typeof r.variation === "string" ? r.variation : ""));
      // 判定65 商品名の食い違いも不整合として開示する（片方欠落は補完対象として食い違いにしない）
      const iname = nameKeyOf([r.name, r.title, r.item_name].find((x: any) => hasVisibleText(x)) ?? ""); // 判定73
      return JSON.stringify([idKeyOf(r.item_id), q, price, total, isCancelled(r), idKeyOf(vid), vname, iname]); // 種類名の食い違いも不整合として開示
    }).sort();
    const a = sig(items ?? [], "quantity"), b = sig(lines ?? [], "amount");
    // 判定65 商品名は片方欠落なら補完で一致しうるため、両方あって違う場合だけ不一致にする
    const sigEq = (x: string, y: string) => {
      if (x === y) return true;
      const xa = JSON.parse(x), ya = JSON.parse(y);
      if (!xa[7] || !ya[7]) { xa[7] = ya[7] = ""; return JSON.stringify(xa) === JSON.stringify(ya); }
      return false;
    };
    itemsLinesMismatch = a.length !== b.length || a.some((v: string, i: number) => !sigEq(v, b[i])) || itemsJunk || linesJunk;
    if (itemsLinesMismatch) {
      const pool = [...(items ?? [])];
      const gens: any[] = validLines.map((l: any) => itemFromLine(l));
      // 判定65/138 同一商品IDで種類が複数ある場合は、種類ID・種類名が合う
      // 明細への割当を全明細分先に済ませてから、残りを商品IDだけで補完する。
      // 1明細ずつ即時割当すると、先行する別種類の明細が後続の種類一致明細の
      // 補完元（種類ID等）を奪い、誤った種類IDが付く。
      const matched: any[] = new Array(gens.length);
      const sameItem = (i: any, gen: any) => idKeyOf(i.item_id) !== null && idKeyOf(i.item_id) === idKeyOf(gen.item_id);
      const exactVariation = (i: any, gen: any) => sameItem(i, gen)
        && ((gen.variation_id !== null && idKeyOf(i.variation_id) === idKeyOf(gen.variation_id))
          || (gen.variation_name && i.variation_name && nameKeyOf(i.variation_name) === nameKeyOf(gen.variation_name))); /* 判定77 */
      for (const pred of [exactVariation, sameItem]) {
        gens.forEach((gen: any, gi: number) => {
          if (matched[gi]) return;
          const idx = pool.findIndex((i: any) => pred(i, gen));
          if (idx >= 0) matched[gi] = pool.splice(idx, 1)[0];
        });
      }
      items = gens.map((gen: any, gi: number) => {
        const match = matched[gi];
        // lines に無い表示情報だけ items 側から補う（数量・価格・合計・状態は lines 優先のまま）
        if (match) {
          if (!gen.name && match.name) { gen.name = match.name; gen.title = match.title ?? match.name; }
          // 判定138 種類名・種類IDが食い違う相手からは種類情報を補わない
          // （別種類の種類IDを付けない。商品名の補完は同一商品IDなので可）
          const variationConflict =
            (gen.variation_name && match.variation_name && nameKeyOf(gen.variation_name) !== nameKeyOf(match.variation_name))
            || (gen.variation_id !== null && match.variation_id != null && idKeyOf(gen.variation_id) !== idKeyOf(match.variation_id));
          if (!variationConflict) {
            if (!gen.variation_name && match.variation_name) gen.variation_name = match.variation_name;
            if (gen.variation_id === null && match.variation_id !== undefined) gen.variation_id = match.variation_id;
          }
        }
        return gen;
      });
    }
  }
  // 判定71 items/lines 以外の明細形状（order_items/details）も、採用形状と
  // 食い違う場合は黙って捨てず不整合として開示する。
  {
    const shapes: Array<[string, any[] | null, any[]]> = [
      ["items", rawItems, validItems], ["lines", rawLines, validLines],
      ["order_items", rawOrderItems, validOrderItems], ["details", rawDetails, validDetails],
    ];
    const adopted = hasLines ? shapes[1] : hasItems ? shapes[0] : hasOrderItems ? shapes[2] : hasDetails ? shapes[3] : null;
    if (adopted) {
      const sigOf = (rows: any[]) => rows.map((r: any) => {
        const n = normItem(r);
        return JSON.stringify([idKeyOf(n.item_id), n.quantity, n.price, n.total, isCancelled(n),
          idKeyOf(n.variation_id), nameKeyOf(n.variation_name ?? ""), nameKeyOf(n.name ?? "")]); /* 判定77 全角・不可視ゆれは不整合にしない */
      }).sort();
      const sigEq2 = (x: string, y: string) => {
        if (x === y) return true;
        const xa = JSON.parse(x), ya = JSON.parse(y);
        if (!xa[7] || !ya[7]) { xa[7] = ya[7] = ""; return JSON.stringify(xa) === JSON.stringify(ya); }
        return false;
      };
      const adoptedSig = sigOf(adopted[2]);
      for (const [shapeName, raw, valid] of shapes) {
        if (shapeName === adopted[0] || !raw?.length) continue;
        if (shapeName === "items" || shapeName === "lines") continue; // items/lines間は上で判定済み
        const junk = valid.length < raw.length;
        const otherSig = sigOf(valid);
        if (junk || adoptedSig.length !== otherSig.length || adoptedSig.some((v, i) => !sigEq2(v, otherSig[i]))) {
          if (!itemsLinesMismatch) { itemsLinesMismatch = true; itemsLinesMismatchSource = adopted[0]; }
        }
      }
    }
  }
  // #618 mail_address が非文字列でも例外にせず、email へフォールバックする
  const mail = normalizeMail(o.customer?.mail_address) ?? normalizeMail(o.customer?.email) ?? normalizeMail(o.mail_address) ?? normalizeMail(o.email);
  const preHash = customerHashKey(o) ?? undefined; // #765 customer_hash 別名も受ける
  const hash = preHash ?? (mail ? customerHash(mail) || undefined : undefined); // 判定74
  const active = (items ?? []).filter((i: any) => !isCancelled(i));
  // #655 数量は正の整数のみ既知。欠落・負数・小数は不明として開示し、total_items を減らさない
  const qtyKnown = (i: any) => { const q = validNum(i.quantity); return q !== null && Number.isInteger(q) && q > 0; };
  const knownQty = active.filter(qtyKnown);
  const unknownQtyLines = active.filter((i: any) => { const q = validNum(i.quantity); return !(q !== null && Number.isInteger(q) && q >= 0); }).length;
  // amounts側を正とする（orderTotal/orderSubtotal/送料分析と同基準。直下の古い値でamountsを上書きしない）
  const total = num(firstValidNum(o.amounts?.total, o.total, o.total_price) ?? undefined);
  const subtotal = num(firstValidNum(o.amounts?.subtotal, o.subtotal) ?? undefined);
  const shipping = num(firstValidNum(o.amounts?.shipping_fee, o.shipping_fee) ?? undefined);
  const coupon = num(firstValidNum(o.amounts?.coupon_discount?.amount, o.coupon_discount?.amount) ?? undefined);
  const coin = num(firstValidNum(o.amounts?.coin_discount?.amount, o.coin_discount?.amount) ?? undefined); // #483
  // 判定64 amounts/割引は通常objectのみ受ける（"abc"を文字インデックス化しない）。
  // 不正な割引amountは清理し、割引オブジェクト自体は金額不明の開示として残す。
  const cleanDiscount = (v: any, amount: number | undefined): any => {
    if (amount !== undefined) return { ...(isPlainObj(v) ? v : {}), amount };
    if (!isPlainObj(v)) return undefined;
    const { amount: _bad, ...rest } = v; return rest;
  };
  const amounts: any = { ...(isPlainObj(o.amounts) ? o.amounts : {}), ...(total !== undefined ? { total } : {}), ...(subtotal !== undefined ? { subtotal } : {}), ...(shipping !== undefined ? { shipping_fee: shipping } : {}) };
  const couponObj = cleanDiscount(o.amounts?.coupon_discount, coupon) ?? cleanDiscount(o.coupon_discount, coupon);
  const coinObj = cleanDiscount(o.amounts?.coin_discount, coin) ?? cleanDiscount(o.coin_discount, coin);
  if (couponObj !== undefined) amounts.coupon_discount = couponObj; else delete amounts.coupon_discount;
  if (coinObj !== undefined) amounts.coin_discount = coinObj; else delete amounts.coin_discount;
  // amounts側に不正値（true/[]等）が残っていたら欠落として落とす
  for (const k of ["total", "subtotal", "shipping_fee"] as const) if (validNum((amounts as any)[k]) === null) delete (amounts as any)[k];
  // #647 日時でない dispatched_at は根拠にせず、delivery 側の有効な日時へ倒す
  const dispatchedAt = [o.dispatched_at, o.shipped_at, o.delivery?.dispatched_at, o.delivery?.shipped_at, o.detail?.dispatched_at, o.detail?.shipped_at].find(hasTimestamp); // #963 shipped_at別名 / 判定73 detail配下も
  const rawItemCount = pick(o.item_count);
  const validCount = validItemCount(rawItemCount);
  const result: any = { ...o,
    // 判定72 status は正規キー（orderStatusKey の優先順位）へ寄せ、by_status・未発送判定・
    // 一覧表示と一致させる。直下と detail の競合は status_conflict で開示する。
    status: orderStatusKey(o),
    status_conflict: orderStatusConflict(o) || o.status_conflict === true, // 再正規化で開示を消さない
    cancelled: isCancelled(o),
    // #770 不正な ordered_at は有効な created_at へ倒す（計画系 dateOf と統一）。両方不正なら元の値を残して開示側に回す
    ordered_at: isoTimestamp(hasTimestamp(o.ordered_at) ? o.ordered_at : hasTimestamp(o.created_at) ? o.created_at : pick(o.ordered_at, o.created_at)), // 判定64 epoch→ISO
    ...(o.created_at !== undefined ? { created_at: isoTimestamp(o.created_at) } : {}),
    ...(o.shipped_at !== undefined ? { shipped_at: isoTimestamp(o.shipped_at) } : {}),
    ...(o.cancelled_at !== undefined ? { cancelled_at: isoTimestamp(o.cancelled_at) } : {}),
    ...(o.canceled_at !== undefined ? { canceled_at: isoTimestamp(o.canceled_at) } : {}),
    total: total ?? null, subtotal: subtotal ?? null, shipping_fee: shipping ?? null, amounts,
    // #484/#601 明細が空（未取得）なら元のitem_countを保持。明細がある場合は既知数量の合計
    // （数量不明明細は1に捏造せず item_count_unknown_lines で開示。全明細不明なら null）
    item_count: items?.length
      ? (knownQty.length || !unknownQtyLines ? knownQty.reduce((s: number, i: any) => satAdd(s, validNum(i.quantity)!), 0) : null) // 判定74
      : validCount, // #655 明細なしでも負数・小数の item_count は不明（null）
    item_count_unknown_lines: unknownQtyLines,
    items_lines_mismatch: itemsLinesMismatch, // #846
    ...(itemsLinesMismatch ? { items_lines_mismatch_source: itemsLinesMismatchSource, items_lines_mismatch_counts: { items: validItems.length, lines: validLines.length }, items_lines_mismatch_note: `明細形状同士が食い違っていたため、${itemsLinesMismatchSource} の有効明細を優先しました（ツール間の数量一致のため）。` } : {}),
    item_count_invalid: !items?.length && rawItemCount !== undefined && validCount === null,
    ...(items ? { items } : {}), ...(lines ? { lines } : {}),
    dispatched: orderStatusKey(o) === "dispatched", // #763 #963 判定74/75 shipped別名も含め正規キーと一致させる
    dispatched_at: hasTimestamp(dispatchedAt) ? isoTimestamp(dispatchedAt) : null,
    ...(hash ? { customer_id_hash: hash } : {}) };
  // 判定64 直下の不正割引（文字列等・不正amount）も清理する
  const topCoupon = cleanDiscount(o.coupon_discount, coupon);
  if (topCoupon !== undefined) result.coupon_discount = topCoupon; else delete result.coupon_discount;
  const topCoin = cleanDiscount(o.coin_discount, coin);
  if (topCoin !== undefined) result.coin_discount = topCoin; else delete result.coin_discount;
  // 判定64 無効明細だけの order_items/details で有効な items/lines を隠さない
  if ((hasItems || hasLines) && rawOrderItems?.length && !hasOrderItems) delete result.order_items;
  if ((hasItems || hasLines) && rawDetails?.length && !hasDetails) delete result.details;
  return result;
}
export const normalizeOrders = (os: any[]) => os.map(normalizeOrder);
/** 判定68 details辞書のキー前後空白ゆれを両方向吸収して詳細を引く
 * （注文側 "k"・辞書側 " k " でも明細を落とさない。representedScaleと統一）。 */
/** 判定70 unique_key の照合キー。前後空白・不可視書式文字ゆれで詳細照合・重複排除を外さない。 */
export const uniqueKeyOf = (v: unknown): string | null =>
  typeof v === "string" && v.replace(INVISIBLE_RE, "").trim() ? v.replace(INVISIBLE_RE, "").trim() : null;
export function lookupOrderDetail(details: Record<string, any> | undefined, uniqueKey: unknown): any {
  const t = uniqueKeyOf(uniqueKey);
  if (!details || t === null) return undefined;
  // 判定71 unique_key が "toString"/"__proto__" 等でも継承プロパティを詳細と誤認しない
  const own = (k: string) => Object.prototype.hasOwnProperty.call(details, k) ? details[k] : undefined;
  return own(uniqueKey as string) ?? own(t)
    ?? Object.entries(details).find(([kk]) => uniqueKeyOf(kk) === t)?.[1];
}

/** 注文に有効な明細（null・空オブジェクト等を除く）があるか。判定64 */
export const orderHasLines = (o: any): boolean =>
  [o?.lines, o?.items, o?.order_items, o?.details].some((v: any) => validOrderLines(v).length > 0); // 判定61 order_items / #959 details も明細として数える
/** unique_key が有効な文字列か（欠落・空白・非文字列は衝突源になるため無効）。 */
export const hasUniqueKey = (o: any): boolean => uniqueKeyOf(o?.unique_key) !== null; // 判定70 不可視文字だけのキーを有効にしない
/**
 * #602 詳細取得結果で一覧注文を置き換える際、詳細の明細が空なら一覧側の明細を残す。
 * 詳細側の他フィールドは詳細を優先し、明細だけは非空の方を採用する。
 */
export function mergeOrderDetail(listOrder: any, detail: any): any {
  if (!detail || typeof detail !== "object") return listOrder;
  // 判定64 詳細の items:[null]/[{}] 等は有効明細とみなさず、一覧側の有効明細へフォールバックする。
  // 詳細に有効明細がある場合も、無効要素・無効だけの別形状キーは除いて一覧明細を隠さない。
  // 判定65 詳細に無い・空のフィールド（status/total/ordered_at等）で一覧側の値を消さない。
  // 詳細に実質値があるフィールドだけを一覧へ上書きする（wrapper外側マージと同基準）。
  const merged: any = { ...(listOrder && typeof listOrder === "object" ? listOrder : {}) };
  for (const [k, v] of Object.entries(detail)) {
    if (pick(v) === undefined) continue;
    // 判定66 詳細の空・部分オブジェクト（customer:{}/amounts:{total:…}等）で
    // 一覧側のネスト情報（メール・小計・送料・決済手段）を消さない
    if (isPlainObj(v) && isPlainObj(merged[k])) {
      merged[k] = mergePlain(merged[k], v);
      continue;
    }
    // 判定66 詳細の不正値で一覧側の有効値を消さない（日時・金額・状態・キー）
    if (k.endsWith("_at") && !hasTimestamp(v) && hasTimestamp(merged[k])) continue; // 判定67/74 発送・キャンセル・支払日時も同様
    if (["total", "subtotal", "shipping_fee", "total_price"].includes(k)
      && validNum(v) === null && validNum(merged[k]) !== null) continue;
    // 判定78 item_count:"abc" 等の無効値で一覧側の実値を上書きしない
    if (k === "item_count" && validItemCount(v) === null && validItemCount(merged[k]) !== null) continue;
    if (k === "item_count_unknown_lines" && validItemCount(v) === null && validItemCount(merged[k]) !== null) continue;
    if (k === "status" && statusKeyOf(v) === null && statusKeyOf(merged[k]) !== null) continue;
    if (k === "unique_key" && !hasUniqueKey({ unique_key: v }) && hasUniqueKey(merged)) continue;
    // 判定75 詳細側の false・空配列で一覧側の実証・実要素を消さない
    if (["cancelled", "canceled", "dispatched", "shipped", "fulfilled"].includes(k)
      && v === false && merged[k] === true) continue;
    // 判定76/78 [null]/[""]/[{}]/[{id:null,name:""}]/[{url:""}] 等の
    // 無効要素だけの配列（カテゴリ・画像・種類等）でも一覧側の実要素を消さない
    if (Array.isArray(v) && Array.isArray(merged[k])
      && merged[k].some((e: any) => isMeaningfulArrayElement(k, e))
      && !v.some((e: any) => isMeaningfulArrayElement(k, e))
      && !["items", "lines", "order_items", "details"].includes(k)) continue;
    merged[k] = v;
  }
  const detailHasValid = orderHasLines(detail);
  for (const k of ["items", "lines", "order_items", "details"] as const) {
    const detailValid = validOrderLines(detail[k]);
    const listValid = validOrderLines(listOrder?.[k]);
    if (detailValid.length) merged[k] = detailValid; // null等の無効要素を除外
    else if (!detailHasValid && listValid.length) merged[k] = listValid; // 詳細に有効明細が無い場合のみ一覧へ倒す
    else delete merged[k]; // 判定65 詳細に有効明細がある場合は一覧側の別形状明細を残さない（空・無効だけの配列で他形状の有効明細を隠さない）
  }
  return merged;
}
/**
 * #602 明細が実際に代表できている注文件数と拡大率。
 * 取得できた詳細が空明細で、一覧にも明細が無い注文は代表に数えない。
 * unique_key 欠落注文は詳細と対応付けできないため、一覧明細がある場合のみ代表に数える。
 */
export function representedScale(eligible: any[], fetchedDetails: Map<string, any> | Record<string, any>): { represented: number; estimate_scale: number } {
  // 判定67 unique_key の前後空白ゆれで詳細照合を外さない（picking等と統一）
  const get = (k: string) => {
    const t = uniqueKeyOf(k) ?? k.trim(); // 判定70
    if (fetchedDetails instanceof Map) return fetchedDetails.get(k) ?? fetchedDetails.get(t)
      ?? [...fetchedDetails.entries()].find(([kk]) => uniqueKeyOf(kk) === t)?.[1];
    // 判定71 "toString"/"__proto__" 等の継承プロパティを詳細と誤認しない
    const own = (kk: string) => Object.prototype.hasOwnProperty.call(fetchedDetails, kk) ? fetchedDetails[kk] : undefined;
    return own(k) ?? own(t)
      ?? Object.entries(fetchedDetails).find(([kk]) => uniqueKeyOf(kk) === t)?.[1];
  };
  const represented = eligible.filter((o: any) =>
    orderHasLines(o) || (hasUniqueKey(o) && orderHasLines(get(o.unique_key)))).length;
  // 判定71 標本なのに丸めで拡大率1.00（全件扱い）にしない。小数第4位まで保持し、
  // それでも1に丸まる場合は標本であることが分かる最小値にする。
  let scale = represented ? Math.round(eligible.length / represented * 10000) / 10000 : 1;
  if (represented && represented < eligible.length && scale <= 1) scale = 1.0001;
  return { represented, estimate_scale: scale };
}
