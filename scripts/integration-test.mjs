#!/usr/bin/env node
/**
 * 実API統合テスト（読み取りのみ・opt-in、#93）。
 * 使い方（トークンの値がシェル履歴に残らない渡し方。コマンド行へ
 * BASE_ACCESS_TOKEN=<値> と直書きしないでください）:
 *   read -r -s BASE_ACCESS_TOKEN   # 入力は画面に表示されません
 *   export BASE_ACCESS_TOKEN
 *   node scripts/integration-test.mjs
 *   unset BASE_ACCESS_TOKEN
 * 読み取りスコープだけのトークンを使ってください。
 * 書き込み・危険操作は一切行わない。個人情報は出力しない（件数と成否のみ）。
 * トークン未設定時は明示的に SKIP と表示して正常終了する（opt-inのため）。
 * 送信先（BASE_API_BASE_URL）は公式ホスト https://apiv2.thebase.com
 * （ポートなし／443のみ）と localhost／127.0.0.1（ローカル確認用）だけを
 * 許可し、それ以外はトークンを送らずにエラー終了する（終了コード2）。
 */
// 引数は取らない。--dry-run 等の未知の引数を黙って無視して実APIへ進まない（判定61）。
if (process.argv.length > 2) {
  console.error("使い方: node scripts/integration-test.mjs（引数はありません。トークンは送信していません）");
  process.exit(2);
}
const token = process.env.BASE_ACCESS_TOKEN?.trim();
if (!token) {
  console.log("SKIP: BASE_ACCESS_TOKEN 未設定のため実API統合テストをスキップします（opt-in。実行するにはトークンを設定してください）。");
  process.exit(0);
}
const base = (process.env.BASE_API_BASE_URL ?? "https://apiv2.thebase.com").replace(/\/+$/, "");
{
  let u;
  try {
    u = new URL(base);
  } catch {
    console.error("BASE_API_BASE_URL がURLとして不正です。トークンは送信していません。");
    process.exit(2);
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  const official = u.protocol === "https:" && u.hostname === "apiv2.thebase.com"
    && (u.port === "" || u.port === "443");
  if (u.username || u.password || u.search || u.hash
      || (u.pathname !== "/" && u.pathname !== "")
      || !(official || (local && (u.protocol === "http:" || u.protocol === "https:")))) {
    console.error("BASE_API_BASE_URL は https://apiv2.thebase.com（ポートなし／443のみ）か localhost／127.0.0.1 のみ許可します。トークンは送信していません。");
    process.exit(2);
  }
}
const TIMEOUT_MS = 30_000;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// 判定76: 空オブジェクトや非オブジェクト行（[123]・[null]）でも
// PASS していた。接続確認として最低限の識別フィールドまで見る
// （値は表示しない）。
// 判定78: 識別子は文字列（空白のみは不可）か有限の数値だけを合格とする。
// オブジェクト・配列・真偽値の識別子は形式異常として落とす。
const isIdentifier = (v) =>
  (typeof v === "string" && v.trim() !== "")
  || (typeof v === "number" && Number.isFinite(v));
const hasAny = (v, keys) => isObject(v)
  && keys.some((k) => isIdentifier(v[k]));
const rowsOk = (rows, keys) => Array.isArray(rows) && rows.every((r) => hasAny(r, keys));
const checks = [
  {
    name: "GET /api/user", method: "GET", path: "/api/user",
    validate: (d) => isObject(d)
      && (hasAny(d.shop, ["name", "url", "id"]) || hasAny(d.user, ["id", "email"])),
    count: () => 1,
  },
  {
    name: "GET /api/items?limit=1", method: "GET", path: "/api/items?limit=1",
    validate: (d) => rowsOk(Array.isArray(d) ? d : d?.items, ["id", "name"]),
    count: (d) => (Array.isArray(d) ? d.length : d.items.length),
  },
  {
    name: "GET /api/item_categories", method: "GET", path: "/api/item_categories",
    validate: (d) => rowsOk(Array.isArray(d) ? d
      : (Array.isArray(d?.categories) ? d.categories : d?.item_categories), ["id", "name"]),
    // 判定69: categories が配列でない値（{}等）でも item_categories 側で
    // 合格する形があるため、件数は実際に配列だった側から数える
    // （旧形は count=undefined と表示されていた）。
    count: (d) => (Array.isArray(d) ? d.length
      : (Array.isArray(d.categories) ? d.categories : d.item_categories).length),
  },
  {
    // 注文一覧は POST /api/orders/search（GET /api/orders は存在しない）
    name: "POST /api/orders/search", method: "POST", path: "/api/orders/search",
    body: { limit: 1, page: 1, sort: "ordered_desc" },
    validate: (d) => isObject(d) && rowsOk(d.orders, ["unique_key", "status", "id"]),
    count: (d) => d.orders.length,
  },
];

let failed = 0;
for (const check of checks) {
  const t0 = Date.now();
  try {
    const res = await fetch(base + check.path, {
      method: check.method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(check.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(check.body ? { body: JSON.stringify(check.body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 判定61: 非200は本文形式より先にstatusで切り分け、応答サイズにも上限を付ける
    // （daily-report と同じ上限。本文は表示しない）。
    if (!res.ok) {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} ${Date.now() - t0}ms`);
      continue;
    }
    // 上限は本文を全量読む前に効かせる（chunked応答でも上限超過で打ち切る）。
    let text = null;
    if (Number(res.headers.get("content-length") ?? 0) <= 20_000_000) {
      const chunks = []; let total = 0; let tooLarge = false;
      if (res.body) { const reader = res.body.getReader();
        for (;;) { const { done, value } = await reader.read(); if (done) break;
          total += value.byteLength;
          if (total > 20_000_000) { tooLarge = true; await reader.cancel().catch(() => {}); break; }
          chunks.push(value); } }
      if (!tooLarge) {
        const merged = new Uint8Array(total); let off = 0;
        for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
        text = new TextDecoder().decode(merged);
      }
    }
    if (text === null) {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} 応答が大きすぎます ${Date.now() - t0}ms`);
      continue;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} 本文がJSONではありません ${Date.now() - t0}ms`);
      continue;
    }
    if (!check.validate(data)) {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} 本文の形式が想定と異なります ${Date.now() - t0}ms`);
      continue;
    }
    console.log(`PASS ${check.name} status=${res.status} count=${check.count(data)} ${Date.now() - t0}ms`);
  } catch (e) {
    failed++;
    const reason = e.name === "TimeoutError" || e.name === "AbortError"
      ? `タイムアウト（${TIMEOUT_MS / 1000}秒）`
      : e.message;
    console.log(`FAIL ${check.name} ${reason} ${Date.now() - t0}ms`);
  }
}
process.exit(failed ? 1 : 0);
