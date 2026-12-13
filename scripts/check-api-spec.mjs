#!/usr/bin/env node
/**
 * β仕様追随チェック: 公式リファレンスのエンドポイント一覧と、
 * 実装済み一覧（docs/api-coverage.md の37件を正とする）の差分を報告する。
 *
 * 使い方: node scripts/check-api-spec.mjs
 * 環境変数: BASE_API_REFERENCE_URL（取得先の差し替え、検証用）
 * 終了コード: 0=差分なし / 1=差分あり / 2=取得・解析失敗（判定できていない）
 *
 * 検出できるのはメソッド/パスの増減のみ。パラメータ・レスポンス項目・
 * スコープの変更は検出できない（運用は docs/api-spec-tracking.md）。
 */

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

const url =
  process.env.BASE_API_REFERENCE_URL ||
  "https://apiv2.thebase.com/docs/reference/";

const PATTERN = /\b(GET|POST|PUT|DELETE|PATCH)\s+(\/api\/[A-Za-z0-9_{}./-]+)/g;

function normalize(method, path) {
  return `${method} ${path.replace(/\/+$/, "")}`;
}

async function main() {
  let html;
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "base-mcp-jp api-spec-check" },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      console.error(
        `取得失敗: ${url} が HTTP ${res.status} を返しました。差分の有無は判定できていません。`,
      );
      process.exit(2);
    }
    html = await res.text();
  } catch (err) {
    console.error(
      `取得失敗: ${url} へ接続できませんでした（${err?.message ?? err}）。差分の有無は判定できていません。`,
    );
    process.exit(2);
  }

  const official = new Set();
  for (const m of html.matchAll(PATTERN)) {
    official.add(normalize(m[1], m[2]));
  }

  if (official.size === 0) {
    console.error(
      `解析失敗: ${url} からエンドポイントを1件も抽出できませんでした。ページ構成が変わった可能性があります。差分の有無は判定できていません。`,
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
  console.log("\n対応手順は docs/api-spec-tracking.md を参照してください。");
  process.exit(1);
}

main();
