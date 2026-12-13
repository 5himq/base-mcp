#!/usr/bin/env node
/** 実API統合テスト（読み取りのみ・opt-in）。BASE_ACCESS_TOKEN が必要。
 * 使い方: BASE_ACCESS_TOKEN=... node scripts/integration-test.mjs
 * 書き込み・危険操作は一切行わない。個人情報は出力しない（件数と成否のみ）。 */
const token = process.env.BASE_ACCESS_TOKEN;
if (!token) { console.error("BASE_ACCESS_TOKEN 未設定のためスキップ（実API統合テストはopt-in）"); process.exit(0); }
const base = (process.env.BASE_API_BASE_URL ?? "https://apiv2.thebase.com").replace(/\/$/, "");
const checks = ["/api/user", "/api/items?limit=1", "/api/item_categories", "/api/orders?limit=1"];
let failed = 0;
for (const path of checks) {
  const t0 = Date.now();
  try {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    const ok = res.ok;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${path} status=${res.status} ${Date.now() - t0}ms`);
  } catch (e) { failed++; console.log(`FAIL ${path} ${e.message}`); }
}
process.exit(failed ? 1 : 0);
