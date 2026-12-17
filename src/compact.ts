/**
 * 出力軽量化（トークン節約）。
 * compact=true のとき、AIの判断に不要な重いフィールド（説明文全文・画像配列・
 * オプション等）を落とし、長い文字列を切り詰める。既定は従来どおり全文。
 */

// 判定65: 大文字・区切り揺れ（Detail/customer_info等）でも重いフィールドを落とす
const HEAVY_KEYS = new Set([
  "detail", "details",
  "images", "image",
  "options",
  "variations",
  "categories",
  "remark", "remarks",
  "customer", "customerinfo", "personalinfo",
  "delivery",
  "payment",
  "shippingaddress", "billingaddress",
  // 判定67: 受取人・購入者等の個人容器と住所・ショップメモも軽量出力から落とす
  "recipient", "buyer", "purchaser", "orderer", "consignee", "personal",
  "contact", "address", "shopmemo",
  // 判定68: 個人容器・連絡先・秘密・機微属性の別名も軽量出力から落とす
  // （正規化後: 小文字・区切り除去。token_count等の件数表示は落とさない）
  "contactinfo", "billinginfo", "shippinginfo", "giftrecipient", "emergencycontact",
  "accountholder", "cardholder", "bankaccount", "paymentinfo", "identity", "profile",
  "memberinfo", "userinfo", "owner", "staff", "employee", "sender", "receiver",
  "addressee", "shipto", "deliverto", "ordercustomer", "returnaddress", "invoice",
  "receipt", "guardian", "parent", "spouse", "child", "family", "mother", "father",
  "wife", "husband", "sister", "brother", "daughter", "son", "neighbor", "roommate",
  "friend", "colleague", "boss", "doctor", "patient", "student", "teacher", "client",
  "vendor", "supplier", "seller", "merchant", "landlord", "tenant", "beneficiary",
  "payee", "registrant", "applicant", "guest", "visitor", "attendee", "participant",
  "subscriber", "follower", "admin", "manager", "partner", "courier", "driver",
  "resident", "citizen", "editor", "creator", "influencer", "model", "photographer",
  "translator", "attorney", "witness", "claimant", "borrower", "lender",
  "policyholder", "insured",
  "email", "phone", "tel", "zipcode", "postalcode", "firstname", "lastname",
  "fullname", "customername", "recipientname", "trackingnumber", "memo", "secret",
  "token", "password", "apikey", "accesstoken", "refreshtoken", "privatekey",
  "credential", "credentials", "cookie", "sessionid", "jwt", "otp", "pincode",
  "verificationcode", "authcode", "securitycode", "cvv", "cvc", "cardnumber",
  "accountnumber", "passportnumber", "licensenumber", "mynumber", "birthdate",
  "dateofbirth", "namekana", "furigana", "addr1", "addr2", "prefecture", "city",
  "town", "street", "building", "room", "company", "location", "latitude",
  "longitude", "gps", "coordinates", "age", "gender", "salary", "income",
  "bloodtype", "diagnosis", "medicalhistory", "nationality", "religion",
  "maritalstatus", "creditscore", "bankbalance",
  // 判定71: 業務役割容器・居住地・機微キーも軽量出力から落とす
  "supervisor", "nominee", "candidate", "approver", "reviewer", "assignee", "reporter",
  "cityname", "townname", "village", "district", "ward", "chome", "banchi",
  "apartment", "apartmentname", "unitnumber", "floornumber", "residence", "domicile",
  "genderidentity", "heartrate", "medicalrecord", "diagnosiscode", "healthinsurance",
  "residentid", "idnumber", "certificatenumber", "salaryamount", "monthlyincome",
  "bonusamount", "debitcard", "biometric", "retina",
  "irisscan", "dna", "geneticdata", "latitudedeg", "longitudedeg", "emergencynumber",
  "facebookname", "privateseed", "smscode", "cardkey", "digitalkey",
  // 判定72: 説明・本文・HTML・Markdown・メモ等の重い自由文キーも落とす
  "description", "body", "content", "html", "markdown", "notes",
  // 判定73: 説明・本文・HTML等の重い自由文キーの別名・連番形も落とす
  "description2", "bodytext", "htmlcontent", "markdowntext", "notestext",
  "reviewtext", "freetext", "longtext", "detailtext", "explanation",
  "caption", "transcript", "summarytext", "rawhtml", "rawtext",
  "sourcecode", "logtext", "errordetail", "stacktrace",
]);
import { normalizePersonalKey, isPersonalKeyNormalized, isPersonalContextRoot, scrubFreeContactText } from "./masking.js"; // 判定72 自由文電話・メールも伏せる // 判定70 自由文・キー内の秘密ラベルも伏せる
const normalizeCompactKey = (k: string): string => k.normalize("NFKC").toLowerCase().replace(/[_\-\s./\\]/g, ""); // 判定68 全角・ドット区切りキーも落とす
// 判定69: compact独自の一覧で漏れる秘密・個人キー（wifi_password/door_pin/
// wife_name/created_by等）と個人容器ルート（wife_info/children_info等）は
// マスキング側の判定と統一して落とす。token_count/order_id/name等は保持する。
const isHeavyKey = (k: string): boolean => {
  if (k === "__proto__") return false; // 自前キーとして保持する既存仕様（#726）
  if (HEAVY_KEYS.has(normalizeCompactKey(k))) return true;
  const nk = normalizePersonalKey(k);
  return isPersonalKeyNormalized(nk) || isPersonalContextRoot(nk);
};
function truncateCompact(s: string): string {
  if (s.length <= MAX_STRING) return s;
  let cut = s.slice(0, MAX_STRING);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1); // 判定65 サロゲートペアを分断しない
  // 判定74: 書記素クラスタ（ZWJ絵文字・結合文字等）の途中でも切らない
  try {
    const seg = new Intl.Segmenter("ja", { granularity: "grapheme" });
    let lastEnd = 0;
    for (const part of seg.segment(s.slice(0, Math.min(s.length, MAX_STRING + 64)))) {
      const end = part.index + part.segment.length;
      if (end <= cut.length) lastEnd = end; else break;
    }
    if (lastEnd > 0) cut = s.slice(0, lastEnd);
  } catch { /* Segmenter不可の環境では従来どおり */ }
  return `${cut}…（省略、全${s.length}文字）`;
}
function uniqueCompactKey(out: Record<string, unknown>, key: string): string {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(out, k);
  if (!has(key)) return key;
  for (let i = 2; ; i++) { const k = `${key} (${i})`; if (!has(k)) return k; }
}

const MAX_STRING = 120;

const MAX_OBJECT_KEYS = 200; // 判定75 オブジェクトキー数上限（省略は開示する）
const MAX_COMPACT_NODES = 20_000; // 判定75 共有参照DAGの指数展開を総ノード予算で止める
interface CompactBudget { nodes: number }

/** 値から重いフィールドを取り除いた軽量版を返す（元データは変更しない）。 */
export function compactValue(value: unknown, depth = 0, seen: Set<object> = new Set()): unknown {
  return compactInner(value, depth, seen, { nodes: MAX_COMPACT_NODES });
}
function compactInner(value: unknown, depth: number, seen: Set<object>, budget: CompactBudget): unknown {
  if (depth > 50 || --budget.nodes < 0) return "***"; // #726 深いネストでスタックを溢れさせない／判定75 DAG予算
  // 判定75: 循環参照は祖先集合で止める（共有参照は祖先でなければ通常どおり展開）
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    if (seen.has(value)) return "***";
    seen = new Set(seen); seen.add(value);
  }
  // 判定69 JSON化できない値（BigInt）で出力全体を落とさず、Date/Map/Setを空オブジェクトに化けさせない
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Map) { // 判定76 Map経由でも重いキーを素通しせず、件数も上限で止める
    const entries = [...value.entries()].slice(0, 200).flatMap(([k, v]): unknown[] => {
      if (typeof k === "string" && isHeavyKey(k)) return Array.isArray(v) ? [[`${scrubFreeContactText(k)}_count`, v.length]] : [];
      return [[compactInner(k, depth + 1, seen, budget), compactInner(v, depth + 1, seen, budget)]];
    });
    if (value.size > 200) entries.push(["…（省略）", value.size]); // 判定79-84 Map省略もペア形（候補1709）
    return entries;
  }
  if (value instanceof Set) return [...value.values()].slice(0, 200).map((v) => compactInner(v, depth + 1, seen, budget));
  if (Array.isArray(value)) { const capped = value.slice(0, 200).map((v) => compactInner(v, depth + 1, seen, budget)); if (value.length > 200) capped.push(`…（省略、全${value.length}件）`); return capped; } // 判定75 巨大配列で出力を膨らませない
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [k, v] of entries.slice(0, MAX_OBJECT_KEYS)) { // 判定75 キー数上限
      if (isHeavyKey(k)) {
        // 件数だけ残すと「ある/ない」が分かる。既存の*_countは上書きしない（判定65）。
        if (Array.isArray(v)) out[uniqueCompactKey(out, `${scrubFreeContactText(k)}_count`)] = v.length; // 判定70 件数キー経由の秘密再掲防止
        continue;
      }
      // 判定65: 長いキーも切り詰め、衝突時は連番で保持する
      const outKey = uniqueCompactKey(out, truncateCompact(scrubFreeContactText(k))); // 判定70 キー内の秘密ラベルも伏せる
      // #726 __proto__代入でキー消失・プロトタイプ差し替えをしない
      if (outKey === "__proto__") Object.defineProperty(out, outKey, { value: compactInner(v, depth + 1, seen, budget), enumerable: true, configurable: true, writable: true });
      else out[outKey] = compactInner(v, depth + 1, seen, budget);
    }
    if (entries.length > MAX_OBJECT_KEYS) {
      out[uniqueCompactKey(out, "…（省略）")] = `全${entries.length}件中${MAX_OBJECT_KEYS}件を表示`; // 判定75 省略開示
    }
    return out;
  }
  // 判定70: 軽量出力単体でも自由文中の秘密ラベル・既知トークン形式を素通ししない
  if (typeof value === "string") return truncateCompact(scrubFreeContactText(value));
  return value;
}
