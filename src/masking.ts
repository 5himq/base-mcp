/**
 * 注文者情報のマスキング。
 *
 * 注文データには購入者の氏名・住所・電話・メールが含まれる。
 * デフォルトでは伏せ、利用者が明示的に include_personal_info=true を
 * 指定したときだけそのまま返す。マスキングした値はログに残さない。
 */

const PERSONAL_KEYS = new Set([
  "mail_address",
  "tel",
  "zip_code",
  "address",
  "address2",
  "first",
  "last",
  "first_kana",
  "last_kana",
  "remark",
]);

/** 個人情報らしいキーの値を伏せたコピーを返す（元のオブジェクトは変更しない）。 */
export function maskPersonalInfo<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => maskPersonalInfo(v)) as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (PERSONAL_KEYS.has(k) && typeof v === "string" && v.length > 0) {
        out[k] = maskString(k, v);
      } else {
        out[k] = maskPersonalInfo(v);
      }
    }
    return out as T;
  }
  return value;
}

function maskString(key: string, v: string): string {
  switch (key) {
    case "mail_address": {
      const at = v.indexOf("@");
      if (at <= 0) return "***";
      return `${v[0]}***@${v.slice(at + 1)}`;
    }
    case "tel":
      return v.length >= 4 ? `***-****-${v.slice(-4)}` : "***";
    case "zip_code":
      return v.length >= 3 ? `${v.slice(0, 3)}-****` : "***";
    case "first":
    case "last":
    case "first_kana":
    case "last_kana":
      return `${v[0]}***`;
    default:
      // 住所・備考は内容を一切出さない。
      return "***";
  }
}
