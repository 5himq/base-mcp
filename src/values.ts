/** #597-621 集計共通の値判定。真偽値・配列・空白・非数値文字列を数値に化けさせない。 */
const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/; // 判定75 末尾ドット（"1000."）も数値（idKeyOfと同基準）
/** 判定70 異体字セレクタ（U+FE00-FE0F）・タグ文字（U+E0000-E007F）等の不可視書式文字。 */
export const INVISIBLE_RE = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu; // 判定76 不可視演算子(U+2061-2064)・非推奨書式制御・注釈アンカー・フィラーも不可視
/** 判定72 不可視書式文字・空白だけの文字列は「有る」扱いしない（名前・商品コード・カテゴリ名共通）。 */
const INVISIBLE_TEST_RE = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/u; // 判定76
export const hasVisibleText = (v: any): v is string =>
  typeof v === "string" && (INVISIBLE_TEST_RE.test(v) ? v.replace(INVISIBLE_RE, "").trim() !== "" : v.trim() !== "");
/** 判定72 不可視文字を除いた表示可能テキスト。不可視のみ・非文字列は null。 */
export const visibleTextOf = (v: any): string | null => {
  if (typeof v !== "string") return null;
  const t = INVISIBLE_TEST_RE.test(v) ? v.replace(INVISIBLE_RE, "").trim() : v.trim();
  return t ? t : null;
};
/** 判定74 明細名等の候補のうち最初の実表示名。不可視のみ・空白のみの先行候補で
 * 後続の item_name/title 等を塞がない（横展開の正本）。表示用に不可視文字も除く。 */
export function firstVisibleText(...vs: any[]): string {
  for (const v of vs) { const t = visibleTextOf(v); if (t !== null) return t; }
  return "";
}
/** 判定74 表示用商品コード。不可視のみの identifier で code を塞がず、
 * 混入した不可視文字・全角ゆれを除いて表示する。実コードが無ければ ""。 */
export function codeTextOf(...vs: any[]): string {
  for (const v of vs) {
    if (typeof v === "string") {
      const t = v.normalize("NFKC").replace(INVISIBLE_RE, "").trim();
      if (t) return t;
    } else if (typeof v === "number" && Number.isFinite(v)) return Number.isInteger(v) ? BigInt(v).toString() : String(v); // 判定76 1e21を "1e+21" にせず文字列コードと同一視する
  }
  return "";
}
/** 判定74 明細名照合キー（name/item_name/title の順で実名を採る）。 */
export const lineNameKeyOf = (d: any): string =>
  nameKeyOf(firstVisibleText(d?.name, d?.item_name, d?.title));
/** 数値または数値文字列だけを数値化する。それ以外（true/[]/" "/ "abc"/{}）は null。 */
export function validNum(v: any): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    // 判定68 全角数字・符号・小数点も数値として読む（丸数字等のNFKC変換はしない）
    const s = v.replace(INVISIBLE_RE, "").trim().replace(/[０-９＋－．−]/g, (c) => "0123456789+-.-"["０１２３４５６７８９＋－．−".indexOf(c)]); // 判定69 U+2212マイナスも読む / 判定73 不可視文字混入で数値を欠落にしない
    if (!NUMERIC_RE.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
export const validPrice = validNum;
/** 候補のうち最初の有効数値。無効値は次候補へ倒す（欠落として扱う）。 */
export function firstValidNum(...vs: any[]): number | null {
  for (const v of vs) { const n = validNum(v); if (n !== null) return n; }
  return null;
}
/** 注文合計。#600 小計（subtotal）では代用しない。欠落・不正は null。 */
export function orderTotal(o: any): number | null {
  return firstValidNum(o?.amounts?.total, o?.total, o?.total_price);
}
export function orderSubtotal(o: any): number | null {
  return firstValidNum(o?.amounts?.subtotal, o?.subtotal);
}
/** 明細数量。#601 欠落・不正を1に捏造しない（null）。0は有効値として保持。
 * #721 小数数量は #689 と同じく不明（null）として分離し、販売数・割当数へ混ぜない。
 * 先行候補が小数・不正でも後続候補に整数があればそちらへ倒す（#720）。 */
export function quantityOf(line: any): number | null {
  for (const v of [line?.quantity, line?.count, line?.amount]) {
    const n = validNum(v);
    if (n !== null && Number.isInteger(n)) return n;
  }
  return null;
}
/** #732 ステータス等の分類キー正規化。文字列のみ・前後空白除去・小文字化。
 * 非文字列・空白のみは null（呼び出し側で unknown に倒す）。 */
export function statusKeyOf(v: any): string | null {
  if (typeof v !== "string") return null;
  // 判定69 全角・ゼロ幅文字ゆれで状態・決済・経路の分類を分裂させない
  const s = v.normalize("NFKC").replace(INVISIBLE_RE, "").trim().toLowerCase(); // 判定70 異体字セレクタ・タグ文字でも分裂させない
  return s ? s : null;
}
/** #727 文字数は UTF-16 コード単位ではなく書記素（見た目の1文字）で数える。
 * 絵文字・結合文字を2文字以上に水増ししない。Segmenter 不在時はコードポイント数。 */
let graphemeSegmenter: any = null;
export function charCount(s: string): number {
  s = s.replace(/[\u00ad\u034f\u061c\u180e\u200b\u200c\u200e\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu, ""); // 判定69/70/75/76 不可視書式文字を見た目の文字数に数えない（ZWJは絵文字結合のため残す）
  // 判定77 結合相手の無い単独ZWJ（先頭・末尾・空白隣接・連続）は見た目の文字でない
  s = [...s].filter((c, idx, arr) => c !== "\u200d"
    || (idx > 0 && idx < arr.length - 1 && !/\s/u.test(arr[idx - 1]) && !/\s/u.test(arr[idx + 1]) && arr[idx + 1] !== "\u200d")).join("");
  try {
    graphemeSegmenter ??= new (Intl as any).Segmenter("ja", { granularity: "grapheme" });
    let n = 0;
    for (const _ of graphemeSegmenter.segment(s)) n++;
    return n;
  } catch {
    return [...s].length;
  }
}
/** 判定69 書記素単位で切り詰める（サロゲートペア・結合絵文字を分断しない）。 */
export function truncateGraphemes(s: string, max: number): string {
  if (Number.isNaN(max)) return ""; // 判定75 NaN上限で全文を素通ししない
  max = Math.floor(max); // 判定75 小数上限は切り捨て（上限超過の書記素を残さない）
  if (max <= 0) return "";
  // 判定77 不可視書式文字だけの書記素は上限を消費しない（"\u200babc" の2文字切り詰めで可視1文字にしない）
  const invisibleOnly = (seg: string) => seg.replace(INVISIBLE_RE, "") === "";
  try {
    graphemeSegmenter ??= new (Intl as any).Segmenter("ja", { granularity: "grapheme" });
    let out = "", n = 0;
    for (const seg of graphemeSegmenter.segment(s)) {
      if (invisibleOnly(seg.segment)) { if (n < max) out += seg.segment; continue; }
      if (n >= max) break;
      out += seg.segment; n++;
    }
    return out;
  } catch {
    let out = "", n = 0;
    for (const c of s) { if (invisibleOnly(c)) { if (n < max) out += c; continue; } if (n >= max) break; out += c; n++; }
    return out;
  }
}
/**
 * IDの正規キー。数値IDは先行ゼロ・型違いを同一視（"0012"＝12）。
 * 非数値IDは文字列として区別し、欠落・空白・真偽値・配列は null。
 */
/** 判定71 小数IDの正規キー。"1.50"＝1.5、"0.00000010"＝1e-7、"1.0"＝1 を
 * 同一視し、指数表記と小数表記で同一IDが分裂しないようにする。
 * 長い小数文字列は Number 化で丸めず、桁文字列のまま正規化する。 */
function decimalIdKey(s: string): string | null {
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s); // 判定74 末尾ドット（\"12.\"）も数値ID
  if (!m) return null;
  const neg = m[1] === "-";
  const intPart = m[2] ?? "0";
  const fracPart = m[3] ?? m[4] ?? "";
  if (m[3] === undefined && m[4] === undefined && m[5] === undefined) return null; // 整数は呼び出し側
  let digits = (intPart + fracPart).replace(/^0+/, "");
  if (!digits) return "0";
  // 小数点位置: digits の先頭桁の位（10^exp の桁）。末尾ゼロは落とす。
  // 判定77 指数は BigInt で扱う（Number 化の丸めで 1e999999999999999999 と
  // 1e1000000000000000000 が同一キーに衝突しない）
  const leadingZeros = (intPart + fracPart).length - (intPart + fracPart).replace(/^0+/, "").length;
  const exp = BigInt(intPart.length - 1 - leadingZeros) + (m[5] ? BigInt(m[5]) : 0n);
  digits = digits.replace(/0+$/, "");
  // 整数として表せる場合は整数キーへ寄せる（展開は1万桁まで）
  if (exp >= BigInt(digits.length - 1) && exp < 10000n) {
    const intDigits = digits + "0".repeat(Number(exp) - (digits.length - 1));
    return neg ? `-${intDigits}` : intDigits;
  }
  const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
  return `${neg ? "-" : ""}${mantissa}e${exp.toString()}`;
}
export function idKeyOf(v: any): string | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    if (Number.isInteger(v)) return BigInt(v).toString(); // 判定70 1e21を "1e+21" にせず文字列IDと同一視する
    return decimalIdKey(String(v)) ?? String(v); // 判定71 1e-7 と "0.00000010" を同一視する
  }
  if (typeof v !== "string") return null;
  // 判定69 全角数字・符号のIDも数値IDとして同一視する（"１２３"＝123）
  // 判定72 全角小数点も寄せる（"１．５"＝1.5。validNum と同基準）
  const s = v.replace(INVISIBLE_RE, "").trim().replace(/[０-９＋－．−ｅＥ]/g, (c) => "0123456789+-.-ee"["０１２３４５６７８９＋－．−ｅＥ".indexOf(c)]); // 判定73 不可視文字・全角指数記号でも同一IDに寄せる
  if (!s) return null;
  if (/^[+-]?\d+$/.test(s)) {
    const neg = s.startsWith("-");
    const digits = s.replace(/^[+-]/, "").replace(/^0+(?=\d)/, "");
    return neg && digits !== "0" ? `-${digits}` : digits;
  }
  return decimalIdKey(s) ?? s; // 判定71 小数・指数表記IDも数値IDとして同一視する
}
/** 判定67 別名IDのうち最初に有効なものの正規キー。先行候補が空白・真偽値・
 * オブジェクト等の無効IDでも、後続の有効な別名（id/category_id/variation_id等）を
 * 隠さない（名前・金額・メールの別名フォールバックと統一）。 */
export function firstIdKey(...vs: any[]): string | null {
  for (const v of vs) { const k = idKeyOf(v); if (k !== null) return k; }
  return null;
}
/** 判定67 別名IDのうち最初に有効なものの表示用ID。無効な先行候補は次候補へ倒す。 */
export function firstIdValue(...vs: any[]): number | string | null {
  const k = firstIdKey(...vs);
  return k === null ? null : idValue(k);
}
/** 判定67 名前照合キー。NFKC（全角・半角ゆれ）と空白の連続・全角空白を寄せ、
 * 名前だけ明細・種類名・カテゴリ名の照合が表記ゆれで分裂しないようにする。
 * 大文字小文字は別商品の可能性があるため寄せない。表示名は元のまま使う。 */
export function nameKeyOf(s: string): string {
  return s.normalize("NFKC").replace(INVISIBLE_RE, "").replace(/[\s　]+/g, " ").trim(); // 判定68/70 ゼロ幅・異体字セレクタ・タグ文字で分裂させない
}
/** 表示用ID: 数値IDは数値、非数値IDは元の文字列、欠落は null。
 * #646 Number.isSafeInteger 範囲外の整数文字列は Number 化で丸めず文字列のまま返す
 * （先行ゼロは idKeyOf で除去済みのため "0009007199254740993"＝"9007199254740993"）。 */
export function idValue(v: any): number | string | null {
  const k = idKeyOf(v);
  if (k === null) return null;
  // 判定71 小数IDの正規キー（"1.5e0"等）は表示時に数値へ戻す
  // 判定77 "1e-400" のように Number 化で0に潰れる・溢れる場合は文字列キーのまま表示する
  if (/^-?\d(?:\.\d+)?e-?\d+$/.test(k)) { const d = Number(k); return Number.isFinite(d) && d !== 0 ? d : k; }
  if (!/^[+-]?\d+$/.test(k)) return k;
  const n = Number(k);
  return Number.isSafeInteger(n) ? n : k;
}
/** #655 点数（item_count）として有効な値: 0以上の整数のみ。負数・小数・非数値は null（不明）。 */
export function validItemCount(v: any): number | null {
  const n = validNum(v);
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
}
/** #609 公開判定は boolean true のみ。"false"/"true"/1 等は公開扱いしない。 */
export const isVisibleTrue = (i: any): boolean => i?.visible === true;
/** #618 顧客ハッシュキー: 文字列のみ・前後空白を除去。非文字列は識別不能。 */
export function customerHashKey(o: any): string | null {
  for (const raw of [o?.customer_id_hash, o?.customer_hash]) {
    // 判定75 全角英数字・記号のハッシュも半角へ寄せ、同一顧客を分裂させない
    // 判定77 ＋／＝等の全角記号も NFKC で寄せる
    const v = typeof raw === "string" ? raw.normalize("NFKC") : raw;
    // 判定67 内部空白・制御文字入りの値はハッシュとして扱わない
    // （プレースホルダや壊れた値で別顧客を合算・分裂させない）
    if (typeof v === "string" && v.trim() && !/[\s\u0000-\u001f\u007f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/u.test(v.trim())) {
      const t = v.trim().toLowerCase(); // 判定69 / 判定74 prehashの大文字小文字ゆれで同一顧客を分裂させない ゼロ幅入りハッシュは別顧客として分裂させず識別不能へ
      // 判定78 base64（+/）と base64url（-_）・末尾パディング（=）の有無/個数ゆれで
      // 同一ハッシュを分裂させない。base64字母だけの値に限って正規形へ寄せる
      // （内部の = や他記号を含む値は通常の文字列キーとしてそのまま扱う）。
      if (/^[a-z0-9+/\-_]+={0,}$/.test(t) && /[+/\-_=]/.test(t))
        return t.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
      return t;
    }
  }
  return null;
}
/** #618 メール正規化: 非文字列は null。NFKC・小文字化で表記ゆれを吸収する。
 * 判定66 "@" の無いプレースホルダ（"unknown" 等）を顧客識別子にせず、アドレス内部の
 * 空白を消して別アドレスへ合算しない（前後と @ 周辺の空白ゆれだけを吸収する）。 */
export function normalizeMail(v: any): string | null {
  if (typeof v !== "string") return null;
  // 判定69 ゼロ幅混入で同一顧客を分裂させない
  const s = v.normalize("NFKC").replace(INVISIBLE_RE, "").trim().replace(/[\s　]*@[\s　]*/g, "@").toLowerCase();
  // 判定67 ドメインにドットが無い・ドットが連続する・ラベルがハイフンで
  // 始まる/終わる等のアドレスとして成立しない値を顧客識別子にしない
  // （"a@b" "a@.com" ".a@example.com" "a@example..com" 等のプレースホルダ合算防止）
  const m = /^([^@\s　]+)@([^@\s　]+)$/.exec(s);
  if (!m) return null;
  const [, local, rawDomain] = m;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  // 判定71 末尾ドット付きドメイン（FQDN表記 a@example.com.）は同一アドレスとして寄せる
  const domain = rawDomain.endsWith(".") ? rawDomain.slice(0, -1) : rawDomain;
  const labels = domain.split(".");
  if (labels.length < 2) return null;
  if (labels.some((l) => !/^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(l))) return null;
  if (!/^\p{L}{2,}$/u.test(labels[labels.length - 1])) return null;
  // 判定70 国際化ドメインは punycode へ寄せて同一顧客にする（a@例え.jp と a@xn--r8jz45g.jp を分裂させない）
  let host = domain.replace(/\.+$/, "");
  try { host = new URL(`https://${host}`).hostname.replace(/\.+$/, "") || host; } catch { /* 検証済みラベルをそのまま使う */ }
  return `${local}@${host}`;
}

/** 判定77/78 配列要素の実質判定。{id:null,name:""} のような無効オブジェクト
 * だけの配列（variations/categories/images）でも後行の実要素を隠さない。
 * 要素の実質はキー別に判定する（mergeOrderDetail の無効配列判定と共用）。 */
export function isMeaningfulArrayElement(k: string, e: any, depth = 0): boolean {
  if (e === null || e === undefined) return false;
  if (typeof e === "string") return hasVisibleText(e);
  // 判定78 種類・カテゴリ・画像の要素はオブジェクト（または名前/URL文字列）
  // だけが実要素。数値・真偽値だけの要素で実要素を隠さない。
  if (["variations", "categories", "images", "img", "image", "image_urls", "image_url", "img_url"].includes(k)
    && (e === null || typeof e !== "object")) return false;
  if (typeof e === "number") return Number.isFinite(e);
  if (typeof e === "boolean") return true;
  if (Array.isArray(e)) return depth < 8 && e.some((x: any) => isMeaningfulArrayElement(k, x, depth + 1));
  if (typeof e !== "object") return false;
  if (k === "variations") return firstIdKey(e.id, e.variation_id) !== null
    || [e.name, e.variation_name, e.title].some(hasVisibleText)
    || [e.stock, e.price].some((x: any) => validNum(x) !== null)
    || codeTextOf(e.identifier, e.code, e.sku, e.barcode) !== "";
  if (k === "categories") return firstIdKey(e.id, e.category_id) !== null
    || [e.name, e.category_name].some(hasVisibleText);
  if (k === "images" || k === "img" || k === "image" || k === "image_urls" || k === "image_url" || k === "img_url")
    return firstIdKey(e.id, e.image_id, e.imageId) !== null
      || [e.url, e.src, e.href, e.image_url, e.img_url, e.image, e.img].some((x: any) =>
        hasVisibleText(x) || (x && typeof x === "object" && depth < 8 && isMeaningfulArrayElement(k, x, depth + 1)));
  return depth < 8 && Object.values(e).some((x: any) => isMeaningfulArrayElement(k, x, depth + 1));
}

/** 判定73/74 同一商品IDの重複行を計画系で二重計上しない。ID欠落行は個別に残し、
 * 先行行の名前・価格・在庫・コード・説明等の欠落・不可視のみ・無効値は
 * 後行の実値で補う（空の先行行が実値を隠して評価額0等にしない）。
 * 判定78 variations/categories/images は先行行だけを残さず和集合にする
 * （後行にだけある種類・カテゴリ・画像を捨てない。同一ID要素は後行の
 * 実値を優先し、後行が欠落・無効な項目は先行の実値を残す）。 */
export function dedupeItemsById(items: any[]): any[] {
  const seen = new Map<string, number>(); const out: any[] = [];
  const meaningfulElement = isMeaningfulArrayElement;
  const isMissing = (k: string, v: any): boolean =>
    v === null || v === undefined
    || (typeof v === "string" && !hasVisibleText(v))
    // 判定76 [null]/[""]/[{}] のような無効要素だけの配列で後行の実要素を隠さない
    || (Array.isArray(v) && !v.some((e: any) => meaningfulElement(k, e)))
    || (["price", "stock", "proper_price"].includes(k) && validNum(v) === null)
    || (k === "visible" && typeof v !== "boolean");
  const isReal = (k: string, v: any): boolean => !isMissing(k, v)
    && !(typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
  const UNION_KEYS = new Set(["variations", "categories", "images", "image_urls", "img"]);
  const urlOfElement = (e: any): string => {
    if (typeof e === "string") return e.replace(INVISIBLE_RE, "").trim();
    if (!e || typeof e !== "object") return "";
    for (const x of [e.url, e.src, e.href, e.image_url, e.img_url, e.image, e.img]) {
      if (hasVisibleText(x)) return x.replace(INVISIBLE_RE, "").trim();
      if (x && typeof x === "object") { const u = urlOfElement(x); if (u) return u; }
    }
    return "";
  };
  const elementKey = (k: string, e: any): string | null => {
    if (typeof e === "string") return hasVisibleText(e) ? `s:${nameKeyOf(e)}` : null;
    if (!e || typeof e !== "object" || Array.isArray(e)) return null;
    if (k === "variations") {
      const id = firstIdKey(e.id, e.variation_id);
      if (id !== null) return `id:${id}`;
      const nm = firstVisibleText(e.name, e.variation_name, e.title);
      if (nm) return `name:${nameKeyOf(nm)}`;
      const code = codeTextOf(e.identifier, e.code, e.sku, e.barcode);
      return code ? `code:${code}` : null;
    }
    if (k === "categories") {
      const id = firstIdKey(e.id, e.category_id);
      if (id !== null) return `id:${id}`;
      const nm = firstVisibleText(e.name, e.category_name);
      return nm ? `name:${nameKeyOf(nm)}` : null;
    }
    const id = firstIdKey(e.id, e.image_id, e.imageId);
    if (id !== null) return `id:${id}`;
    const url = urlOfElement(e);
    return url ? `url:${url}` : null;
  };
  // 同一ID要素同士のマージ。後行の実値を優先し、欠落・無効・空オブジェクト・
  // 無効要素だけの配列では先行の実値を消さない。ネストオブジェクトは再帰マージ。
  const mergeElement = (k: string, prev: any, next: any, depth = 0): any => {
    if (!prev || typeof prev !== "object" || Array.isArray(prev)
      || !next || typeof next !== "object" || Array.isArray(next)) return isReal(k, next) ? next : prev;
    const merged: any = { ...prev };
    for (const [kk, vv] of Object.entries(next)) {
      if (kk === "id" || kk === "variation_id" || kk === "category_id" || kk === "image_id" || kk === "imageId") {
        if (firstIdKey(merged[kk]) === null && firstIdKey(vv) !== null) merged[kk] = vv;
        continue;
      }
      if (Array.isArray(vv) && Array.isArray(merged[kk]) && UNION_KEYS.has(kk) && depth < 8) {
        merged[kk] = unionArrays(kk, merged[kk], vv, depth + 1);
        continue;
      }
      if (vv && typeof vv === "object" && !Array.isArray(vv)
        && merged[kk] && typeof merged[kk] === "object" && !Array.isArray(merged[kk]) && depth < 8) {
        merged[kk] = mergeElement(kk, merged[kk], vv, depth + 1);
        continue;
      }
      if (isReal(kk, vv)) merged[kk] = vv; // 判定78 後行実値優先
    }
    return merged;
  };
  const unionArrays = (k: string, a: any[], b: any[], depth = 0): any[] => {
    const aReal = a.filter((e: any) => meaningfulElement(k, e));
    const bReal = b.filter((e: any) => meaningfulElement(k, e));
    if (!aReal.length) return bReal.length ? [...b] : a;
    if (!bReal.length) return a;
    const outArr: any[] = []; const idxByKey = new Map<string, number>();
    for (const e of [...aReal, ...bReal]) {
      const key = elementKey(k, e);
      if (key === null) { outArr.push(e); continue; }
      const idx = idxByKey.get(key);
      if (idx === undefined) { idxByKey.set(key, outArr.length); outArr.push(e); continue; }
      outArr[idx] = depth < 8 ? mergeElement(k, outArr[idx], e, depth) : e;
    }
    return outArr;
  };
  for (const i of items) {
    const k = i && typeof i === "object" ? firstIdKey(i.id, i.item_id) : null; // 判定76 item_id別名の重複行も二重計上しない
    if (k === null) { out.push(i); continue; }
    const idx = seen.get(k);
    if (idx === undefined) { seen.set(k, out.length); out.push(i); continue; }
    if (!i || typeof i !== "object") continue;
    const prev = out[idx];
    const merged: any = { ...prev };
    for (const [kk, vv] of Object.entries(i)) {
      if (kk === "id" || kk === "item_id") continue; // 判定76
      // 判定78 種類・カテゴリ・画像は和集合（後行だけの要素を捨てない）
      if (UNION_KEYS.has(kk) && Array.isArray(vv) && Array.isArray(merged[kk])) {
        merged[kk] = unionArrays(kk, merged[kk], vv);
        continue;
      }
      if (isMissing(kk, merged[kk]) && isReal(kk, vv)) merged[kk] = vv;
    }
    // name/title の相互補完（片方だけ実名なら両方へ寄せる）
    const realName = firstVisibleText(merged.name, merged.title);
    if (realName) {
      if (!hasVisibleText(merged.name)) merged.name = realName;
      if (!hasVisibleText(merged.title)) merged.title = realName;
    }
    const realDetail = firstVisibleText(merged.detail, merged.description);
    if (realDetail && !hasVisibleText(merged.detail)) merged.detail = realDetail;
    out[idx] = merged;
  }
  return out;
}

/** 判定74 数値IDキーの大小比較。巨大整数は BigInt、小数・指数キーは
 * 符号→指数→仮数桁の順で比べ、Number 化の丸め・Infinity・辞書順で誤らない。 */
export function compareIdKeys(ka: string, kb: string): number {
  if (ka === kb) return 0;
  const intRe = /^-?\d+$/;
  if (intRe.test(ka) && intRe.test(kb)) {
    const a = BigInt(ka), b = BigInt(kb);
    return a < b ? -1 : 1;
  }
  const decRe = /^(-?)(\d)(?:\.(\d+))?e(-?\d+)$/;
  const ma = decRe.exec(ka), mb = decRe.exec(kb);
  const toDec = (k: string, m: RegExpExecArray | null) => {
    if (m) return { neg: m[1] === "-", exp: Number(m[4]), digits: m[2] + (m[3] ?? "") };
    if (intRe.test(k)) {
      const neg = k.startsWith("-");
      const digits = k.replace(/^-/, "").replace(/^0+(?=\d)/, "");
      return { neg: neg && digits !== "0", exp: digits.length - 1, digits };
    }
    return null;
  };
  const da = toDec(ka, ma), db = toDec(kb, mb);
  if (da && db) {
    if (da.neg !== db.neg) return da.neg ? -1 : 1;
    let cmp = 0;
    // 判定76 指数が巨大（Number化でInfinity）でも指数の桁文字列で大小を決める
    const expCmp = (x: string, y: string): number => {
      const px = /^([+-]?)(\d+)$/.exec(x)!, py = /^([+-]?)(\d+)$/.exec(y)!;
      const nx = px[1] === "-" && /[1-9]/.test(px[2]), ny = py[1] === "-" && /[1-9]/.test(py[2]);
      if (nx !== ny) return nx ? -1 : 1;
      const dx = px[2].replace(/^0+(?=\d)/, ""), dy = py[2].replace(/^0+(?=\d)/, "");
      const c = dx.length !== dy.length ? (dx.length < dy.length ? -1 : 1) : dx < dy ? -1 : dx > dy ? 1 : 0;
      return nx ? -c : c;
    };
    const ea = ma ? ma[4] : String(da.exp), eb = mb ? mb[4] : String(db.exp);
    if (expCmp(ea, eb) !== 0) cmp = expCmp(ea, eb);
    else {
      const len = Math.max(da.digits.length, db.digits.length);
      const pa = da.digits.padEnd(len, "0"), pb = db.digits.padEnd(len, "0");
      cmp = pa < pb ? -1 : pa > pb ? 1 : 0;
    }
    return da.neg ? -cmp : cmp;
  }
  return ka.localeCompare(kb);
}

/** 判定73/74 上位N件の同点時タイブレーク。入力順で残る行が変わらないよう
 * 商品ID（数値は数値順・巨大IDも正確に）→名前の順で決定的に並べる。 */
export function tieCmp(a: any, b: any): number {
  // 判定75 無効な item_id（不可視のみ等）で有効な id/category_id を塞がない
  const ka = firstIdKey(a?.item_id, a?.id, a?.category_id), kb = firstIdKey(b?.item_id, b?.id, b?.category_id);
  if (ka !== null && kb !== null && ka !== kb) return compareIdKeys(ka, kb);
  if ((ka === null) !== (kb === null)) return ka === null ? 1 : -1;
  const na = firstVisibleText(a?.name, a?.item_name, a?.title, a?.category_name); // 判定75 item_name/title行も名前で決定的に並べる
  const nb = firstVisibleText(b?.name, b?.item_name, b?.title, b?.category_name);
  return na.localeCompare(nb);
}

/** 判定73/74 合計・積の溢れ（Infinity→JSON null）防止。表現可能な最大値で飽和させる。
 * 集計の根源（加算・乗算のたび）に適用し、後段の平均・比率・差分も有限に保つ。 */
export const clampFinite = (n: number): number =>
  Number.isNaN(n) ? 0 : Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, n));
export const satAdd = (a: number, b: number): number => { const s = a + b; return Number.isFinite(s) ? s : clampFinite(clampFinite(a) + clampFinite(b)); };
export const satSub = (a: number, b: number): number => { const s = a - b; return Number.isFinite(s) ? s : clampFinite(clampFinite(a) - clampFinite(b)); };
export const satMul = (a: number, b: number): number => { const s = a * b; return Number.isFinite(s) ? s : clampFinite(clampFinite(a) * clampFinite(b)); };
/** 判定74 比率。巨大値同士でも最大値で割ってから割り、Infinity/Infinity=NaNにしない。 */
/** 判定74 小数第2位丸め。巨大値では n*100 の溢れを避け、そのまま飽和させる。 */
export const round2Finite = (n: number): number => {
  const c = clampFinite(n);
  return Math.abs(c) >= 1e15 ? c : Math.round(c * 100) / 100;
};
/** 判定77 補償付き加算（Neumaier）。最大絶対値で割ったうえで小さい順に足し、
 * 巨大値同士の相殺で小さい実値が消えないようにする（[1e308,1,-1e308] の合計1）。 */
function compensatedScaledSum(ps: number[], scale: number): number {
  const xs = ps.map((p) => clampFinite(p) / scale);
  if (xs.length <= 10000) xs.sort((a, b) => Math.abs(a) - Math.abs(b)); // 大量配列では補償のみで足りる（並び替え費用回避）
  let sum = 0, comp = 0;
  for (const x of xs) {
    const t = sum + x;
    comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
    sum = t;
  }
  return sum + comp;
}
/** 判定78 補償付き加算の合計。逐次 satAdd では [1e308,100,-1e308] の
 * 100 が巨大値相殺で消えて合計0になるため、最大絶対値で割って小さい順に
 * 補償付きで足し戻す。溢れる合計は表現可能な最大値で飽和させる。 */
export function sumFinite(ps: number[]): number {
  if (!ps.length) return 0;
  const scale = ps.reduce((m, p) => Math.max(m, Math.abs(clampFinite(p))), 0);
  if (!scale) return 0;
  return satMul(scale, compensatedScaledSum(ps, scale));
}
/** 判定74 合計同士の比率。両合計を最大絶対値で割ってから足し、合計溢れでNaN/誤比率にしない。 */
export function ratioOfSums(numerators: number[], denominators: number[]): number {
  const m = [...numerators, ...denominators].reduce((a, b) => Math.max(a, Math.abs(clampFinite(b))), 0);
  if (!m) return 0;
  const ns = compensatedScaledSum(numerators, m); // 判定77 相殺で分子の小さい実値を消さない
  const ds = compensatedScaledSum(denominators, m);
  return ds ? clampFinite(ns / ds) : 0;
}
export function ratioFinite(numerator: number, denominator: number): number {
  const n = clampFinite(numerator), d = clampFinite(denominator);
  if (!d) return 0;
  const m = Math.max(Math.abs(n), Math.abs(d));
  return m ? clampFinite((n / m) / (d / m)) : 0;
}

/** 判定69 標本拡大率。非有限・1未満は1に倒し、Infinityで集計値をnull化しない。 */
export const sampleScale = (scale: unknown): number =>
  typeof scale === "number" && Number.isFinite(scale) && scale > 1 ? scale : 1;

/** 判定70 ソート済み配列の中央値。(a+b)/2 の溢れ（1e308同士でInfinity→JSON null）を避ける。
 * 判定71 異符号の巨大値（-1e308 と 1e308）では差分が溢れるため符号で式を分ける。 */
export function medianSorted(ps: number[]): number {
  if (!ps.length) return 0;
  const mid = Math.floor(ps.length / 2);
  if (ps.length % 2) return ps[mid];
  const a = ps[mid - 1], b = ps[mid];
  return (a < 0) !== (b < 0) ? (a + b) / 2 : a + (b - a) / 2;
}
/** 判定70 平均。合計の溢れを避けるため逐次平均で計算する。
 * 判定71 異符号の巨大値では (p-m) が溢れるため、割ってから足し引きする。 */
export function meanOf(ps: number[]): number {
  // 判定74 最大絶対値で割ってから足す（合計溢れ回避と逐次平均の誤差蓄積回避）
  // 判定77 補償付き加算で巨大値相殺時に小さい実値を消さない
  if (!ps.length) return 0;
  const scale = ps.reduce((m, p) => Math.max(m, Math.abs(clampFinite(p))), 0);
  if (!scale) return 0;
  const scaled = compensatedScaledSum(ps, scale);
  return satMul(scale / ps.length, scaled);
}
