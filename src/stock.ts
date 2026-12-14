/** #416/#539/#597/#598 在庫形状判定の統一。
 * - 全種類に在庫がある: 種類合計が正（親0でも種類合計）。
 * - 種類在庫が一部欠落: 欠落を0と確定しない。不明（stockUnknown）として扱い、
 *   数値が必要な集計では親在庫があれば親へフォールバック、なければ既知分の合計（下限）。
 * - 種類在庫が全く無い（一覧形状）: 親在庫。親在庫も欠落なら不明（0売り切れと確定しない）。
 * - 空白・非数値・真偽値・配列の在庫は既知扱いしない（#598）。 */
import { validNum, firstIdKey, nameKeyOf  , hasVisibleText, satAdd , codeTextOf } from "./values.js";
export const hasStockValue = (v: any): boolean => validNum(v) !== null;
const hasStock = hasStockValue;
/** 判定67 同一種類ID・同名・同在庫・同価格の完全同一重複行は1行として扱う
 * （diffCatalog の種類署名が同一要素の重複を変更に数えないのと統一し、
 * 在庫合計・割当プールで二重計上しない）。IDが無い行・値が違う重複行は残す。 */
export function dedupedVariations(vars: any[]): any[] {
  const seen = new Set<string>(); const out: any[] = [];
  for (const v of vars) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const vid = firstIdKey(v.id, v.variation_id);
      if (vid !== null) {
        const nm = hasVisibleText(v.name) ? v.name : (hasVisibleText(v.variation_name) ? v.variation_name : (hasVisibleText(v.title) ? v.title : "")); // 判定73 不可視のみは欠落 // 判定76 title別名の種類名も署名に含める
        // 判定71 不正な在庫・価格値（"abc"等）と欠落を同じ署名にして行を消さない
        // 判定73 不正オブジェクト同士も内容で区別する（"[object Object]"衝突で消さない）
        const numSig = (x: any) => { const n = validNum(x); if (n !== null) return `n:${n}`;
          if (x === null || x === undefined) return "missing";
          if (typeof x === "object") { try { return `bad:object:${JSON.stringify(x)}`; } catch { return "bad:object:unserializable"; } }
          return `bad:${typeof x}:${String(x)}`; };
        const codeSig = codeTextOf(v.identifier, v.code, v.sku); // 判定73 全角・不可視ゆれは同一コード / 判定75 数値コード・不可視のみidentifierの後ろのcodeも区別する // 判定76 skuだけ違う種類行も消さない
        const sig = [vid, nameKeyOf(nm), numSig(v.stock), numSig(v.price), codeSig, codeTextOf(v.barcode)].join("\u0000"); // 判定70 商品コードだけ違う種類行を同一重複として消さない // 判定77 barcodeだけ違う種類行も消さない
        if (seen.has(sig)) continue;
        seen.add(sig);
      }
    }
    out.push(v);
  }
  return out;
}
const varsOf = (item: any): any[] => dedupedVariations(Array.isArray(item?.variations) ? item.variations : []);
export function hasVariationStock(item: any): boolean {
  return varsOf(item).some((v: any) => v && hasStock(v.stock));
}
/** 在庫が確定できないか。親在庫で代替できる場合は不明にしない。 */
export function stockUnknown(item: any): boolean {
  const vars = varsOf(item); // 判定67
  if (vars.length && vars.every((v: any) => hasStock(v?.stock))) return false; // 種類合計で確定
  if (hasStock(item?.stock)) {
    // 種類の一部欠落でも親で代替できる。種類在庫が全く無い形状も親で確定。
    return false;
  }
  return true; // #597 親欠落（種類なし／一部欠落／全欠落）は不明
}
export function effectiveStock(item: any): number {
  const vars = varsOf(item); // 判定67
  if (hasVariationStock(item)) {
    if (vars.every((v: any) => hasStock(v?.stock))) return vars.reduce((a: number, v: any) => satAdd(a, validNum(v.stock)!), 0) // 判定74 根源飽和;
    if (hasStock(item?.stock)) return validNum(item.stock)!; // #539 一部欠落は親フォールバック
    return vars.reduce((a: number, v: any) => satAdd(a, validNum(v?.stock) ?? 0), 0) // 判定74; // 既知分の下限（不明はstockUnknownで開示）
  }
  return validNum(item?.stock) ?? 0;
}
/** #620 負在庫（親または種類のいずれか）があるか。評価額・集中度の異常分離用。 */
export function hasNegativeStock(item: any): boolean {
  if ((validNum(item?.stock) ?? 0) < 0) return true;
  const vars = varsOf(item); // 判定67
  return vars.some((v: any) => (validNum(v?.stock) ?? 0) < 0);
}
/** #768 種類在庫の小数・負数が合計で相殺されて消えないよう、構成要素で異常を判定する。
 * effectiveStock が種類合計を使う場合（全種類に在庫／親なしで既知分合計）は種類要素、
 * 親フォールバック・種類なしの場合は親在庫を対象にする。
 * negative_units は負の構成要素の合計（純負在庫では effectiveStock と一致）。 */
export function stockAnomalies(item: any): { decimal: boolean; negative: boolean; negative_units: number } {
  const vars = varsOf(item); // 判定67
  const varVals = vars.map((v: any) => validNum(v?.stock)).filter((n: number | null): n is number => n !== null);
  const useVars = varVals.length > 0 && (vars.every((v: any) => hasStock(v?.stock)) || !hasStock(item?.stock));
  const vals: number[] = useVars ? varVals : [validNum(item?.stock)].filter((n: number | null): n is number => n !== null);
  // 判定66 異常の有無は親・種類の全構成要素で判定する。種類一部欠落で親フォールバックする
  // 場合でも小数・負の種類在庫を隠さず、種類合計を使う場合でも小数・負の親在庫を隠さない
  // （hasNegativeStock が親・種類の両方を見るのと統一）。negative_units は二重計上を避けるため
  // 採用側（vals）の負合計を優先し、採用側に負が無い場合のみ他側の負合計を使う。
  const parentVal = validNum(item?.stock);
  const allVals: number[] = [...(parentVal !== null ? [parentVal] : []), ...varVals];
  const basisNegativeUnits = vals.filter(n => n < 0).reduce((a, b) => satAdd(a, b), 0);
  const negativeUnits = basisNegativeUnits !== 0 ? basisNegativeUnits
    : allVals.filter(n => n < 0).reduce((a, b) => satAdd(a, b), 0);
  return {
    decimal: allVals.some(n => !Number.isInteger(n)),
    negative: allVals.some(n => n < 0),
    negative_units: negativeUnits,
  };
}
