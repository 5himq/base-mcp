/**
 * 出力軽量化（トークン節約）。
 * compact=true のとき、AIの判断に不要な重いフィールド（説明文全文・画像配列・
 * オプション等）を落とし、長い文字列を切り詰める。既定は従来どおり全文。
 */

const HEAVY_KEYS = new Set([
  "detail",
  "images",
  "options",
  "variations",
  "categories",
  "remark",
  "customer",
  "delivery",
  "payment",
]);

const MAX_STRING = 120;

/** 値から重いフィールドを取り除いた軽量版を返す（元データは変更しない）。 */
export function compactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (HEAVY_KEYS.has(k)) {
        // 件数だけ残すと「ある/ない」が分かる。
        if (Array.isArray(v)) out[`${k}_count`] = v.length;
        continue;
      }
      out[k] = compactValue(v);
    }
    return out;
  }
  if (typeof value === "string" && value.length > MAX_STRING) {
    return `${value.slice(0, MAX_STRING)}…（省略、全${value.length}文字）`;
  }
  return value;
}
