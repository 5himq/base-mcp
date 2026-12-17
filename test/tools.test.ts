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
        "update_category", "update_variation", "delete_item", "set_item_visibility", "delete_category", "delete_variation",
        "delete_item_image", "remove_item_from_category", "dispatch_order", "cancel_order", "update_order_amounts",
        "update_order_customer_email", "update_order_shipping_address", "update_order_delivery_datetime",
        "setup_diagnosis", "dormant_customers", "draft_sns_post", "bulk_add_item_images",
        "list_shop_profiles", "switch_shop_profile", "recommend_tools", "server_metrics", "shop_overview","item_data_quality","inventory_valuation","duplicate_items","price_distribution","fulfillment_aging","search_items_local","variation_imbalance","stock_concentration","description_length_distribution","order_value_distribution","shipping_fee_analysis","order_item_count_distribution","order_status_breakdown","cancellation_analysis","item_visibility_summary","image_coverage","title_length_distribution","variation_coverage","stock_level_distribution","price_ending_analysis","shipping_by_subtotal_band","inventory_by_visibility","variation_stock_distribution","title_keyword_frequency","export_catalog","validate_item_csv","clear_cache","clone_item_draft","adjust_stock","import_item_csv_drafts","diff_catalog_preview","picking_list","reorder_suggestions","slow_moving_items","export_orders_masked","bulk_price_adjust_preview","item_health_check","duplicate_variation_names","stocktake_sheet","duplicate_identifiers","uncategorized_items","price_outliers","variation_stock_gaps","safe_write_plan","sold_out_visible_items",
      "launch_readiness_checklist",
      "markdown_clearance_plan",
      "operations_calendar_plan",
      "repeat_interval_plan",
      "shipping_capacity_plan",
      "zero_price_items","empty_categories","variation_price_spread","hidden_with_stock","dispatch_checklist","packing_slips_masked","sales_goal_gap","price_change_simulator","stock_allocation_plan","catalog_backup_manifest","item_copy_fix_preview","bundle_candidate_plan","campaign_roi_plan","free_shipping_threshold_plan","assortment_gap_plan","inventory_turnover_plan","cohort_retention_plan","work_queue_plan","demand_forecast_plan","price_ladder_plan","customer_ltv_plan","seasonal_item_plan","revenue_concentration_plan","fulfillment_sla_plan",].sort(),
    );
    for (const t of tools) {
      expect(t.description).toMatch(/[ぁ-んァ-ヶ一-龠]/);
      if (!["notify_low_stock", "notify_undispatched", "notify_daily_sales", "create_item_draft", "update_stock", "update_item", "create_category", "set_shop_memo", "add_item_image", "add_item_to_category", "add_variation", "bulk_create_item_drafts", "bulk_update_stock", "create_upload_url", "reorder_category", "reorder_item", "reorder_item_images", "reorder_variations", "update_category", "update_variation", "delete_item", "set_item_visibility", "delete_category", "delete_variation", "delete_item_image", "remove_item_from_category", "dispatch_order", "cancel_order", "update_order_amounts", "update_order_customer_email", "update_order_shipping_address", "update_order_delivery_datetime", "bulk_add_item_images", "switch_shop_profile", "clear_cache", "clone_item_draft", "adjust_stock", "import_item_csv_drafts"].includes(t.name)) expect(t.annotations?.readOnlyHint).toBe(true);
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
    await callTool("create_item_draft", { name: "新商品", price: 1200, stock: 5 }); // 内容変更時は再プレビュー必須（判定58）
    const { data } = await callTool("create_item_draft", { name: "新商品", price: 1200, stock: 5, confirm: true });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect(data.created_visible).toBe(false);
    // 実測2026-12-14: 作成応答は{item_id}のみ。visible/stockは未認識キーのため送らない。
    expect(data.item.item_id).toBe(999);
    const call = calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).at(-1);
    const body = call?.body as Record<string, unknown>;
    expect(body.type).toBe("normal");
    expect(body.item_tax_type).toBe("standard");
    expect(body.visible).toBeUndefined();
    expect(body.stock).toBeUndefined();
    // 在庫は作成後にPUT stockで設定される
    const stockCall = calls.filter((c) => c.method === "PUT" && c.url.endsWith("/api/items/999/stock")).at(-1);
    expect((stockCall?.body as { count: number }).count).toBe(5);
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
  it("confirmなしは送信せずプレビューを返す（#86 dry_run既定true）", async () => {
    delete process.env.BASE_MCP_WEBHOOK_URL;
    const { isError, data } = await callTool("notify_undispatched", {});
    expect(isError).toBe(false);
    expect(data.dry_run).toBe(true);
    expect(data.note).toContain("confirm=true");
  });
  it("送信指定時（confirm+dry_run=false）にWebhook未設定なら日本語エラー", async () => {
    delete process.env.BASE_MCP_WEBHOOK_URL;
    const { isError, text } = await callTool("notify_undispatched", { confirm: true, dry_run: false });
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

describe("v0.0.4 読み取り系API追加", () => {
  it("注文詳細はマスキングされる", async () => {
    const { data, text } = await callTool("get_order", { unique_key: "ORDER001" });
    expect(data.lines[0].title).toBe("アクリルスタンド");
    expect(text).not.toContain("taro@example.com");
  });
  it("画像・種類・カテゴリ・配送業者を取得できる", async () => {
    expect((await callTool("list_item_images", { item_id: 101 })).data).toHaveLength(1);
    expect((await callTool("list_item_variations", { item_id: 101 })).data).toHaveLength(2);
    expect((await callTool("get_category", { category_id: 11 })).data.name).toBe("グッズ");
    expect((await callTool("list_delivery_companies")).data[0].name).toBe("テスト配送");
  });
});

describe("v0.0.4 安全な書き込み", () => {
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
    expect((await callTool("set_shop_memo", { unique_key: "ORDER001", text: "要確認", confirm: true })).data.result.text_length).toBe(3);
    delete process.env.BASE_MCP_ENABLE_WRITE;
  });
});

describe("v0.0.4 分析・レポート", () => {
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

describe("v0.0.5 種類・画像・カテゴリ・一括", () => {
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

describe("危険操作12件（v0.0.6）", () => {
  const dangerCalls: MockCall[] = [];
  const audit: Array<Record<string, unknown>> = [];
  let dmcp: Client;
  const ENV_KEYS = ["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DELETE", "BASE_MCP_ENABLE_PUBLISH",
    "BASE_MCP_ENABLE_DISPATCH_CANCEL", "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"];
  const setEnv = (on: string[]) => {
    for (const k of ENV_KEYS) {
      if (on.includes(k)) process.env[k] = "1";
      else delete process.env[k];
    }
  };
  const dcall = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await dmcp.callTool({ name, arguments: args });
    const text = (res.content as Array<{ type: string; text: string }>)[0].text;
    return { isError: res.isError ?? false, text, data: res.isError ? null : JSON.parse(text) };
  };
  const dangerApiCalls = () => dangerCalls.filter((c) =>
    c.method === "DELETE" || /visibility|dispatch|cancel|customer|shipping|delivery/.test(c.url) ||
    (c.method === "PUT" && /\/api\/orders\/[^/]+$/.test(new URL(c.url).pathname)));

  beforeAll(async () => {
    const baseClient = new BaseClient({
      token: "test-token", baseUrl: "https://mock.invalid",
      fetchFn: createMockFetch(dangerCalls), minIntervalMs: 0, sleepFn: async () => {},
    });
    const server = createServer(baseClient, { auditLog: (e) => audit.push({ ...e }) });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    dmcp = new Client({ name: "danger-test", version: "0.0.0" });
    await dmcp.connect(ct);
  });

  it("dry-runでは現在状態と影響を返し、危険APIを呼ばない", async () => {
    setEnv([]);
    const before = dangerApiCalls().length;
    const { data } = await dcall("delete_item", { item_id: 101 });
    expect(data.dry_run).toBe(true);
    expect(data.executed).toBe(false);
    expect(data.current.title).toBe("アクリルスタンド");
    expect(data.required_confirm_target_id).toBe("101");
    expect(data.reversibility).toBe("不可");
    expect(dangerApiCalls().length).toBe(before);
  });

  it("フラグ無効時はconfirm:trueと対象一致でも実行しない", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE"]); // 削除フラグなし
    const before = dangerApiCalls().length;
    const { data } = await dcall("delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(data.executed).toBe(false);
    expect(data.blocked_reason).toContain("BASE_MCP_ENABLE_DELETE");
    expect(dangerApiCalls().length).toBe(before);
  });

  it("confirm_target_id不一致では実行しない", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DELETE"]);
    const before = dangerApiCalls().length;
    const { data } = await dcall("delete_item", { item_id: 101, confirm: true, confirm_target_id: "102" });
    expect(data.executed).toBe(false);
    expect(data.blocked_reason).toContain("対象IDの明示一致確認");
    expect(dangerApiCalls().length).toBe(before);
  });

  it("フラグ有効＋confirm＋対象一致で削除を実行し、監査ログに対象IDのみ残る", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DELETE"]);
    const { data } = await dcall("delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(data.executed).toBe(true);
    expect(dangerCalls.some((c) => c.method === "DELETE" && c.url.endsWith("/api/items/101"))).toBe(true);
    const entry = audit.at(-1)!;
    expect(entry.tool).toBe("delete_item");
    expect(entry.target_id).toBe("101");
    expect(Object.keys(entry).sort()).toEqual(["group", "profile", "result", "target_id", "tool", "ts"]);
  });

  it("公開切替は現在状態との差分を表示して実行できる", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_PUBLISH"]);
    const preview = await dcall("set_item_visibility", { item_id: 103, visible: true });
    expect(preview.data.current.visible).toBe(false);
    expect(preview.data.proposed.visible).toBe(true);
    const { data } = await dcall("set_item_visibility", { item_id: 103, visible: true, confirm: true, confirm_target_id: "103" });
    expect(data.executed).toBe(true);
    expect(data.result.visible).toBe(true);
  });

  it("種類・画像・カテゴリ削除とカテゴリ外しは複合IDで確認する", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DELETE"]);
    const v = await dcall("delete_variation", { item_id: 101, variation_id: 1001, confirm: true, confirm_target_id: "101:1001" });
    expect(v.data.executed).toBe(true);
    const i = await dcall("delete_item_image", { item_id: 101, image_id: 501, confirm: true, confirm_target_id: "101:501" });
    expect(i.data.executed).toBe(true);
    const c = await dcall("delete_category", { category_id: 12, confirm: true, confirm_target_id: "12" });
    expect(c.data.executed).toBe(true);
    const r = await dcall("remove_item_from_category", { category_id: 11, item_id: 101, confirm: true, confirm_target_id: "11:101" });
    expect(r.data.executed).toBe(true);
    expect(r.data.current ?? r.data.target_id).toBeTruthy();
  });

  it("発送は個人情報をマスキングし、伝票番号を出力・監査ログに残さない", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DISPATCH_CANCEL"]);
    const preview = await dcall("dispatch_order", {
      unique_key: "ORDER001", order_line_ids: [1], tracking_number: "TRACK-SECRET-123", comment: "秘密コメント",
    });
    expect(preview.text).not.toContain("taro@example.com");
    expect(preview.text).not.toContain("TRACK-SECRET-123");
    expect(preview.text).not.toContain("秘密コメント");
    const { data, text } = await dcall("dispatch_order", {
      unique_key: "ORDER001", order_line_ids: [1], tracking_number: "TRACK-SECRET-123", comment: "秘密コメント",
      confirm: true, confirm_target_id: "ORDER001",
    });
    expect(data.executed).toBe(true);
    expect(text).not.toContain("taro@example.com");
    expect(text).not.toContain("TRACK-SECRET-123");
    expect(JSON.stringify(audit)).not.toContain("TRACK-SECRET-123");
  });

  it("存在しない明細IDでは発送・キャンセルを実行しない", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DISPATCH_CANCEL"]);
    const before = dangerApiCalls().length;
    const res = await dcall("cancel_order", { unique_key: "ORDER001", order_line_ids: [999], confirm: true, confirm_target_id: "ORDER001" });
    expect(res.isError).toBe(true);
    expect(dangerApiCalls().length).toBe(before);
  });

  it("キャンセルを実行できる", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DISPATCH_CANCEL"]);
    const { data } = await dcall("cancel_order", { unique_key: "ORDER001", order_line_ids: [1], confirm: true, confirm_target_id: "ORDER001" });
    expect(data.executed).toBe(true);
    expect(data.result.status).toBe("cancelled");
  });

  it("204応答では再送せず、状態確認を案内する", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DISPATCH_CANCEL"]);
    const before = dangerCalls.filter((c) => c.url.includes("ORDER204") && c.method === "POST").length;
    const { data } = await dcall("dispatch_order", { unique_key: "ORDER204", order_line_ids: [1], confirm: true, confirm_target_id: "ORDER204" });
    expect(data.executed).toBe(true);
    expect(data.note).toContain("再送せず");
    expect(dangerCalls.filter((c) => c.url.includes("ORDER204") && c.method === "POST").length).toBe(before + 1);
    expect(audit.at(-1)!.result).toBe("executed_no_body");
  });

  it("注文内容更新は全明細必須で、差分を表示して実行できる", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"]);
    const bad = await dcall("update_order_amounts", {
      unique_key: "ORDER001",
      lines: [{ id: 999, price: 100, amount: 1, shipping_fee: 0, options: [] }],
      shipping_lines: [], amounts: { shipping_fee: 500, coupon_discount: { amount: 0 }, adjustment: { amount: 0 } },
      confirm: true, confirm_target_id: "ORDER001",
    });
    expect(bad.isError).toBe(true);
    const { data, text } = await dcall("update_order_amounts", {
      unique_key: "ORDER001",
      lines: [{ id: 1, price: 1400, amount: 2, shipping_fee: 0, options: [] }],
      shipping_lines: [], amounts: { shipping_fee: 500, coupon_discount: { amount: 500 }, adjustment: { amount: 0 } },
      confirm: true, confirm_target_id: "ORDER001",
    });
    expect(data.executed).toBe(true);
    expect(text).not.toContain("taro@example.com");
  });

  it("メール・配送先・配送希望日時の更新は個人情報を残さない", async () => {
    setEnv(["BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"]);
    const mail = await dcall("update_order_customer_email", {
      unique_key: "ORDER001", mail_address: "new-secret@example.com", confirm: true, confirm_target_id: "ORDER001",
    });
    expect(mail.data.executed).toBe(true);
    expect(mail.text).not.toContain("new-secret@example.com");
    const ship = await dcall("update_order_shipping_address", {
      unique_key: "ORDER001", name_first: "秘密名", name_last: "秘密姓", zip_code: "999-9999",
      prefecture: "東京都", address: "秘密住所1-2-3", address2: "", tel: "090-9999-9999",
      confirm: true, confirm_target_id: "ORDER001",
    });
    expect(ship.data.executed).toBe(true);
    expect(ship.text).not.toContain("秘密住所");
    expect(ship.text).not.toContain("090-9999-9999");
    const dt = await dcall("update_order_delivery_datetime", {
      unique_key: "ORDER001", delivery_date: null, delivery_time_zone: null, confirm: true, confirm_target_id: "ORDER001",
    });
    expect(dt.data.executed).toBe(true);
    const auditText = JSON.stringify(audit);
    for (const secret of ["new-secret@example.com", "秘密住所", "090-9999-9999", "taro@example.com"]) {
      expect(auditText).not.toContain(secret);
    }
    setEnv([]);
  });
});

describe("setup_diagnosis（#1 認証導入障壁）", () => {
  it("接続成功時はuser.read確認済みとし、トークン値・個人情報を一切返さない", async () => {
    process.env.BASE_ACCESS_TOKEN = "test-token-not-a-real-secret";
    const before = calls.filter((c) => c.url.endsWith("/api/user")).length;
    const { data, text } = await callTool("setup_diagnosis", { intended_scopes: ["user.read", "items.read", "orders.read"] });
    delete process.env.BASE_ACCESS_TOKEN;
    expect(data.ready_for_read).toBe(true);
    expect(data.token).toEqual({ present_in_client: true, env_present: true, value_disclosed: false });
    expect(data.connection).toMatchObject({ checked: true, ok: true, category: "ok", scopes_confirmed: ["user.read"] });
    expect(data.connection.scopes_not_verified).toEqual(["items.read", "orders.read"]);
    // 接続確認は読み取りAPI 1件だけ
    expect(calls.filter((c) => c.url.endsWith("/api/user")).length).toBe(before + 1);
    expect(text).not.toContain("test-token-not-a-real-secret");
    expect(text).not.toContain("owner@example.jp");
    expect(text).not.toContain("テストショップ");
  });

  it("check_connection=falseではAPIを呼ばず未確認と明示する", async () => {
    const before = calls.length;
    const { data } = await callTool("setup_diagnosis", { check_connection: false });
    expect(data.connection).toMatchObject({ checked: false, ok: null, category: "not_checked" });
    expect(calls.length).toBe(before);
  });

  it("書き込み・危険操作の有効化状態を警告として出す", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_DELETE = "1";
    const { data } = await callTool("setup_diagnosis", { check_connection: false });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    delete process.env.BASE_MCP_ENABLE_DELETE;
    expect(data.configuration.write_enabled).toBe(true);
    expect(data.configuration.danger_groups_enabled).toEqual(["delete"]);
    expect(data.findings.map((f: { code: string }) => f.code)).toContain("write_enabled");
    expect(data.findings.map((f: { code: string }) => f.code)).toContain("danger_groups_enabled");
  });

  async function diagnosisWithStatus(status: number) {
    const failingFetch = (async () =>
      new Response(JSON.stringify({ type: "/errors/x", title: "Error", detail: "secret-detail" }), {
        status, headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const baseClient = new BaseClient({
      token: "another-test-token", baseUrl: "https://mock.invalid",
      fetchFn: failingFetch, minIntervalMs: 0, maxRetries: 0, sleepFn: async () => {},
    });
    const server = createServer(baseClient);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    const c = new Client({ name: "diag-test", version: "0.0.0" });
    await c.connect(ct);
    const res = await c.callTool({ name: "setup_diagnosis", arguments: {} });
    const text = (res.content as Array<{ type: string; text: string }>)[0].text;
    return { isError: res.isError ?? false, text, data: JSON.parse(text) };
  }

  it("401は認証失敗として分類し、次の一手を示す（エラー原文・トークンは出さない）", async () => {
    const { isError, data, text } = await diagnosisWithStatus(401);
    expect(isError).toBe(false);
    expect(data.ready_for_read).toBe(false);
    expect(data.connection).toMatchObject({ ok: false, status: 401, category: "unauthorized" });
    expect(data.next_steps.join(" ")).toContain("BASE_ACCESS_TOKEN");
    expect(text).not.toContain("another-test-token");
    expect(text).not.toContain("secret-detail");
  });

  it("403はスコープ不足の可能性として分類する", async () => {
    const { data } = await diagnosisWithStatus(403);
    expect(data.connection.category).toBe("forbidden_scope_possible");
    expect(data.findings.find((f: { code: string }) => f.code === "forbidden_scope_possible").message).toContain("user.read");
    expect(data.next_steps.join(" ")).toContain("発行後に変更できません");
  });
});

describe("dormant_customers（#18 休眠顧客抽出）", () => {
  it("閾値日数で抽出し、ハッシュ化IDのみ返す（キャンセル除外）", async () => {
    // 最終購入: taro=2026-12-11(JST) / hanako=2026-12-10(JST)。基準日2027-06-01で両者とも90日以上。
    const { data, text } = await callTool("dormant_customers", { threshold_days: 90, as_of_date: "2027-06-01" });
    expect(data.dormant_count).toBe(2);
    expect(data.unique_customers).toBe(2);
    expect(data.customers[0].days_since_last_order).toBeGreaterThan(data.customers[1].days_since_last_order);
    expect(data.customers.every((c: { customer_hash: string }) => /^[0-9a-f]{16}$/.test(c.customer_hash))).toBe(true);
    expect(text).not.toContain("@example");
    expect(text).not.toContain("山田");
    expect(data.note).toContain("ordered_from_date");
  });

  it("閾値が大きいと対象なし、min_ordersでリピーターに絞れる", async () => {
    const none = await callTool("dormant_customers", { threshold_days: 3650, as_of_date: "2027-06-01" });
    expect(none.data.dormant_count).toBe(0);
    const repeatOnly = await callTool("dormant_customers", { threshold_days: 1, as_of_date: "2027-06-01", min_orders: 2 });
    expect(repeatOnly.data.dormant_count).toBe(0); // モックは全員1回購入
  });
});

describe("draft_sns_post（#34 SNS告知文案）", () => {
  it("見出し・本文・ハッシュタグを事実だけから作り、投稿しない旨を明記する", async () => {
    const { data } = await callTool("draft_sns_post", {
      name: "アクリルスタンド", announcement_type: "new", features: ["高さ10cm", "両面印刷"],
      price: 1500, tax_included: true, url: "https://testshop.base.shop/items/101",
      keywords: ["推し活", "アクリルスタンド"], tone: "creator",
    });
    expect(data.headline_candidates.length).toBe(3);
    expect(data.body_drafts).toHaveLength(2);
    expect(data.body_drafts[0].text).toContain("高さ10cm");
    expect(data.body_drafts[0].text).toContain("1,500円（税込）");
    expect(data.body_drafts[0].character_count).toBe([...data.body_drafts[0].text].length);
    expect(data.hashtag_candidates).toContain("#推し活");
    expect(data.note).toContain("投稿自体はしません");
  });

  it("割引率は両価格がそろい実際に安い場合のみ計算し、虚偽割引を作らない", async () => {
    const sale = await callTool("draft_sns_post", {
      name: "同人誌", announcement_type: "sale", original_price: 1000, sale_price: 800, period_text: "12月20日〜12月25日",
    });
    expect(sale.data.body_drafts[0].text).toContain("20%OFF");
    const fake = await callTool("draft_sns_post", {
      name: "同人誌", announcement_type: "sale", original_price: 800, sale_price: 1000,
    });
    expect(fake.data.body_drafts[0].text).not.toContain("OFF");
    expect(fake.data.cautions.join(" ")).toContain("割引表現は文案に入れませんでした");
    const noPair = await callTool("draft_sns_post", { name: "同人誌", announcement_type: "sale", price: 800 });
    expect(noPair.data.body_drafts[0].text).not.toContain("OFF");
    expect(noPair.data.missing_facts.join(" ")).toContain("割引前価格");
  });

  it("誇大表現は入力にあっても文案に採用せず注意書きに出す", async () => {
    const { data } = await callTool("draft_sns_post", {
      name: "グッズ", features: ["絶対に売り切れる大人気アイテム", "素材はアクリル"],
    });
    const bodies = data.body_drafts.map((d: { text: string }) => d.text).join("\n");
    expect(bodies).not.toContain("絶対");
    expect(bodies).not.toContain("大人気");
    expect(bodies).toContain("素材はアクリル");
    expect(data.cautions.join(" ")).toContain("採用しませんでした");
  });

  it("item_id指定で読み取り、非公開商品は注意書きに出す", async () => {
    const { data } = await callTool("draft_sns_post", { item_id: 103 });
    expect(data.headline_candidates[0]).toContain("旧グッズ（非公開）");
    expect(data.cautions.join(" ")).toContain("現在非公開です");
  });
});

describe("bulk_add_item_images（#35 画像一括ワークフロー）", () => {
  it("dry-run既定でAPIを呼ばず、ファイル送信は利用者側と明記する", async () => {
    const before = calls.filter((c) => c.method === "POST" && (c.url.endsWith("/api/files") || c.url.includes("/images"))).length;
    const { data } = await callTool("bulk_add_item_images", { item_id: 101, content_types: ["image/png", "image/jpeg"] });
    expect(data.dry_run).toBe(true);
    expect(data.stage).toBe("issue_upload_urls");
    expect(data.count).toBe(2);
    expect(data.workflow.join(" ")).toContain("ファイル送信は利用者側");
    expect(calls.filter((c) => c.method === "POST" && (c.url.endsWith("/api/files") || c.url.includes("/images"))).length).toBe(before);
  });

  it("書き込み無効時はconfirmでも実行しない", async () => {
    delete process.env.BASE_MCP_ENABLE_WRITE;
    const { isError, text } = await callTool("bulk_add_item_images", {
      item_id: 101, content_types: ["image/png"], confirm: true,
    });
    expect(isError).toBe(true);
    expect(text).toContain("BASE_MCP_ENABLE_WRITE");
  });

  it("発行→追加の2段階を実行でき、部分成功を正直に報告する", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    await callTool("bulk_add_item_images", { // #659 内容が違うプレビュー束縛が残るため再プレビューする
      item_id: 101, stage: "issue_upload_urls", content_types: ["image/png", "image/png"],
    });
    const issued = await callTool("bulk_add_item_images", {
      item_id: 101, stage: "issue_upload_urls", content_types: ["image/png", "image/png"], confirm: true,
    });
    expect(issued.data.succeeded).toBe(2);
    expect(issued.data.failed).toBe(0);
    const fileIds = issued.data.results.map((r: { result: { file_id: string } }) => r.result.file_id);
    expect(new Set(fileIds).size).toBe(2);
    expect(issued.data.note).toContain("ファイル送信（利用者側）");

    const added = await callTool("bulk_add_item_images", {
      item_id: 101, stage: "add_uploaded_images", file_ids: [fileIds[0], "file-fail"], confirm: true,
    });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect(added.data.succeeded).toBe(1);
    expect(added.data.failed).toBe(1);
    expect(added.data.partial_success).toBe(true);
    expect(added.data.results[1].ok).toBe(false);
    expect(added.data.note).toContain("巻き戻していません");
  });

  it("段階に合わない入力と重複file_idを拒否する", async () => {
    expect((await callTool("bulk_add_item_images", { item_id: 101, stage: "add_uploaded_images" })).isError).toBe(true);
    expect((await callTool("bulk_add_item_images", { item_id: 101, stage: "issue_upload_urls" })).isError).toBe(true);
    expect((await callTool("bulk_add_item_images", {
      item_id: 101, stage: "add_uploaded_images", file_ids: ["file-abc", "file-abc"],
    })).isError).toBe(true);
  });
});
