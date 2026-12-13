#!/usr/bin/env node
/**
 * 定期レポート（cron / タスクスケジューラ / GitHub Actions 用）。
 * 環境変数: BASE_ACCESS_TOKEN（必須）、BASE_MCP_WEBHOOK_URL（通知先、任意）
 * 使い方: node scripts/daily-report.mjs [--dry-run] [--days 7]
 * 個人情報は出力・通知しません。トークンの値は表示しません。
 */
const token = process.env.BASE_ACCESS_TOKEN;
const args=process.argv.slice(2);
if(args.includes("--help")||args.includes("-h")){console.log("使い方: node scripts/daily-report.mjs [--dry-run] [--days 7]");process.exit(0);}
let days=7,dryRun=false;
for(let i=0;i<args.length;i++){const a=args[i];
 if(a==="--dry-run")dryRun=true;
 else if(a==="--days"||a.startsWith("--days=")){const v=a==="--days"?args[++i]:a.slice(7); if(!/^\d+$/.test(v??"")||Number(v)<1||Number(v)>365){console.error("--days は1〜365の整数で指定してください。");process.exit(1);} days=Number(v);}
 else{console.error(`未知の引数です: ${a}`);process.exit(1);}}
if (!token && !dryRun) {
  console.error("BASE_ACCESS_TOKEN が未設定です。");
  process.exit(1);
}
const to = new Date();
const from = new Date(to.getTime() - (days - 1) * 86400000);
const fmt = (d) => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo"}).format(d); // JST

async function api(path, body) {
  const res = await fetch(`https://apiv2.thebase.com${path}`, { signal: AbortSignal.timeout(15000),
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`BASE API ${res.status}: ${path}`);
  return res.json();
}

let text;
if (dryRun && !token) {
  text = `売上レポート（dry-run見本）: 直近${days}日 ${fmt(from)}〜${fmt(to)}\n実データ取得には BASE_ACCESS_TOKEN が必要です。`;
} else {
  const data = await api("/api/orders/search", { ordered_from_date: fmt(from), ordered_to_date: fmt(to), limit: 200, page: 1, sort: "ordered_desc" });
  const orders = (data.orders ?? []).filter((o) => o.status !== "cancelled");
  const sales = orders.reduce((a, o) => a + (o.amounts?.total ?? 0), 0);
  const undispatched = orders.filter((o) => ["ordered","unpaid","unshippable","shipping"].includes(o.status) && !o.delivery?.dispatched_at).length;
  const items = await api("/api/items?limit=100&offset=0");
  const low = (Array.isArray(items) ? items : []).filter((i) => (i.stock ?? 0) <= 5).length;
  text = `売上レポート（直近${days}日）: ${sales.toLocaleString("ja-JP")}円 / ${orders.length}件${data.pagination?.has_next ? "（途中集計：200件上限）" : ""}\n未発送: ${undispatched}件 / 在庫僅少（先頭100商品）: ${low}件`;
}
console.log(text);
const webhook = process.env.BASE_MCP_WEBHOOK_URL;
if (webhook && !dryRun) {
  const isDiscord = ["discord.com","discordapp.com"].includes(new URL(webhook).hostname);
  const res = await fetch(webhook, { signal: AbortSignal.timeout(10000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(isDiscord ? { content: text } : { text }),
  });
  if (!res.ok) throw new Error(`Webhook送信失敗: ${res.status}`);
  console.log("Webhookへ通知しました。");
}
