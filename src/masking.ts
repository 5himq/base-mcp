/**
 * 注文者情報のマスキング。
 *
 * 注文データには購入者の氏名・住所・電話・メールが含まれる。
 * デフォルトでは伏せ、利用者が明示的に include_personal_info=true を
 * 指定したときだけそのまま返す。マスキングした値はログに残さない。
 *
 * #88: 数値・配列の値、キー大文字小文字の揺れ、個人文脈
 * （customer / recipient 等の配下）での name / prefecture 等も伏せる。
 * 商品名・カテゴリ名など個人文脈外の name は伏せない。
 */

/** 常に伏せるキー（正規化後: 小文字・ハイフン→アンダースコア）。 */
const PERSONAL_KEYS = new Set([
  "mail_address", "email", "e_mail", "mail",
  "tel", "phone", "phone_number", "mobile", "telephone",
  "zip_code", "postal_code", "zip",
  "address", "address2", "shipping_address", "billing_address",
  "first", "last", "first_kana", "last_kana",
  "customer_name", "buyer_name", "full_name", "name_kana", "recipient_name",
  "name_first", "name_last", "first_name", "last_name", "email_address",
  "remark",
]);

/** 個人文脈の配下でのみ伏せるキー（商品名等を誤って伏せないため）。 */
const CONTEXT_KEYS = new Set([
  "name", "prefecture", "city", "town", "street", "country", "recipient",
  "building", "room", "floor", "company", "kana", "address1", "address2",
]);

/** 配下を個人文脈として扱うキー。 */
const CONTEXT_ROOTS = new Set([
  "customer", "recipient", "buyer", "purchaser", "orderer",
  "shipping", "billing", "delivery_address", "customer_address", "delivery", "ship_to", "consignee",
]);

function normalizeKey(key: string): string {
  return key.normalize("NFKC").replace(/[\u200b-\u200f\ufeff\u00ad]/g,"").trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/-/g, "_"); // #270/#367 隠し文字・NFKC吸収
}

function maskScalar(key: string, v: string): string {
  switch (key) {
    case "mail_address":
    case "email":
    case "e_mail":
    case "mail":
    case "email_address": {
      const at = v.indexOf("@");
      if (at <= 0) return "***";
      return `${v[0]}***@${v.slice(at + 1)}`;
    }
    case "tel":
    case "phone":
    case "phone_number":
    case "mobile":
    case "telephone":
    case "telephone_number":
      return v.length >= 4 ? `***-****-${v.slice(-4)}` : "***";
    case "zip_code":
    case "postal_code":
    case "zip":
    case "zipcode":
    case "postcode":
      return v.length >= 3 ? `${v.slice(0, 3)}-****` : "***";
    case "first":
    case "last":
    case "first_kana":
    case "last_kana":
    case "name":
    case "customer_name":
    case "buyer_name":
    case "full_name":
    case "name_kana":
    case "recipient_name":
    case "name_first":
    case "name_last":
    case "first_name":
    case "last_name":
    case "recipient":
      return v.length > 0 ? `${v[0]}***` : "***";
    default:
      return "***";
  }
}

function maskValue(key: string, v: unknown, depth=0): unknown { if(depth>50) return '***';
  if (typeof v === "string") return v.length > 0 ? maskScalar(key, v) : v;
  if (typeof v === "number" || typeof v === "boolean") return "***";
  if (Array.isArray(v)) return v.map((x) => maskValue(key, x, depth+1));
  if (v !== null && typeof v === "object") return maskInner(v, true, depth+1);
  return v;
}

const isPersonalKey=(nk:string)=>PERSONAL_KEYS.has(nk)||/(^|_)(mail_address|email|phone|tel|mobile)(_|$)/.test(nk)||nk.endsWith("_address")||nk.startsWith("address_line")||/(^|_)(memo|note|message|comment)(_|$)/.test(nk)||/(^|_)(display_name|contact_name|building_name|room_number)$/.test(nk)||["zipcode","postcode","telephone_number","cellular","fax_number"].includes(nk); // #367
const isContextKey=(nk:string)=>CONTEXT_KEYS.has(nk)||/_(name|kana|address)$/.test(nk)||["zipcode","postcode","telephone_number","city_name","prefecture_name"].includes(nk); // #367 個人文脈内の接尾辞
function maskInner(value: unknown, inPersonalContext: boolean, depth=0): unknown { if(depth>50) return "***"; // #304 深いネストで落ちない
  if (Array.isArray(value)) return value.map((v) => maskInner(v, inPersonalContext, depth+1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(k);
      if (isPersonalKey(nk) || (inPersonalContext && isContextKey(nk))) { // #367
        out[k] = maskValue(nk, v);
      } else {
        out[k] = maskInner(v, inPersonalContext || CONTEXT_ROOTS.has(nk), depth+1);
      }
    }
    return out;
  }
  return value;
}

/** 個人情報らしいキーの値を伏せたコピーを返す（元のオブジェクトは変更しない）。 */
export function maskPersonalInfo<T>(value: T): T {
  return maskInner(value, false) as T;
}

/**
 * メールアドレス系キーを完全に伏せる（#85 get_shop既定）。
 * 部分表示でもドメイン等が残るため、アカウント情報では既定で一切出さない。
 */
export function hideEmailFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => hideEmailFields(v)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(k);
      out[k] = isPersonalKey(nk) && /(mail|email)/.test(nk) ? (v===null||v===undefined||v===""?v:"***") : nk === "email" || nk === "mail_address" || nk === "e_mail" || nk === "mail"
        ? (v === null || v === undefined || v === "" ? v : "***")
        : hideEmailFields(v);
    }
    return out as T;
  }
  return value;
}
