/** #488 商品画像形状の統一判定。一覧形状の img（文字列/オブジェクト）と
 * 詳細形状の images 配列、image_url/img_url/image_urls を同じ基準で数える。
 * 空文字・null・URLもIDも無い要素は画像として数えない。
 * 判定58: 全フィールドを合算し、同一URL・同一IDの重複は1枚として数える
 * （先に見つかったフィールドだけで打ち切らない）。
 * #851 IDがある要素は idKeyOf で正規化したIDを優先し、URLはIDが無い要素だけ数える
 * （同一IDでURLが違う／IDだけの要素とURL付き要素を二重に数えない）。 */
import { firstIdKey, hasVisibleText, INVISIBLE_RE } from "./values.js"; // 判定73
/** 判定69 画像URLの正規キー。スキーム・ホストの大小、既定ポート、%エンコードの
 * 16進大小・非予約文字エンコードゆれで同一画像を二重に数えない。
 * URLとして解釈できない文字列はそのまま（前後空白除去のみ）キーにする。 */
export function normalizeImageUrl(raw: string): string {
  const s = raw.trim();
  try {
    // 判定77 プロトコル相対URL（//host/...）は https として同一画像に寄せる
    const u = new URL(s.startsWith("//") ? `https:${s}` : s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return s;
    u.hash = "";
    // 判定73 クエリ順序だけ違う同一URLを二重に数えない
    if (u.search) { const ps = [...u.searchParams.entries()].sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));
      u.search = ps.length ? "?" + ps.map(([k, val]) => `${encodeURIComponent(k)}=${encodeURIComponent(val)}`).join("&") : ""; }
    // 非予約文字（A-Za-z0-9-._~）の%エンコードは復号し、残りは16進を大文字化
    const dec = (x: string) => x.replace(/%([0-9a-fA-F]{2})/g, (m, h) => {
      const ch = String.fromCharCode(parseInt(h, 16));
      return /[A-Za-z0-9\-._~]/.test(ch) ? ch : "%" + h.toUpperCase();
    });
    // 判定77 末尾ドット付きホスト（example.com.）は同一ホストとして寄せる
    const host = u.hostname.replace(/\.+$/, "") + (u.port ? `:${u.port}` : "");
    return `${u.protocol}//${host}${dec(u.pathname)}${u.search ? dec(u.search) : ""}`;
  } catch { return s; }
}
function collectImages(root: any, ids: Set<string>, idUrls: Set<string>, bareUrls: Set<string>): void {
  // 判定68 深いネスト配列でも再帰で落ちないよう明示スタックで走査する
  // 判定78 {id:1,image:{url}} のネストURLはそのIDの画像として数え、裸URLと
  // 二重に数えない。{image_url:{url}} のようなURL別名のネストも辿る。
  // 単数形キー（image/img/image_url等）のネストだけ親IDを引き継ぎ、
  // 複数形（images/image_urls）は別要素の集合として引き継がない。
  const stack: Array<{ v: any; ownerId: string | null }> = [{ v: root, ownerId: null }];
  const visited = new Set<any>(); // 判定73 循環ネストで止まらない
  while (stack.length) {
    const { v, ownerId } = stack.pop()!;
    if (v && typeof v === "object") { if (visited.has(v)) continue; visited.add(v); }
    if (typeof v === "string") {
      const s = v.replace(INVISIBLE_RE, "").trim(); // 判定73 不可視のみURLは画像でない・混入は除去
      if (s) (ownerId !== null ? idUrls : bareUrls).add(normalizeImageUrl(s));
      continue;
    }
    if (Array.isArray(v)) { for (const e of v) stack.push({ v: e, ownerId }); continue; }
    if (v && typeof v === "object") {
      const ownId = firstIdKey(v.id, v.image_id, v.imageId); // 判定68 image_id別名・無効idフォールバック
      const effectiveId = ownId ?? ownerId;
      if (ownId !== null) ids.add(ownId); // #851 ID優先
      const url = [v.url, v.src, v.href, v.image_url, v.img_url].find((x: any) => hasVisibleText(x)); // 判定73
      if (url) (effectiveId !== null ? idUrls : bareUrls).add(normalizeImageUrl(String(url).replace(INVISIBLE_RE, "")));
      // 判定73/75/78 {image:{url:...}} / {image:"https://..."} /
      // {image_url:{url:...}} / {url:{url:...}} のネスト形状も辿る
      for (const k of ["image", "img", "image_url", "img_url", "url", "src", "href"]) {
        const nv = v[k];
        if (typeof nv === "string") { if (k === "image" || k === "img") stack.push({ v: nv, ownerId: effectiveId }); }
        else if (nv && typeof nv === "object") stack.push({ v: nv, ownerId: effectiveId });
      }
      for (const k of ["images", "image_urls"]) {
        const nv = v[k];
        if (typeof nv === "string" || (nv && typeof nv === "object")) stack.push({ v: nv, ownerId: null });
      }
    }
  }
}
export function imageCount(item: any): number {
  const ids = new Set<string>(), idUrls = new Set<string>(), bareUrls = new Set<string>();
  for (const k of ["images", "img", "image_url", "img_url", "image_urls", "image"]) {
    collectImages(item?.[k], ids, idUrls, bareUrls);
  }
  // 判定67 ID付き要素のURLと同一の裸URL（img文字列等）は同じ1枚として数える
  return ids.size + [...bareUrls].filter((u) => !idUrls.has(u)).length;
}
export const hasImage = (item: any) => imageCount(item) > 0;
