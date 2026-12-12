import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { createMockFetch, type MockCall } from "./mock.js";

const calls: MockCall[] = [];
let mcp: Client;

beforeAll(async () => {
  const baseClient = new BaseClient({
    token: "test-token-not-a-real-secret",
    baseUrl: "https://mock.invalid",
    fetchFn: createMockFetch(calls),
    minIntervalMs: 0,
    sleepFn: async () => {},
  });
  const server = createServer(baseClient);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  mcp = new Client({ name: "test-client", version: "0.0.0" });
  await mcp.connect(clientTransport);
});

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const res = await mcp.callTool({ name, arguments: args });
  const text = (res.content as Array<{ type: string; text: string }>)[0].text;
  return { isError: res.isError ?? false, text, data: res.isError ? null : JSON.parse(text) };
}

describe("ツール一覧", () => {
  it("読み取り専用7ツールが日本語説明付きで登録されている", async () => {
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["best_sellers", "campaign_report", "category_insights", "competitor_price_check", "create_category", "create_item_draft",
        "customer_insights", "get_category", "get_item", "get_order", "get_shop", "list_categories", "list_delivery_companies",
        "list_item_images", "list_item_variations", "list_items", "low_stock_items", "multi_shop_summary", "notify_daily_sales",
        "notify_low_stock", "notify_undispatched", "sales_report", "sales_summary", "search_orders", "seasonal_forecast",
        "set_shop_memo", "shop_insights", "suggest_item_copy", "suggest_price", "update_item", "update_stock",
        "add_item_image", "add_item_to_category", "add_variation", "bulk_create_item_drafts", "bulk_update_stock",
        "create_upload_url", "reorder_category", "reorder_item", "reorder_item_images", "reorder_variations",
        "update_category", "update_variation"].sort(),
    );
    for (const t of tools) {
      expect(t.description).toMatch(/[ぁ-んァ-ヶ一-龠]/);
      if (!["notify_low_stock", "notify_undispatched", "notify_daily_sales", "create_item_draft", "update_stock", "update_item", "create_category", "set_shop_memo", "add_item_image", "add_item_to_category", "add_variation", "bulk_create_item_drafts", "bulk_update_stock", "create_upload_url", "reorder_category", "reorder_item", "reorder_item_images", "reorder_variations", "update_category", "update_variation"].includes(t.name)) expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });
});

describe("get_shop", () => {
  it("ショップ情報を取得し、Bearer認証ヘッダーを送る", async () => {
    const { data } = await callTool("get_shop");
    expect(data.shop.name).toBe("テストショップ");
    const call = calls.find((c) => c.url.endsWith("/api/user"));
    expect(call?.authorization).toBe("Bearer test-token-not-a-real-secret");
  });
});

describe("list_items / get_item / list_categories", () => {
  it("商品一覧を取得できる", async () => {
    const { data } = await callTool("list_items");
    expect(data).toHaveLength(3);
  });

  it("visible=true で公開中のみに絞れる", async () => {
    const { data } = await callTool("list_items", { visible: true });
    expect(data).toHaveLength(2);
    expect(data.every((i: { visible: boolean }) => i.visible)).toBe(true);
  });

  it("商品詳細を取得できる", async () => {
    const { data } = await callTool("get_item", { item_id: 101 });
    expect(data.name).toBe("アクリルスタンド");
    expect(data.variations).toHaveLength(2);
  });

  it("存在しない商品は日本語エラーになる", async () => {
    const { isError, text } = await callTool("get_item", { item_id: 999 });
    expect(isError).toBe(true);
    expect(text).toContain("見つかりませんでした");
  });

  it("カテゴリ一覧を取得できる", async () => {
    const { data } = await callTool("list_categories");
    expect(data.map((c: { name: string }) => c.name)).toEqual(["グッズ", "書籍"]);
  });
});

describe("search_orders（マスキング）", () => {
  it("既定では注文者情報がマスキングされる", async () => {
    const { data, text } = await callTool("search_orders");
    const customer = data.orders[0].customer;
    expect(customer.mail_address).toBe("t***@example.com");
    expect(customer.name.last).toBe("山***");
    expect(customer.address.address).toBe("***");
    expect(customer.address.tel).toBe("***-****-5678");
    expect(text).not.toContain("taro@example.com");
    expect(text).not.toContain("千代田区千代田");
    expect(text).not.toContain("ギフト包装希望");
  });

  it("環境変数許可時のみそのまま返す", async () => {
    process.env.BASE_MCP_UNMASK = "1";
    const { data } = await callTool("search_orders", { include_personal_info: true });
    delete process.env.BASE_MCP_UNMASK;
    expect(data.orders[0].customer.mail_address).toBe("taro@example.com");
  });
});

describe("sales_summary（ローカル集計）", () => {
  it("売上・件数・未発送・日別（JST）を集計できる", async () => {
    const { data } = await callTool("sales_summary");
    const s = data.summary;
    expect(s.order_count).toBe(2); // キャンセル1件を除外
    expect(s.cancelled_count).toBe(1);
    expect(s.total_sales).toBe(4300);
    expect(s.subtotal_sales).toBe(3800);
    expect(s.average_order_value).toBe(2150);
    expect(s.total_items).toBe(3);
    expect(s.undispatched_count).toBe(1);
    expect(s.undispatched_keys).toEqual(["ORDER001"]);
    // ORDER001 は UTC 2026-12-10T15:30 → JST 2026-12-11
    expect(s.by_date["2026-12-11"]).toEqual({ sales: 3500, orders: 1 });
    expect(s.by_date["2026-12-10"]).toEqual({ sales: 800, orders: 1 });
    expect(s.by_payment_method).toEqual({ creditcard: 1, paypay: 1 });
  });
});

describe("low_stock_items（在庫僅少抽出）", () => {
  it("しきい値以下の商品・種類を抽出し、売り切れを数える", async () => {
    const { data } = await callTool("low_stock_items", { threshold: 5 });
    expect(data.scanned_items).toBe(3);
    // A柄0 / B柄3 / 旧グッズ2 の3件
    expect(data.low_stock_count).toBe(3);
    expect(data.sold_out_count).toBe(1);
    expect(data.items[0]).toMatchObject({ item_id: 101, variation_name: "A柄", stock: 0 });
  });

  it("include_hidden=false で非公開商品を除外できる", async () => {
    const { data } = await callTool("low_stock_items", { threshold: 5, include_hidden: false });
    expect(data.low_stock_count).toBe(2);
  });
});

describe("shop_insights（分析提案）", () => {
  it("改善提案を日本語で返す", async () => {
    const { data } = await callTool("shop_insights");
    expect(data.item_count).toBe(3);
    expect(data.hidden_count).toBe(1);
    expect(data.sales.undispatched_count).toBe(1);
    expect(data.recommendations.join(" ")).toContain("未発送");
  });
});

describe("create_item_draft（非公開固定）", () => {
  it("confirmなしはdry-runで作成しない", async () => {
    const before = calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).length;
    const { data } = await callTool("create_item_draft", { name: "新商品", price: 1200 });
    expect(data.dry_run).toBe(true);
    expect(data.payload.visible).toBe(false);
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).length).toBe(before);
  });
  it("書き込み無効時はconfirmでも作成しない", async () => {
    delete process.env.BASE_MCP_ENABLE_WRITE;
    const { isError, text } = await callTool("create_item_draft", { name: "新商品", price: 1200, confirm: true });
    expect(isError).toBe(true);
    expect(text).toContain("BASE_MCP_ENABLE_WRITE");
  });
  it("有効化時は非公開で作成する", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const { data } = await callTool("create_item_draft", { name: "新商品", price: 1200, stock: 5, confirm: true });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect(data.created_visible).toBe(false);
    expect(data.item.visible).toBe(false);
    const call = calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).at(-1);
    expect((call?.body as { visible: boolean }).visible).toBe(false);
  });
});

describe("compact（出力軽量化）", () => {
  it("list_items compactは重いフィールドを落とす", async () => {
    const { data, text } = await callTool("list_items", { compact: true });
    expect(data[0].detail).toBeUndefined();
    expect(data[0].variations).toBeUndefined();
    expect(data[0].variations_count).toBe(2);
    expect(text).not.toContain("\n  ");
  });
});

describe("notify_undispatched / notify_daily_sales（dry-run）", () => {
  it("未発送通知本文に個人情報を含めない", async () => {
    const { data, text } = await callTool("notify_undispatched", { dry_run: true });
    expect(data.count).toBe(1);
    expect(data.text).toContain("ORDER001");
    expect(text).not.toContain("taro@example.com");
    expect(text).not.toContain("山田");
  });
  it("売上通知本文を生成する", async () => {
    const { data } = await callTool("notify_daily_sales", { dry_run: true });
    expect(data.summary.total_sales).toBe(4300);
    expect(data.text).toContain("4,300円");
  });
  it("Webhook未設定時は日本語エラー", async () => {
    delete process.env.BASE_MCP_WEBHOOK_URL;
    const { isError, text } = await callTool("notify_undispatched", {});
    expect(isError).toBe(true);
    expect(text).toContain("BASE_MCP_WEBHOOK_URL");
  });
});

describe("suggest_item_copy / suggest_price", () => {
  it("説明下書きは事実だけから組み立てる", async () => {
    const { data } = await callTool("suggest_item_copy", {
      name: "アクリルスタンド", features: ["高さ10cm", "両面印刷"], target: "推し活", tone: "creator", price: 1500,
    });
    expect(data.title_candidates.length).toBe(3);
    expect(data.description_draft).toContain("高さ10cm");
    expect(data.description_draft).toContain("※要記入");
  });
  it("item_id指定で不足を指摘する", async () => {
    const { data } = await callTool("suggest_item_copy", { item_id: 102 });
    expect(data.issues.join(" ")).toContain("説明文が空");
    expect(data.issues.join(" ")).toContain("画像がありません");
  });
  it("価格候補と利益率を計算する", async () => {
    const { data } = await callTool("suggest_price", {
      cost: 500, shipping_cost: 200, fee_rate_percent: 10, target_margin_percent: 30,
      competitor_prices: [1200, 1500, 1800], desired_price: 1500,
    });
    expect(data.break_even_price).toBe(778);
    expect(data.candidates.length).toBeGreaterThan(0);
    expect(data.competitor_stats.median).toBe(1500);
    expect(data.desired_price_evaluation.margin_yen).toBe(650);
  });
  it("手数料+利益率100%以上はエラー", async () => {
    const { isError } = await callTool("suggest_price", { cost: 500, fee_rate_percent: 60, target_margin_percent: 50 });
    expect(isError).toBe(true);
  });
});

describe("customer_insights（ハッシュ化）", () => {
  it("生の個人情報を返さない", async () => {
    const { data, text } = await callTool("customer_insights");
    expect(data.unique_customers).toBe(2);
    expect(data.repeat_customers).toBe(0);
    expect(text).not.toContain("@example");
    expect(text).not.toContain("山田");
  });
});

describe("multi_shop_summary", () => {
  it("未設定時は既定1店舗を集計する", async () => {
    delete process.env.BASE_MCP_SHOPS;
    const { data } = await callTool("multi_shop_summary");
    expect(data.shop_count).toBe(1);
    expect(data.totals.total_sales).toBe(4300);
    expect(data.shops[0].shop_name).toBe("テストショップ");
  });
  it("トークン未設定の店舗はエラーになる", async () => {
    process.env.BASE_MCP_SHOPS = "sub";
    delete process.env.BASE_MCP_TOKEN_SUB;
    const { isError, text } = await callTool("multi_shop_summary");
    delete process.env.BASE_MCP_SHOPS;
    expect(isError).toBe(true);
    expect(text).toContain("BASE_MCP_TOKEN_SUB");
  });
});

describe("v0.4.0 読み取り系API追加", () => {
  it("注文詳細はマスキングされる", async () => {
    const { data, text } = await callTool("get_order", { unique_key: "ORDER001" });
    expect(data.lines[0].title).toBe("アクリルスタンド");
    expect(text).not.toContain("taro@example.com");
  });
  it("画像・種類・カテゴリ・配送業者を取得できる", async () => {
    expect((await callTool("list_item_images", { item_id: 101 })).data).toEqual([]);
    expect((await callTool("list_item_variations", { item_id: 101 })).data).toHaveLength(2);
    expect((await callTool("get_category", { category_id: 11 })).data.name).toBe("グッズ");
    expect((await callTool("list_delivery_companies")).data[0].name).toBe("テスト配送");
  });
});

describe("v0.4.0 安全な書き込み", () => {
  it("update_stockはconfirmなしでdry-run、無効時はエラー、有効時は実行", async () => {
    expect((await callTool("update_stock", { item_id: 102, count: 40 })).data.dry_run).toBe(true);
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect((await callTool("update_stock", { item_id: 102, count: 40, confirm: true })).isError).toBe(true);
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const { data } = await callTool("update_stock", { item_id: 102, count: 40, confirm: true });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect(data.result.count).toBe(40);
  });
  it("update_item / create_category / set_shop_memo はdry-run既定", async () => {
    expect((await callTool("update_item", { item_id: 102, price: 900 })).data.warning).toContain("セール");
    expect((await callTool("create_category", { name: "新カテゴリ" })).data.dry_run).toBe(true);
    expect((await callTool("set_shop_memo", { unique_key: "ORDER001", text: "要確認" })).data.dry_run).toBe(true);
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    expect((await callTool("set_shop_memo", { unique_key: "ORDER001", text: "要確認", confirm: true })).data.result.text).toBe("要確認");
    delete process.env.BASE_MCP_ENABLE_WRITE;
  });
});

describe("v0.4.0 分析・レポート", () => {
  it("売れ筋と死に筋候補を集計する", async () => {
    const { data } = await callTool("best_sellers", { max_order_details: 10 });
    expect(data.ranking[0]).toMatchObject({ item_id: 101, quantity: 2, sales: 3000 });
    expect(data.dead_stock_candidates.map((i: { item_id: number }) => i.item_id)).not.toContain(101);
  });
  it("カテゴリ別分析（明細あり）", async () => {
    const { data } = await callTool("category_insights", { max_order_details: 10 });
    const goods = data.categories.find((c: { category_name: string }) => c.category_name === "グッズ");
    expect(goods.sales).toBe(3000);
  });
  it("キャンペーン・季節・レポート", async () => {
    const campaign = (await callTool("campaign_report")).data;
    expect(campaign.coupon.orders).toBe(1);
    expect(campaign.by_referrer_domain["example.jp"].orders).toBe(1);
    const season = (await callTool("seasonal_forecast")).data;
    expect(season.by_month["2026-12"].sales).toBe(4300);
    const report = (await callTool("sales_report", { format: "markdown" })).data;
    expect(report.report).toContain("# 売上レポート");
    const csv = (await callTool("sales_report", { format: "csv" })).data;
    expect(csv.report).toContain("date,sales,orders");
  });
  it("競合価格ポジション", async () => {
    const { data } = await callTool("competitor_price_check", { item_id: 101, competitor_prices: [1200, 1500, 1800] });
    expect(data.position).toBe("中央値と同額");
  });
});

describe("v0.5.0 種類・画像・カテゴリ・一括", () => {
  it("全てdry-run既定で、confirm時は無効ゲート、環境変数有効時は実行", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["add_variation", { item_id: 101, name: "C柄" }],
      ["update_variation", { item_id: 101, variation_id: 1001, name: "A柄改" }],
      ["reorder_variations", { item_id: 101, variation_ids: [1002, 1001] }],
      ["create_upload_url", { content_type: "image/png" }],
      ["add_item_image", { item_id: 101, file_id: "file-abc" }],
      ["reorder_item_images", { item_id: 101, image_ids: [501] }],
      ["update_category", { category_id: 11, name: "グッズ改" }],
      ["add_item_to_category", { category_id: 11, item_id: 102 }],
      ["reorder_item", { item_id: 102, move_to: "first" }],
      ["reorder_category", { category_id: 12, move_to: "before", neighbor_category_id: 11 }],
      ["bulk_update_stock", { entries: [{ item_id: 102, count: 40 }, { item_id: 103, count: 1 }] }],
      ["bulk_create_item_drafts", { items: [{ name: "下書き1", price: 500 }, { name: "下書き2", price: 800 }] }],
    ];
    delete process.env.BASE_MCP_ENABLE_WRITE;
    for (const [name, args] of cases) {
      expect((await callTool(name, args)).data.dry_run, name).toBe(true);
      expect((await callTool(name, { ...args, confirm: true })).isError, name).toBe(true);
    }
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    for (const [name, args] of cases) {
      const r = await callTool(name, { ...args, confirm: true });
      expect(r.isError, name + " " + r.text).toBe(false);
      expect(r.data.dry_run, name).toBe(false);
    }
    delete process.env.BASE_MCP_ENABLE_WRITE;
  });
  it("一括は成否件数を返し、下書きは非公開固定", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const bulk = await callTool("bulk_create_item_drafts", { items: [{ name: "一括下書き", price: 100 }], confirm: true });
    expect(bulk.data.succeeded).toBe(1);
    const stock = await callTool("bulk_update_stock", { entries: [{ item_id: 102, count: 9 }], confirm: true });
    expect(stock.data.succeeded).toBe(1);
    delete process.env.BASE_MCP_ENABLE_WRITE;
  });
  it("並び替えの重複・基準必須・自分基準を拒否", async () => {
    expect((await callTool("reorder_variations", { item_id: 101, variation_ids: [1001, 1001] })).isError).toBe(true);
    expect((await callTool("reorder_item_images", { item_id: 101, image_ids: [1, 1] })).isError).toBe(true);
    expect((await callTool("reorder_item", { item_id: 102, move_to: "before" })).isError).toBe(true);
    expect((await callTool("reorder_item", { item_id: 102, move_to: "after", neighbor_item_id: 102 })).isError).toBe(true);
    expect((await callTool("reorder_category", { category_id: 11, move_to: "before", neighbor_category_id: 11 })).isError).toBe(true);
    expect((await callTool("update_variation", { item_id: 101, variation_id: 1001 })).isError).toBe(true);
  });
});
