#!/usr/bin/env node
/**
 * 実API統合テスト（読み取りのみ・opt-in、#93）。
 * 使い方: BASE_ACCESS_TOKEN=... node scripts/integration-test.mjs
 * 書き込み・危険操作は一切行わない。個人情報は出力しない（件数と成否のみ）。
 * トークン未設定時は明示的に SKIP と表示して正常終了する（opt-inのため）。
 */
const token = process.env.BASE_ACCESS_TOKEN;
if (!token) {
  console.log("SKIP: BASE_ACCESS_TOKEN 未設定のため実API統合テストをスキップします（opt-in。実行するにはトークンを設定してください）。");
  process.exit(0);
}
const base = (process.env.BASE_API_BASE_URL ?? "https://apiv2.thebase.com").replace(/\/$/, "");
const TIMEOUT_MS = 30_000;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const checks = [
  {
    name: "GET /api/user", method: "GET", path: "/api/user",
    validate: (d) => isObject(d) && (isObject(d.shop) || isObject(d.user)),
    count: () => 1,
  },
  {
    name: "GET /api/items?limit=1", method: "GET", path: "/api/items?limit=1",
    validate: (d) => Array.isArray(d) || Array.isArray(d?.items),
    count: (d) => (Array.isArray(d) ? d.length : d.items.length),
  },
  {
    name: "GET /api/item_categories", method: "GET", path: "/api/item_categories",
    validate: (d) => Array.isArray(d) || Array.isArray(d?.categories) || Array.isArray(d?.item_categories),
    count: (d) => (Array.isArray(d) ? d.length : (d.categories ?? d.item_categories).length),
  },
  {
    // 注文一覧は POST /api/orders/search（GET /api/orders は存在しない）
    name: "POST /api/orders/search", method: "POST", path: "/api/orders/search",
    body: { limit: 1, page: 1, sort: "ordered_desc" },
    validate: (d) => isObject(d) && Array.isArray(d.orders),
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
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} 本文がJSONではありません ${Date.now() - t0}ms`);
      continue;
    }
    if (!res.ok) {
      failed++;
      console.log(`FAIL ${check.name} status=${res.status} ${Date.now() - t0}ms`);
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
