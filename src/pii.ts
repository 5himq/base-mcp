/**
 * PII自動マスキングモード（#54、--mask-pii / BASE_MCP_MASK_PII=1|true）。
 *
 * 全ツール出力に対して
 *  1. 個人情報らしいキーの拡張集合を伏せる（#88: 数値・配列・
 *     キー大文字小文字・個人文脈での name / prefecture 等を含む）
 *  2. 自由文の中のメールアドレス・電話番号・郵便番号らしい文字列も伏せる
 * BASE_MCP_UNMASK があっても本モードが優先される（解除不可）。
 * 商品名・カテゴリ名など個人文脈外の name は伏せない。
 */
import { createHmac, randomBytes } from "node:crypto";
import { envFlag } from "./env.js";
import { maskPersonalInfo } from "./masking.js";

const PII_KEYS = new Set([
  "mail_address", "tel", "zip_code", "address", "address2",
  "first", "last", "first_kana", "last_kana", "remark",
  "customer_name", "buyer_name", "full_name", "name_kana",
  "email", "e_mail", "mail", "phone", "phone_number", "mobile", "telephone",
  "postal_code", "zip", "prefecture", "city", "town", "street",
  "shipping_address", "billing_address", "recipient", "recipient_name",
  "name_first", "name_last", "first_name", "last_name", "email_address",
]);

const CONTEXT_KEYS = new Set(["name", "country", "building", "room", "floor", "company", "kana", "address1", "address2", "prefecture", "city", "town", "street", "recipient"]);
const CONTEXT_ROOTS = new Set([
  "customer", "recipient", "buyer", "purchaser", "orderer",
  "shipping", "billing", "delivery_address", "customer_address", "delivery", "ship_to", "consignee",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?<!\d)(?:\+81[-\s]?[1-9]\d{0,3}|0\d{1,4})[-\s]\d{1,4}[-\s]\d{3,4}(?!\d)|(?<!\d)\+81[1-9]\d{8,9}(?!\d)|(?<!\d)0[5789]0\d{8}(?!\d)|(?<!\d)0\d{9}(?!\d)/g; // #270 +81/空白/固定電話ハイフンなし
const POSTAL_RE = /〒\s?\d{3}-?\d{4}(?!\d)|(?<!\d)\d{3}-\d{4}(?!\d)/g;

/** 自由文中のPIIらしい文字列を伏せる。 */
export function scrubPiiText(text: string): string {
  return text.normalize("NFKC") // #270 全角数字も対象に
    .replace(EMAIL_RE, "***@***")
    .replace(PHONE_RE, "***-****-****")
    .replace(POSTAL_RE, "***-****");
}

function normalizeKey(key: string): string {
  return key.normalize("NFKC").replace(/[\u200b-\u200f\ufeff\u00ad]/g,"").trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/-/g, "_"); // #374
}

function maskPiiValue(v: unknown, depth=0): unknown { if(depth>50) return '***';
  if (typeof v === "string") return v.length > 0 ? "***" : v;
  if (typeof v === "number" || typeof v === "boolean") return "***";
  if (Array.isArray(v)) return v.map((x) => maskPiiValue(x, depth+1));
  if (v !== null && typeof v === "object") return maskPiiInner(v, true, depth+1);
  return v;
}

function maskPiiInner(value: unknown, inPersonalContext: boolean, depth=0): unknown { if(depth>50) return "***"; // #304 深いネストで落ちない
  if (typeof value === "string") return scrubPiiText(value);
  if (Array.isArray(value)) return value.map((v) => maskPiiInner(v, inPersonalContext, depth+1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(k);
      if (PII_KEYS.has(nk) || /(^|_)(mail_address|email|phone|tel|mobile)(_|$)/.test(nk) || nk.endsWith("_address") || nk.startsWith("address_line") || ["shop_memo","memo","note","message","comment"].includes(nk) || ["zipcode","postcode","telephone_number"].includes(nk) || (inPersonalContext && (CONTEXT_KEYS.has(nk)||/_(name|kana|address)$/.test(nk)))) { // #367
        out[k] = maskPiiValue(v);
      } else {
        out[k] = maskPiiInner(v, inPersonalContext || CONTEXT_ROOTS.has(nk), depth+1);
      }
    }
    return out;
  }
  return value;
}

/** 全出力向けの深いマスキング。元のオブジェクトは変更しない。 */
export function maskPiiDeep<T>(value: T): T {
  return maskPiiInner(maskPersonalInfo(value), false) as T; // #289 通常マスキングより弱くならないよう合成
}

/** --mask-pii / BASE_MCP_MASK_PII=1|true の判定。 */
export function isMaskPiiMode(argv: string[], env: Record<string, string | undefined>): boolean {
  return argv.includes("--mask-pii") || envFlag(env.BASE_MCP_MASK_PII);
}

/**
 * 顧客ハッシュ（#89）。プロセス起動時に生成したランダム塩で HMAC するため、
 * メールアドレスの辞書攻撃で逆引きできない。同一プロセス内では安定し、
 * リピーター集計は成立する。プロセスを跨ぐと値は変わる（永続IDではない）。
 */
const PROCESS_SALT = randomBytes(32);

export function customerHash(mail: string, salt: Buffer = PROCESS_SALT): string {
  return createHmac("sha256", salt).update(mail.trim().toLowerCase()).digest("hex").slice(0, 12);
}
