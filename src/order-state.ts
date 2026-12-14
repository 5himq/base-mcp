/** #422/#571 注文危険操作の実行直前再照合キー。status・明細だけでなく
 * customer・配送先・日時・amounts・明細price・メモ・追跡番号・割引・
 * 明細options/total等も含め、確認中の変化を検知する。
 * 値はハッシュ化して返し、個人情報を含む平文キーを保持・出力しない。 */
import { createHash } from "node:crypto";
import { parseTimestampMs } from "./dates.js"; // 判定76 有効な日時候補を優先する
/** 判定75 空白・不可視のみの先行候補で後続の実値を隠さない（0/falseは実値として保持）。 */
const pick = (...vs: any[]): any => {
  for (const v of vs) {
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && !v.replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu, "").trim()) continue;
    return v;
  }
  return null;
};
/** 判定76 日時候補は解釈できる最初の値を採る。不正な ordered_at 等で
 * 後続の有効な created_at / shipped_at の変化を隠さない（全て不正なら先行値を残す）。 */
/** 判定76 状態フラグは true の実証を優先する（先行 false で後続 true を隠さない）。 */
const pickFlag = (...vs: any[]): any => vs.some((v) => v === true) ? true : pick(...vs);
const pickTimestamp = (...vs: any[]): any => {
  for (const v of vs) if (parseTimestampMs(v) !== null) return v;
  return pick(...vs);
};
function stable(v: any, depth = 0, ancestors = new Set<any>()): any {
  if (depth > 32) return ["__deep__"];
  if (v === undefined) return ["undefined"]; // 判定76 欠落キー・nullと衝突させない
  if (typeof v === "symbol") return ["symbol", v.description ?? ""]; // 判定76 JSON化で消して衝突させない
  if (typeof v === "function") return ["function", v.name ?? ""]; // 判定76
  if (typeof v === "bigint") return ["bigint", v.toString()]; // 判定75 BigIntで例外にしない
  if (typeof v === "number") return ["number", Object.is(v, -0) ? "-0" : String(v)]; // 判定75 NaN/Infinity/-0をnull/0と衝突させない
  if (v instanceof Date) return ["date", Number.isNaN(v.getTime()) ? "invalid" : v.toISOString()];
  if (v instanceof RegExp) return ["regexp", v.source, v.flags];
  if (Array.isArray(v)) {
    if (ancestors.has(v)) return ["__cycle__"];
    ancestors.add(v);
    const out = v.map((x) => stable(x, depth + 1, ancestors));
    ancestors.delete(v);
    return out;
  }
  if (v && typeof v === "object") {
    if (ancestors.has(v)) return ["__cycle__"];
    ancestors.add(v);
    let out: any;
    if (v instanceof Map) {
      out = ["map", [...v.entries()].map(([k, val]) => [stable(k, depth + 1, ancestors), stable(val, depth + 1, ancestors)])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))];
    } else if (v instanceof Set) {
      out = ["set", [...v.values()].map((x) => stable(x, depth + 1, ancestors))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))];
    } else {
      out = Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k], depth + 1, ancestors)]));
    }
    ancestors.delete(v);
    return out;
  }
  return v ?? null;
}
export function orderStateKey(order: Record<string, unknown>): string {
  const o: any = order ?? {};
  const mapLine = (l: any) => ({
    id: pick(l?.id), item_id: pick(l?.item_id), title: pick(l?.title, l?.name, l?.item_name),
    variation: pick(l?.variation, l?.variation_name), variation_id: pick(l?.variation_id),
    sku: pick(l?.sku, l?.code, l?.identifier), status: pick(l?.status),
    // 判定76 amount（金額・数量どちらにも使われる）と quantity/count を別々に保持し、
    // amount が同じまま数量だけ変わった変化を見逃さない
    amount: pick(l?.amount), quantity: pick(l?.quantity), count: pick(l?.count),
    price: pick(l?.price), unit_price: pick(l?.unit_price), total: pick(l?.total), subtotal: pick(l?.subtotal),
    shipping_fee: pick(l?.shipping_fee), tax: pick(l?.tax, l?.tax_amount),
    discount: pick(l?.discount), discount_amount: pick(l?.discount_amount), options: pick(l?.options),
  });
  // 判定75 同一ID（null含む）明細の並び替えだけで状態変化と誤検知しないよう、
  // 明細全体の正規形で並べる。
  const sortLines = (rows: any[]) => rows.map(mapLine)
    .sort((a: any, b: any) => JSON.stringify(stable(a)).localeCompare(JSON.stringify(stable(b))));
  const lines = sortLines(Array.isArray(o.lines) ? o.lines : []);
  const items = sortLines(Array.isArray(o.items) ? o.items : []);
  const canonical = JSON.stringify(stable({
    unique_key: pick(o.unique_key), status: pick(o.status), detail_status: pick(o.detail?.status),
    // 判定76 状態フラグ・キャンセル別名の変化も再照合で検知する（status据え置きの取消・発送を見逃さない）
    cancelled: pickFlag(o.cancelled, o.canceled, o.detail?.cancelled, o.detail?.canceled, o.delivery?.cancelled, o.delivery?.canceled),
    dispatched_flag: pickFlag(o.dispatched, o.shipped, o.fulfilled, o.detail?.dispatched, o.detail?.shipped, o.detail?.fulfilled, o.delivery?.dispatched, o.delivery?.shipped, o.delivery?.fulfilled),
    cancellation_status: pick(o.cancellation_status, o.cancel_status, o.detail?.cancellation_status, o.detail?.cancel_status),
    ordered_at: pickTimestamp(o.ordered_at, o.created_at), updated_at: pick(o.updated_at),
    dispatched_at: pickTimestamp(o.dispatched_at, o.shipped_at, o.delivery?.dispatched_at, o.delivery?.shipped_at, o.detail?.dispatched_at, o.detail?.shipped_at),
    cancelled_at: pickTimestamp(o.cancelled_at, o.canceled_at, o.detail?.cancelled_at, o.detail?.canceled_at),
    customer: pick(o.customer), customer_id: pick(o.customer_id),
    recipient: pick(o.recipient), shipping: pick(o.shipping), billing: pick(o.billing),
    delivery: pick(o.delivery), shipping_address: pick(o.shipping_address),
    delivery_date: pick(o.delivery_date, o.delivery?.date),
    delivery_time_zone: pick(o.delivery_time_zone, o.delivery?.time_zone),
    delivery_company: pick(o.delivery_company, o.shipping_company),
    shipping_method: pick(o.shipping_method, o.delivery_method),
    tracking_number: pick(o.tracking_number, o.delivery?.tracking_number),
    shop_memo: pick(o.shop_memo), remark: pick(o.remark), memo: pick(o.memo), note: pick(o.note),
    amounts: pick(o.amounts), total: pick(o.total, o.total_price),
    shipping_fee: pick(o.shipping_fee), coupon: pick(o.coupon, o.coupon_code),
    discount: pick(o.discount, o.discount_amount),
    payment: pick(o.payment), payment_method: pick(o.payment_method),
    payment_status: pick(o.payment_status),
    dispatch_status: pick(o.dispatch_status, o.fulfillment_status, o.delivery_status),
    lines, items,
  }));
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`; // #571 平文PIIをキーに残さない
}
