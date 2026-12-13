/**
 * PII自動マスキングモード（#54、--mask-pii / BASE_MCP_MASK_PII=1）。
 *
 * 既存の maskPersonalInfo（src/masking.ts）は注文データの既知キーだけを
 * 伏せる。本モードはそれより強く、全ツール出力に対して
 *  1. 個人情報らしいキーの拡張集合を伏せる
 *  2. 自由文の中のメールアドレス・電話番号・郵便番号らしい文字列も伏せる
 * BASE_MCP_UNMASK=1 があっても本モードが優先される（解除不可）。
 * 画面共有・録画・ログ保存時に使う想定。
 */

const PII_KEYS = new Set([
  // 既存マスキング対象
  "mail_address", "tel", "zip_code", "address", "address2",
  "first", "last", "first_kana", "last_kana", "remark",
  // 拡張: 氏名・連絡先・住所の別表記
  "customer_name", "buyer_name", "full_name", "name_kana",
  "email", "e_mail", "mail", "phone", "phone_number", "mobile", "telephone",
  "postal_code", "zip", "prefecture", "city", "town", "street",
  "shipping_address", "billing_address", "recipient", "recipient_name",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 日本の電話番号: ハイフン区切り、または携帯11桁の連続数字
const PHONE_RE = /\b0\d{1,4}-\d{1,4}-\d{3,4}\b|\b0[789]0\d{8}\b/g;
// 郵便番号 123-4567（前後が数字でないもの）
const POSTAL_RE = /(?<!\d)\d{3}-\d{4}(?!\d)/g;

/** 自由文中のPIIらしい文字列を伏せる。 */
export function scrubPiiText(text: string): string {
  return text
    .replace(EMAIL_RE, "***@***")
    .replace(PHONE_RE, "***-****-****")
    .replace(POSTAL_RE, "***-****");
}

/** 全出力向けの深いマスキング。元のオブジェクトは変更しない。 */
export function maskPiiDeep<T>(value: T): T {
  if (typeof value === "string") return scrubPiiText(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskPiiDeep(v)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (PII_KEYS.has(k) && typeof v === "string" && v.length > 0) {
        out[k] = "***";
      } else {
        out[k] = maskPiiDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/** --mask-pii / BASE_MCP_MASK_PII=1 の判定。 */
export function isMaskPiiMode(argv: string[], env: Record<string, string | undefined>): boolean {
  return argv.includes("--mask-pii") || env.BASE_MCP_MASK_PII === "1";
}
