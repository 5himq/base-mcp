#!/usr/bin/env node
/**
 * β仕様追随チェック: 公式リファレンスのエンドポイント一覧と、
 * 実装済み一覧（docs/api-coverage.md の37件を正とする）の差分を報告する。
 *
 * 使い方: node scripts/check-api-spec.mjs
 * 環境変数: BASE_API_REFERENCE_URL（取得先の差し替え、検証用。公式ホストとlocalhost／127.0.0.1のみ許可。
 * リダイレクトは許可ホスト内だけ最大3回まで追随し、許可外へは逃げない）
 * 終了コード: 0=差分なし / 1=差分あり / 2=取得・解析失敗（判定できていない）
 *
 * 検出できるのはメソッド/パスの増減のみ。パラメータ・レスポンス項目・
 * スコープの変更は検出できない。
 */
// 引数は取らない。未知の引数を黙って無視して取得へ進まない（判定61）。
if (process.argv.length > 2) {
  console.error("使い方: node scripts/check-api-spec.mjs（引数はありません）");
  process.exit(2);
}

// 実装済みエンドポイント一覧（正: docs/api-coverage.md、v0.0.6で37件中37件）
// 公式に増減があったら、実装とあわせて本一覧と api-coverage.md を更新すること。
const IMPLEMENTED = [
  "DELETE /api/item_categories/{id}",
  "DELETE /api/item_categories/{id}/items/{item_id}",
  "DELETE /api/items/{id}",
  "DELETE /api/items/{id}/images/{image_id}",
  "DELETE /api/items/{id}/variations/{variation_id}",
  "GET /api/delivery_companies",
  "GET /api/item_categories",
  "GET /api/item_categories/{id}",
  "GET /api/items",
  "GET /api/items/{id}",
  "GET /api/items/{id}/images",
  "GET /api/items/{id}/variations",
  "GET /api/orders/{unique_key}",
  "GET /api/user",
  "POST /api/files",
  "POST /api/item_categories",
  "POST /api/item_categories/{id}",
  "POST /api/items",
  "POST /api/items/{id}",
  "POST /api/items/{id}/images",
  "POST /api/items/{id}/variations",
  "POST /api/items/{id}/variations/{variation_id}",
  "POST /api/orders/search",
  "POST /api/orders/{unique_key}/cancel",
  "POST /api/orders/{unique_key}/dispatch",
  "PUT /api/item_categories/{id}/items/{item_id}",
  "PUT /api/item_categories/{id}/list_order",
  "PUT /api/items/{id}/images",
  "PUT /api/items/{id}/list_order",
  "PUT /api/items/{id}/stock",
  "PUT /api/items/{id}/variations",
  "PUT /api/items/{id}/visibility",
  "PUT /api/orders/{unique_key}",
  "PUT /api/orders/{unique_key}/customer",
  "PUT /api/orders/{unique_key}/delivery",
  "PUT /api/orders/{unique_key}/shipping",
  "PUT /api/orders/{unique_key}/shop_memo",
];

// 判定70: 設定済みだが空文字／空白だけの場合は、未設定として公式
// リファレンスへ黙って倒さない（差し替え意図の設定ミスを隠すため）。
if (process.env.BASE_API_REFERENCE_URL !== undefined
  && process.env.BASE_API_REFERENCE_URL.trim() === "") {
  console.error("取得失敗: BASE_API_REFERENCE_URL が空文字です。差し替える場合はURLを設定し、公式リファレンスを使う場合は環境変数自体を外してください。差分の有無は判定できていません。");
  process.exit(2);
}
const rawUrl =
  process.env.BASE_API_REFERENCE_URL ||
  "https://apiv2.thebase.com/docs/reference/";
// 判定63: 差し替え先を公式ホストとローカル検証だけに制限する。userinfo・
// クエリ・フラグメントは秘密の混入と表示漏れを防ぐため拒否し、エラー表示も
// origin+pathnameだけにする。リダイレクトで許可外へ逃げないよう手動扱い。
// 判定73: リダイレクト先も同じ許可条件で1ホップずつ検証する。
// 公式リファレンスが同一ホスト内で移転しても週次チェックが
// 「取得失敗」のまま固定化しないようにしつつ、許可外ホスト・
// userinfo・クエリ付き先へは追随しない。
const allowedUrl = (parsedUrl) => {
  const localHost = parsedUrl.hostname === "localhost" || parsedUrl.hostname === "127.0.0.1";
  const officialHost = parsedUrl.protocol === "https:" && parsedUrl.hostname === "apiv2.thebase.com"
    && (parsedUrl.port === "" || parsedUrl.port === "443"); // 公式ホストはポートなし／443のみ（判定68）
  return (officialHost || (localHost && (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:")))
    && !parsedUrl.username && !parsedUrl.password && !parsedUrl.search && !parsedUrl.hash;
};
let parsedUrl;
try { parsedUrl = new URL(rawUrl); } catch { console.error("取得失敗: BASE_API_REFERENCE_URL がURLとして不正です。差分の有無は判定できていません。"); process.exit(2); }
if (!allowedUrl(parsedUrl)) {
  console.error("取得失敗: BASE_API_REFERENCE_URL は公式ホスト（https://apiv2.thebase.com、ポートなし／443のみ）かlocalhost／127.0.0.1だけを指定でき、userinfo・クエリ・フラグメントは使えません。差分の有無は判定できていません。");
  process.exit(2);
}
let url = parsedUrl.origin + parsedUrl.pathname;

// 判定72: HEAD/OPTIONS/TRACE の追加も検出する（GET等だけだと新メソッドの増減を見落とす）
// 判定76: 参照ページの表記ゆれ（メソッドとパスが別タグ・&nbsp;区切り・
// 完全URL表記）でも抽出できるよう、正規化してから照合する。
const PATTERN = /\b(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE)\s+(?:https?:\/\/[^\s/]+)?(\/api\/[A-Za-z0-9_{}./:~%-]+)/gi;
const decodeEntities = (s) => s
  .replace(/&#x([0-9a-fA-F]+);/g, (whole, h) => {
    const n = Number.parseInt(h, 16);
    return n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  })
  .replace(/&#(\d+);/g, (whole, d) => {
    const n = Number(d);
    return n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  })
  .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
  .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"');
// 判定78: hidden属性・aria-hidden="true"・styleのdisplay:none／
// visibility:hidden が付いた要素（とその子孫）は表示されないため
// 数えない。タグ走査で非表示の深さを追い、表示部分だけを残す。
const stripHiddenElements = (html) => {
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr",
    "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const isHiddenTag = (attrText) =>
    /(?:^|\s)hidden(?:\s|=|\/|$)/i.test(attrText)
    || /aria-hidden\s*=\s*["']?true["']?(?:\s|\/|$)/i.test(attrText)
    || /style\s*=\s*(?:"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"]*"|'[^']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^']*'|[^\s>]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^\s>]*)/i.test(attrText);
  let out = "", hiddenDepth = 0;
  const tagRe = /<\/?([A-Za-z][A-Za-z0-9-]*)\b([^>]*)>/g;
  let last = 0;
  for (const m of html.matchAll(tagRe)) {
    if (hiddenDepth === 0) out += html.slice(last, m.index);
    const isClose = m[0].startsWith("</");
    const tag = m[1].toLowerCase();
    const selfClosing = /\/\s*$/.test(m[2]) || voidTags.has(tag);
    if (!isClose && !selfClosing) {
      if (hiddenDepth > 0 || isHiddenTag(m[2])) hiddenDepth++;
      else out += m[0];
    } else if (isClose && hiddenDepth > 0) {
      hiddenDepth--;
    } else if (hiddenDepth === 0) out += m[0];
    last = m.index + m[0].length;
  }
  if (hiddenDepth === 0) out += html.slice(last);
  return out;
};
const extractEndpoints = (html) => {
  // 判定77 #1639: template／noscript／HTMLコメント内は表示されない
  // 旧一覧・雛形であり得るため数えない（入れ子templateにも備え反復除去）。
  // 判定78: script/styleの閉じタグ空白（</script >等）にも対応する。
  let stripped = html.replace(/<!--[\s\S]*?-->/g, " ");
  for (let prev = ""; prev !== stripped;) {
    prev = stripped;
    stripped = stripped
      .replace(/<template\b[\s\S]*?<\/template\s*>/gi, " ")
      .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, " ")
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ");
  }
  stripped = stripHiddenElements(stripped);
  const text = decodeEntities(stripped.replace(/<[^>]+>/g, " "));
  const found = new Set();
  for (const m of text.matchAll(PATTERN)) found.add(normalize(m[1].toUpperCase(), m[2]));
  return found;
};

function normalize(method, path) {
  // 文末の句読点・コロンをパスの一部と誤認しない（判定78）。
  // %7B%7D符号化されたプレースホルダ（%7Bid%7D等）は {id} と同一視する。
  const decoded = path.replace(/%7b/gi, "{").replace(/%7d/gi, "}");
  return `${method} ${decoded.replace(/[.\/,;:]+$/, "")}`;
}

async function main() {
  let html;
  try {
    const signal = AbortSignal.timeout(30000); // 全ホップ合計の上限
    let res;
    for (let hop = 0; ; hop++) {
      res = await fetch(url, {
        headers: { "user-agent": "base-mcp-jp api-spec-check" },
        signal,
        redirect: "manual",
      });
      if (![301, 302, 303, 307, 308].includes(res.status)) break;
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (hop >= 3 || !location) {
        console.error(`取得失敗: ${url} のリダイレクトが多すぎるか、遷移先がありません。差分の有無は判定できていません。`);
        process.exit(2);
      }
      let next;
      try { next = new URL(location, url); } catch {
        console.error("取得失敗: リダイレクト先がURLとして不正です。差分の有無は判定できていません。");
        process.exit(2);
      }
      if (!allowedUrl(next)) {
        // 遷移先URL自体は表示しない（userinfo・クエリの漏れ防止）
        console.error("取得失敗: 許可されていないリダイレクト先へは追随しません（公式ホスト／localhost／127.0.0.1のみ、userinfo・クエリ・フラグメント不可）。差分の有無は判定できていません。");
        process.exit(2);
      }
      url = next.origin + next.pathname;
    }
    if (!res.ok) {
      console.error(
        `取得失敗: ${url} が HTTP ${res.status} を返しました。差分の有無は判定できていません。`,
      );
      process.exit(2);
    }
    // 応答サイズ上限は本文を全量読む前に効かせる（content-length無しの
    // chunked応答でも、上限を超えた時点で読み取りを打ち切る）。
    if (Number(res.headers.get("content-length") ?? 0) > 20_000_000) {
      console.error(`解析失敗: ${url} の応答が大きすぎます。差分の有無は判定できていません。`);
      process.exit(2);
    }
    const chunks = []; let total = 0;
    if (res.body) { const reader = res.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > 20_000_000) {
          await reader.cancel().catch(() => {});
          console.error(`解析失敗: ${url} の応答が大きすぎます。差分の有無は判定できていません。`);
          process.exit(2);
        }
        chunks.push(value); } }
    const merged = new Uint8Array(total); let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
    html = new TextDecoder().decode(merged);
  } catch (err) {
    console.error(
      `取得失敗: ${url} へ接続できませんでした（${err?.message ?? err}）。差分の有無は判定できていません。`,
    );
    process.exit(2);
  }

  const official = extractEndpoints(html);

  // 判定77 #1639: 実装済みの半数未満しか抽出できない場合は、公式の
  // 大量削除ではなくページ構成変更による解析失敗として扱う（終了コード2）。
  if (official.size < Math.ceil(IMPLEMENTED.length / 2)) {
    console.error(
      `解析失敗: ${url} から抽出できたエンドポイントが${official.size}件で、実装済み一覧（${IMPLEMENTED.length}件）の半数未満です。ページ構成が変わった可能性があります。差分の有無は判定できていません。`,
    );
    process.exit(2);
  }

  const implemented = new Set(IMPLEMENTED);
  const added = [...official].filter((e) => !implemented.has(e)).sort();
  const removed = [...implemented].filter((e) => !official.has(e)).sort();

  console.log(`公式リファレンス: ${official.size}件 / 実装済み一覧: ${implemented.size}件`);
  if (added.length === 0 && removed.length === 0) {
    console.log("差分なし: 公式エンドポイントと実装済み一覧が一致しています。");
    process.exit(0);
  }
  if (added.length > 0) {
    console.log(`\n公式にのみ存在（新規追加の候補）: ${added.length}件`);
    for (const e of added) console.log(`  + ${e}`);
  }
  if (removed.length > 0) {
    console.log(`\n実装済み一覧にのみ存在（公式からの削除・パス変更の候補）: ${removed.length}件`);
    for (const e of removed) console.log(`  - ${e}`);
  }
  console.log("\n公式リファレンスの変更内容を確認し、実装と docs/api-coverage.md を更新してください。");
  process.exit(1);
}

main();
