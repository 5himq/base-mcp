import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, mkdtempSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeBestSellers, analyzeCampaign, analyzeCategories, analyzeSeasonality, resolveSeasonalPeriod } from "../src/analysis.js";
import { normalizeOrder } from "../src/normalize.js";
import { imageCount, hasImage } from "../src/images.js";
import { priceChangeSimulator, stockAllocationPlan } from "../src/practical5.js";
import { demandForecastPlan, revenueConcentrationPlan, seasonalItemPlan } from "../src/practical8.js";
import { cohortRetentionPlan, freeShippingThresholdPlan } from "../src/practical7.js";
import { duplicateItems, fulfillmentAging } from "../src/insights2.js";
import { priceEndingAnalysis } from "../src/insights5.js";
import { buildDoctor, csvCell } from "../src/practical.js";
import { safeWritePlan } from "../src/practical3.js";
import { maskPersonalInfo } from "../src/masking.js";
import { maskPiiDeep } from "../src/pii.js";
import { scrubApiDetail, BaseClient } from "../src/client.js";
import { sendWebhook } from "../src/webhook.js";
import { startWebhookReceiver, summarizeEvent } from "../src/webhook-receiver.js";
import { defaultAuditLog } from "../src/dangerous.js";
import { createServer } from "../src/server.js";
import { createMockClient } from "../src/mock.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

async function connect(server: any) {
  const c = new Client({ name: "t", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), c.connect(b)]);
  return c;
}
const text = (r: any) => r.content[0].text as string;
const ENV_KEYS = ["BASE_MCP_PROFILES", "BASE_ACCESS_TOKEN", "BASE_MCP_TOKEN_SUB", "BASE_MCP_WEBHOOK_URL", "BASE_MCP_AUDIT_LOG", "BASE_MCP_MAX_WRITES_PER_SESSION", "BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"];
afterEach(() => { vi.unstubAllGlobals(); for (const k of ENV_KEYS) delete process.env[k]; });

describe("v0.0.47 候補479-521", () => {
  it("479 期間補完（省略・片側・月末クランプ）", () => {
    expect(resolveSeasonalPeriod(undefined, "2026-12-13")).toEqual({ from: "2026-09-13", to: "2026-12-13" });
    expect(resolveSeasonalPeriod({ to: "2026-05-31" }, "2026-12-13")).toEqual({ from: "2026-02-28", to: "2026-05-31" });
    expect(resolveSeasonalPeriod({ from: "2026-10-01" }, "2026-12-13")).toEqual({ from: "2026-10-01", to: "2026-12-13" });
    const o = [{ unique_key: "K", status: "ordered", ordered_at: "2026-12-07T01:00:00Z", amounts: { total: 700 } }] as any; // 月曜
    const r = analyzeSeasonality(o, { from: "2026-12-01", to: "2026-12-31" });
    expect(r.period).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(r.by_weekday["月"].occurrences).toBe(4);
    expect(r.by_weekday["月"].avg_sales_per_occurrence).toBe(175);
  });

  it("480 ゼロ月を直近完了月まで0埋めし未来ゼロ月は入れない", () => {
    const now = new Date(); const jst = new Date(now.getTime() + 9 * 3600000);
    const y = jst.getUTCFullYear(), m = jst.getUTCMonth() + 1;
    const prev = new Date(Date.UTC(y, m - 2, 10)); const prevKey = prev.toISOString().slice(0, 7);
    const old = new Date(Date.UTC(y, m - 5, 10)); // 4ヶ月前
    const o = [{ unique_key: "K", status: "ordered", ordered_at: old.toISOString(), amounts: { total: 30000 } }] as any;
    const r = analyzeSeasonality(o); // 省略時 直近3ヶ月〜当日
    expect(r.next_month_simple_estimate).toBe(0); // 直近3完了月はゼロ
    expect(r.note).toContain("売上ゼロの月も直近完了月まで");
    expect(prevKey).toBeTruthy();
    const past = analyzeSeasonality(
      [{ unique_key: "K", status: "ordered", ordered_at: "2025-01-10T00:00:00Z", amounts: { total: 30000 } }] as any,
      { from: "2025-01-01", to: "2025-03-31" });
    expect(past.next_month_simple_estimate).toBe(10000); // Jan 30000, Feb/Mar 0 の平均（未来月を入れない）
  });

  it("481 明細標本の絶対額拡大（5関数）", () => {
    const details = [{ status: "ordered", lines: [{ item_id: 1, title: "A", amount: 2, total: 2000 }] }] as any;
    const best = analyzeBestSellers(details, [{ id: 1, name: "A", visible: true, stock: 1 } as any], true, 4);
    expect(best.ranking[0]).toMatchObject({ quantity: 8, sales: 8000, orders: 4, quantity_sampled: 2, sales_sampled: 2000, sample_scale: 4 });
    const cats = analyzeCategories([{ id: 1, name: "A", visible: true, stock: 1, price: 1000, categories: [{ id: 9, name: "C" }] } as any], details, 4);
    expect(cats.categories[0]).toMatchObject({ sales: 8000, quantity: 8, sample_scale: 4 });
    const orders = [{ status: "ordered", ordered_at: "2026-12-01T00:00:00Z", items: [{ item_id: 1, quantity: 2, price: 1000 }] }];
    const sim = priceChangeSimulator([{ id: 1, name: "A", price: 1000 }], orders, 10, -1, 4);
    expect(sim.items[0]).toMatchObject({ sold_quantity: 8, sold_quantity_sampled: 2, sample_scale: 4, before_yen: 8000 });
    const rev = revenueConcentrationPlan([{ id: 1, name: "A" }], orders, 4);
    expect(rev.top_items[0]).toMatchObject({ sales_yen: 8000, sales_yen_sampled: 2000, sample_scale: 4 });
    const seasonal = seasonalItemPlan([{ id: 1, name: "A" }], [{ status: "ordered", ordered_at: "2026-12-01T00:00:00Z", items: [{ item_id: 1, quantity: 3, price: 1000 }] }], 4);
    expect(seasonal.items[0]).toMatchObject({ total_units: 12, total_units_sampled: 3 }); // 判定58 足切り3は実件数基準（拡大では通過しない）
  });

  it("482 item_id数値文字列の正規化", () => {
    const details = [{ status: "ordered", lines: [{ item_id: "0012", title: "A", amount: 1, total: 500 }] }] as any;
    const best = analyzeBestSellers(details, [{ id: 12, name: "A", visible: true, stock: 5 } as any]);
    expect(best.ranking[0].item_id).toBe(12);
    expect(best.dead_stock_count).toBe(0); // 数値IDと照合でき死に筋に入らない
    const n = normalizeOrder({ unique_key: "K", lines: [{ item_id: "0012", title: "A", price: "500", amount: "2" }] });
    expect(n.lines[0].item_id).toBe(12); expect(n.items[0].item_id).toBe(12);
  });

  it("483 coupon/coin数値文字列とdaily-report売上数値化", () => {
    const r = analyzeCampaign([{ status: "ordered", amounts: { total: "10000", coupon_discount: { amount: "500" }, coin_discount: { amount: "200" } } }] as any);
    expect(r.total_sales).toBe(10000);
    expect(r.coupon).toMatchObject({ orders: 1, discount_amount: 500 });
    expect(r.coin).toMatchObject({ orders: 1, discount_amount: 200 });
    const n = normalizeOrder({ unique_key: "K", amounts: { coupon_discount: { amount: "500" }, coin_discount: { amount: "200" } } });
    expect(n.amounts.coupon_discount.amount).toBe(500);
    expect(n.amounts.coin_discount.amount).toBe(200);
    const script = readFileSync(new URL("../scripts/daily-report.mjs", import.meta.url), "utf8");
    expect(script).toContain("totalMissing"); // #599 total欠落を0円に混ぜず開示する形へ変更
  });

  it("484 空文字フォールバックとitem_count保持", () => {
    const n = normalizeOrder({ unique_key: "K", ordered_at: "", created_at: "2026-12-01T00:00:00Z", total: "", amounts: { total: 3000 }, item_count: 7, items: [], lines: [] });
    expect(n.ordered_at).toBe("2026-12-01T00:00:00Z");
    expect(n.total).toBe(3000);
    expect(n.item_count).toBe(7); // 明細未取得では保持
    const n2 = normalizeOrder({ unique_key: "K", item_count: 7, items: [{ item_id: 1, name: "", title: "題", quantity: 2 }] });
    expect(n2.items[0].name).toBe("題");
    expect(n2.item_count).toBe(2); // 明細がある場合は実数
  });

  it("485 在庫割当は種類指定注文を優先する", () => {
    const items = [{ id: 1, name: "A", stock: 1, variations: [{ name: "赤", stock: 1 }] }];
    const orders = [
      { unique_key: "OLD", status: "ordered", ordered_at: "2026-12-01T00:00:00Z", items: [{ item_id: 1, quantity: 1 }] }, // 種類未指定が先
      { unique_key: "NEW", status: "ordered", ordered_at: "2026-12-02T00:00:00Z", items: [{ item_id: 1, quantity: 1, variation_name: "赤" }] },
    ];
    const r = stockAllocationPlan(items, orders);
    const byKey = Object.fromEntries(r.allocations.map((a: any) => [a.order_key, a]));
    expect(byKey.NEW.allocated).toBe(1); // 種類指定が優先
    expect(byKey.OLD.allocated).toBe(0);
    expect(r.allocations[0].order_key).toBe("OLD"); // 出力順は元の注文順
  });

  it("486 需要予測は価格0・欠落商品も対象", () => {
    const today = new Date().toISOString();
    const orders = [{ status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: 30 }, { item_id: 2, quantity: 30 }] }];
    const r = demandForecastPlan([{ id: 1, name: "無料", price: 0, stock: 0 }, { id: 2, name: "価格なし", stock: 0 }], orders);
    expect(r.items.map((i: any) => i.item_id).sort()).toEqual([1, 2]);
  });

  it("487 fulfillment_aging JST日付差・未来0丸め", () => {
    const now = new Date("2026-12-13T16:00:00Z"); // JST 2026-12-14 01:00
    const r = fulfillmentAging([
      { unique_key: "A", status: "ordered", ordered_at: "2026-12-13T14:30:00Z" }, // JST 12/13 23:30 → 1日
      { unique_key: "B", status: "ordered", ordered_at: "2026-12-20T00:00:00Z" }, // 未来 → 0
      { unique_key: "C", status: "ordered", ordered_at: "invalid" },
    ], now);
    const byKey = Object.fromEntries(r.oldest.map((o) => [o.unique_key, o.age_days]));
    expect(byKey).toEqual({ A: 1, B: 0 });
  });

  it("488 img形状の画像判定統一", () => {
    expect(hasImage({ img: "https://example.com/a.jpg" })).toBe(true);
    expect(hasImage({ img: { url: "https://example.com/a.jpg" } })).toBe(true);
    expect(hasImage({ img: [{ id: 3 }] })).toBe(true);
    expect(imageCount({ images: [{ url: "a" }, { url: "" }, null, { id: 2 }] })).toBe(2);
    expect(hasImage({ img: "", images: [] })).toBe(false);
    expect(hasImage({ image_url: "  " })).toBe(false);
  });

  it("489 price_ending/free_shipping/cohort/duplicate", () => {
    const pe = priceEndingAnalysis([{ id: 1, price: 100 }, { id: 2, price: 0 }, { id: 3 }] as any);
    expect(pe).toMatchObject({ scanned: 3, priced: 1 });
    const fs = freeShippingThresholdPlan([
      { status: "ordered", subtotal: 0 }, { status: "ordered", subtotal: "2000" },
      { status: "ordered", total: 9999 }, // 小計欠落は合計で代用しない
    ]);
    expect(fs.orders).toBe(2); expect(fs.excluded_missing_subtotal).toBe(1);
    const cohort = cohortRetentionPlan([{ status: "ordered", ordered_at: "2026-11-01T00:00:00Z", customer_id_hash: "h1" }]);
    expect(cohort.left_truncation_possible).toBe(true);
    expect(cohort.note).toContain("左打ち切り");
    const dup = duplicateItems([{ id: 1, name: "  " }, { id: 2, name: "!!!" }, { id: 3, name: "同じ" }, { id: 4, name: "同じ" }] as any);
    expect(dup.duplicate_groups).toBe(1);
  });

  it("490 webhook部分送信を記録する", async () => {
    process.env.BASE_MCP_WEBHOOK_URL = "https://discord.com/api/webhooks/123/abc";
    let calls = 0;
    const fetchFn = async () => { calls++; return calls === 1 ? new Response("{}", { status: 200 }) : new Response("{}", { status: 400 }); };
    const long = "あ".repeat(2500); // discord上限1900で2分割
    await expect(sendWebhook(long, fetchFn as any)).rejects.toThrow(/1件は送信済み/);
    try { await sendWebhook(long, (async () => { throw new Error("down"); }) as any); } catch (e: any) {
      expect(e.partialSent).toBe(0);
    }
  });

  it("491 キャンセル/発送済み注文への個人情報・金額更新ブロック", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE = "1";
    const mock: any = createMockClient();
    const origGet = mock.get.bind(mock);
    mock.get = async (path: string, ...rest: any[]) => {
      if (path.includes("/api/orders/")) return { order: { unique_key: "K1", status: "dispatched", dispatched_at: "2026-12-10T00:00:00Z", lines: [{ id: 1 }], amounts: { total: 1000 } } };
      return origGet(path, ...rest);
    };
    const c = await connect(createServer(mock));
    const r1: any = await c.callTool({ name: "update_order_customer_email", arguments: { unique_key: "K1", mail_address: "a@example.com" } });
    expect(r1.isError).toBe(true); expect(text(r1)).toContain("発送済み注文のため");
    const r2: any = await c.callTool({ name: "update_order_amounts", arguments: { unique_key: "K1", lines: [{ id: 1, price: 1000, amount: 1, shipping_fee: 0, options: [] }], shipping_lines: [], amounts: { shipping_fee: 0, coupon_discount: { amount: 0 }, adjustment: { amount: 0 } } } });
    expect(r2.isError).toBe(true); expect(text(r2)).toContain("発送済み注文のため");
  });

  it("492 default解決失敗時は読み取りも止め、切替で復旧", async () => {
    process.env.BASE_MCP_PROFILES = "default=BASE_MCP_TOKEN_MISSING_X,sub=BASE_ACCESS_TOKEN";
    process.env.BASE_ACCESS_TOKEN = "dummy-token-value";
    const c = await connect(createServer(createMockClient() as any, { clientFactory: () => createMockClient() as any }));
    const blocked: any = await c.callTool({ name: "get_shop", arguments: {} });
    expect(blocked.isError).toBe(true); expect(text(blocked)).toContain("読み取りも停止");
    const allowed: any = await c.callTool({ name: "list_shop_profiles", arguments: {} });
    expect(allowed.isError).not.toBe(true);
    const switched: any = await c.callTool({ name: "switch_shop_profile", arguments: { profile: "sub", confirm: true } });
    expect(switched.isError).not.toBe(true);
    const after: any = await c.callTool({ name: "get_shop", arguments: {} });
    expect(after.isError).not.toBe(true);
    const tools = await c.listTools();
    expect(tools.tools.length).toBe(138); // 新規ツールなし
  });

  it("493 CSVゼロ幅数式迂回を防ぐ", () => {
    expect(csvCell("\u200b=cmd")).toContain("'"); // ゼロ幅前置
    expect(csvCell("\ufeff+cmd")).toContain("'");
    expect(csvCell("＝cmd")).toContain("'"); // 全角
    expect(csvCell(-5)).not.toContain("'"); // 負数は数式化防止の対象外
    expect(csvCell("通常の商品名")).toContain("通常の商品名");
  });

  it("494 billing/contact_info/gift_recipient/zip表記マスキング", () => {
    const masked: any = maskPersonalInfo({
      billing: "東京都千代田区1-1", contact_info: "山田太郎", gift_recipient: { name: "佐藤花子", zipcode: "100-0001" },
      customer_zip_code: "100-0001", post_code: "100-0001", billing_status: "paid", name: "商品名",
    });
    expect(masked.billing).not.toContain("東京都");
    expect(masked.contact_info).not.toContain("山田");
    expect(JSON.stringify(masked.gift_recipient)).not.toContain("佐藤");
    expect(masked.customer_zip_code).not.toContain("0001");
    expect(masked.post_code).toBe("100-****"); // 前3桁のみ残す既存方式で後半を伏せる
    expect(masked.billing_status).toBe("paid"); // 状態系は伏せない
    expect(masked.name).toBe("商品名");
    const deep: any = maskPiiDeep({ contact_info: "山田太郎", zip_code_1: "100" });
    expect(deep.contact_info).not.toContain("山田");
    expect(String(deep.zip_code_1)).not.toContain("100");
  });

  it("495 API detail個人情報伏せ強化", () => {
    const s = scrubApiDetail("name: 山田太郎, address=東京都千代田区1-1, tel: 090-1234-5678, 〒100-0001, mail taro@example.com");
    expect(s).not.toContain("山田太郎"); expect(s).not.toContain("東京都");
    expect(s).not.toContain("090"); expect(s).not.toContain("100-0001"); expect(s).not.toContain("taro@");
  });

  it("496 webhook受信id/type伏せとContent-Type厳密化", async () => {
    const s = summarizeEvent({ id: "山田太郎", type: "taro@example.com" });
    expect(s.type).toBe("unknown");
    expect(s.id).not.toContain("山田");
    expect(s.id).toContain("sha256:");
    const ok = summarizeEvent({ id: "evt-1", type: "order.created" });
    expect(ok).toMatchObject({ type: "order.created", id: "order.created:evt-1" });
    const recv = await startWebhookReceiver({ port: 0, allowUnauthenticated: true });
    try {
      const bad = await fetch(`http://127.0.0.1:${recv.port()}/webhook`, { method: "POST", headers: { "content-type": "application/jsonx" }, body: "{}" });
      expect(bad.status).toBe(415);
      const badCharset = await fetch(`http://127.0.0.1:${recv.port()}/webhook`, { method: "POST", headers: { "content-type": "application/json; charset=shift_jis" }, body: "{}" });
      expect(badCharset.status).toBe(415);
      const good = await fetch(`http://127.0.0.1:${recv.port()}/webhook`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ type: "order", id: "1" }) });
      expect(good.status).toBe(200);
    } finally { await recv.close(); }
  });

  it("497 doctor不正設定検出", () => {
    const codes = (env: any) => buildDoctor(env).findings.map((f) => f.code);
    expect(codes({ BASE_MCP_PROFILES: "main" })).toContain("profiles_invalid");
    expect(codes({ BASE_MCP_PROFILES: "main=BASE_MCP_TOKEN_MAIN", BASE_ACCESS_TOKEN: "dummy-token-value" })).toContain("profile_token_missing");
    expect(codes({ BASE_ACCESS_TOKEN: "dummy-token-value", BASE_MCP_WEBHOOK_URL: "https://discord.com.evil.example/api/webhooks/1/x" })).toContain("webhook_url_invalid");
    expect(codes({ BASE_ACCESS_TOKEN: "dummy-token-value", BASE_API_BASE_URL: "https://apiv2.thebase.com/evil?x=1" })).toContain("base_url_invalid");
    expect(codes({ BASE_ACCESS_TOKEN: "dummy-token-value", BASE_MCP_WEBHOOK_SECRET: "  " })).toContain("webhook_secret_empty");
    expect(codes({ BASE_ACCESS_TOKEN: "dummy-token-value", BASE_MCP_AUDIT_LOG: "/nonexistent-dir-497/audit.log" })).toContain("audit_log_dir_missing");
  });

  it("498 監査ファイル0600とtoken file権限警告", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-498-"));
    const audit = join(dir, "audit.log");
    process.env.BASE_MCP_AUDIT_LOG = audit;
    defaultAuditLog({ ts: new Date().toISOString(), tool: "delete_item", group: "delete", target_id: "1", result: "executed", profile: "default" } as any);
    if (process.platform !== "win32") expect(statSync(audit).mode & 0o077).toBe(0);
    const tokenFile = join(dir, "token.txt");
    writeFileSync(tokenFile, "dummy-token-value\n"); chmodSync(tokenFile, 0o644);
    const codes = buildDoctor({ BASE_ACCESS_TOKEN: "dummy-token-value", BASE_ACCESS_TOKEN_FILE: tokenFile }).findings.map((f) => f.code);
    if (process.platform !== "win32") expect(codes).toContain("token_file_permissions");
  });

  it("499 エラー応答サイズ上限", async () => {
    const huge = JSON.stringify({ detail: "x".repeat(200_000) });
    const client = new BaseClient({ token: "dummy-token-value", minIntervalMs: 0, maxRetries: 0,
      fetchFn: (async () => new Response(huge, { status: 400, headers: { "content-type": "application/json" } })) as any });
    await expect((client as any).get("/api/items")).rejects.toThrow();
    try { await (client as any).get("/api/items"); } catch (e: any) { expect(e.message.length).toBeLessThan(500); }
  });

  it("502 safe_write_plan switch/clear_cache分類", () => {
    const r: any = safeWritePlan(["switch_shop_profile", "clear_cache"]);
    const rows = r.operations ?? r.plans ?? r;
    const byOp = Object.fromEntries(rows.map((x: any) => [x.operation, x]));
    expect(byOp.switch_shop_profile.risk).toBe("profile_switch");
    expect(byOp.clear_cache.risk).toBe("local_cache");
    expect(byOp.clear_cache.dry_run_first).toBe(false);
  });

  it("504-521 文書・表記（check-docs検査対象の実物確認）", () => {
    const root = new URL("../", import.meta.url);
    const read = (f: string) => readFileSync(new URL(f, root), "utf8");
    expect(read("README.md")).toContain("| `readonly` | 100 | 100 | 8 | 3＋テンプレート1 | 読み取り専用のみ。まず安全に試す");
    expect(read("README.md")).toContain("MCPに対応したAIならどれでも");
    expect(read("README.md")).toContain("docs/webhook-receiver.md");
    expect(read("index.html")).toContain('hreflang="x-default"');
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.version).toBe("0.0.76");
    expect(pkg.keywords).not.toContain("claude"); expect(pkg.keywords).not.toContain("cursor");
    const serverJson = JSON.parse(read("server.json"));
    const tok = serverJson.packages[0].environmentVariables.find((e: any) => e.name === "BASE_ACCESS_TOKEN");
    expect(tok.isRequired).toBe(true); // #711
    expect(JSON.parse(read("manifest.json")).user_config.base_access_token.required).toBe(true);
    expect(read("scripts/check-docs.mjs")).toContain("表の列数");
    expect(read("CHANGELOG.md")).toContain("## 0.0.46 (2026-12-13)");
  });
});
