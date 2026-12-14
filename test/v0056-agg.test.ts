/** v0.0.56 限界ループ判定59 集計方向の回帰テスト（候補844〜855）。src import のみ。 */
import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { normalizeOrder } from "../src/normalize.js";
import {
  summarizeSales, buildSalesReport, analyzeBestSellers, analyzeCategories,
} from "../src/analysis.js";
import { orderItemCountDistribution, variationImbalance } from "../src/insights3.js";
import { searchItemsLocal } from "../src/insights2.js";
import { imageCount } from "../src/images.js";
import { draftSnsPost } from "../src/suggest.js";
import { pickingList } from "../src/practical.js";
import { reorderSuggestions } from "../src/practical2.js";
import { uncategorizedItems } from "../src/practical3.js";
import { hiddenWithStock } from "../src/practical4.js";

const order = (o: any = {}) => ({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01T10:00:00+09:00", ...o });

describe("844 item_count_unknown_lines の不明伝播と total_items 下限開示", () => {
  const orders: any[] = [
    order({ unique_key: "a", item_count: 2, item_count_unknown_lines: 1, total: 100 }),
    order({ unique_key: "b", item_count: 3, total: 100 }),
    order({ unique_key: "c", status: "cancelled", item_count: 9, item_count_unknown_lines: 5, total: 100 }),
  ];
  it("summarizeSales は既知分を下限として開示する", () => {
    const r: any = summarizeSales(orders);
    expect(r.total_items).toBe(5);
    expect(r.total_items_is_lower_bound).toBe(true);
    expect(r.item_count_unknown_lines).toBe(1);
    expect(r.item_count_unknown_line_orders).toBe(1);
    expect(r.item_count_unknown_orders).toBe(1);
  });
  it("orderItemCountDistribution も下限を開示する", () => {
    const r: any = orderItemCountDistribution(orders);
    expect(r.total_items).toBe(5);
    expect(r.total_items_is_lower_bound).toBe(true);
    expect(r.item_count_unknown_lines).toBe(1);
    expect(r.item_count_unknown_line_orders).toBe(1);
    expect(r.mean_items_is_lower_bound).toBe(true);
    expect(r.by_item_count_is_lower_bound).toBe(true);
    expect(r.note).toContain("下限");
  });
});

describe("845 fetchOrderDetails の aggregated 分母 / notify 説明文", () => {
  let mcp: Client;
  beforeAll(async () => {
    const list = ["A", "B", "C", "D"].map((k) => order({ unique_key: k, item_count: 1, total: 100 }));
    list.push(order({ unique_key: "E", status: "cancelled", item_count: 1, total: 100 }));
    const details: Record<string, any> = {
      A: order({ unique_key: "A", lines: [{ item_id: 1, title: "A", price: 100, amount: 2, total: 200 }] }),
      // 一覧では非キャンセルでも詳細がキャンセルなら集計に入らない
      B: order({ unique_key: "B", status: "cancelled", lines: [{ item_id: 1, title: "A", price: 100, amount: 5, total: 500 }] }),
      // 負・0・不明・キャンセル明細だけでは集計に入らない
      C: order({ unique_key: "C", lines: [
        { item_id: 1, title: "A", price: 100, amount: -3 },
        { item_id: 1, title: "A", price: 100, amount: 0 },
        { item_id: 1, title: "A", price: 100 },
        { item_id: 1, title: "A", price: 100, amount: 4, status: "cancelled" },
      ] }),
      D: order({ unique_key: "D", lines: [{ item_id: 1, title: "A", price: 100, amount: 1, total: 100 }] }),
    };
    const fetchFn = (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (path === "/api/orders/search") return json({ orders: list, pagination: { has_next: false } });
      if (path === "/api/items") return json([{ id: 1, name: "A", price: 100, stock: 10, visible: true }]);
      const m = path.match(/^\/api\/orders\/([^/]+)$/);
      if (m) return json(details[decodeURIComponent(m[1])]);
      return json({});
    }) as typeof fetch;
    const baseClient = new BaseClient({ token: "test-token-1234567890", baseUrl: "https://mock.invalid", fetchFn, minIntervalMs: 0, sleepFn: async () => {} });
    const server = createServer(baseClient);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    mcp = new Client({ name: "test-client", version: "0.0.0" });
    await mcp.connect(clientTransport);
  });
  it("分母は実際に集計へ入る詳細（A・D）だけになる", async () => {
    const res = await mcp.callTool({ name: "best_sellers", arguments: { max_order_details: 4 } });
    const data = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    expect(data.details_eligible).toBe(4);
    expect(data.details_fetched).toBe(4);
    expect(data.details_estimate_scale).toBe(2); // 4 / aggregated 2
    expect(data.details_sampled).toBe(true);
    expect(data.ranking[0].quantity_sampled).toBe(3);
    expect(data.ranking[0].quantity).toBe(6);
  });
  it("notify 説明文は dry_run では URL 不要・実送信時のみ必須と明記する", async () => {
    const { tools } = await mcp.listTools();
    for (const name of ["notify_low_stock", "notify_undispatched", "notify_daily_sales"]) {
      const t = tools.find((x) => x.name === name)!;
      expect(t.description).toContain("dry_run（プレビュー）ではWebhook URLは不要");
      expect(t.description).toContain("実送信時（confirm=trueかつdry_run=false）のみ環境変数BASE_MCP_WEBHOOK_URLが必須");
      expect(t.description).not.toContain("環境変数BASE_MCP_WEBHOOK_URLが必要です。dry_run");
    }
  });
});

describe("846 normalizeOrder の items/lines 併存不整合", () => {
  it("lines 優先で items を再生成し、不整合を開示する", () => {
    const n = normalizeOrder(order({
      items: [{ item_id: 1, name: "A", price: 100, quantity: 5, variation_name: "赤" }],
      lines: [{ item_id: 1, title: "A", price: 100, amount: 2, total: 200 }],
    }));
    expect(n.items_lines_mismatch).toBe(true);
    expect(n.items_lines_mismatch_source).toBe("lines");
    expect(n.items[0].quantity).toBe(2);
    expect(n.items[0].amount).toBe(2);
    expect(n.items[0].variation_name).toBe("赤"); // 表示情報だけ補う
    expect(n.lines[0].amount).toBe(2);
    expect(n.lines[0].quantity).toBe(2);
    expect(n.item_count).toBe(2);
    // ツール間数量一致: picking（items）と best_sellers（lines）で同じ
    expect((pickingList([n] as any) as any).item_totals[0].quantity).toBe(2);
    expect((analyzeBestSellers([n] as any) as any).ranking[0].quantity).toBe(2);
  });
  it("整合している場合は mismatch にならない", () => {
    const n = normalizeOrder(order({
      items: [{ item_id: 1, name: "A", price: 100, quantity: 2 }],
      lines: [{ item_id: 1, title: "A", price: 100, amount: 2, total: 200 }],
    }));
    expect(n.items_lines_mismatch).toBe(false);
    expect(n.item_count).toBe(2);
  });
});

describe("847 buildSalesReport の不正日付注記と CSV total_missing_orders 列", () => {
  const orders: any[] = [
    order({ unique_key: "a", amounts: {} }),
    order({ unique_key: "b", ordered_at: "2026-02-30", total: 100 }),
  ];
  it("Markdown に不正日付件数を出す", () => {
    const md = buildSalesReport(orders);
    expect(md).toContain("注文日時が不正な注文: 1件");
    expect(md).toContain("日別・月別集計に含めていません");
  });
  it("CSV に total_missing_orders 列がある", () => {
    const csv = buildSalesReport(orders, "csv");
    expect(csv).toContain("date,sales,orders,total_missing_orders");
    expect(csv).toContain("2026-12-01,0,1,1");
  });
});

describe("848 stockAnomalies 横展開（dead_stock / hiddenWithStock / reorderSuggestions）", () => {
  it("dead_stock は小数・負在庫を候補から分離する", () => {
    const items: any[] = [
      { id: 1, name: "正常", price: 100, stock: 3, visible: true },
      { id: 2, name: "相殺", price: 100, visible: true, variations: [{ stock: 1.5 }, { stock: -0.5 }] },
      { id: 3, name: "負", price: 100, stock: -2, visible: true },
      { id: 4, name: "小数", price: 100, stock: 2.5, visible: true },
    ];
    const r: any = analyzeBestSellers([], items);
    expect(r.dead_stock_count).toBe(1);
    expect(r.dead_stock_candidates[0].item_id).toBe(1);
    expect(r.dead_stock_anomaly_count).toBe(3);
    expect(r.decimal_stock_items).toBe(2);
    expect(r.negative_stock_items).toBe(2);
    expect(r.stock_anomaly_items).toBe(3);
  });
  it("hiddenWithStock は異常を金額から分離する", () => {
    const r: any = hiddenWithStock([
      { id: 1, name: "正常", price: 100, stock: 2, visible: false },
      { id: 2, name: "相殺", price: 100, visible: false, variations: [{ stock: 3 }, { stock: -1 }] },
      { id: 3, name: "小数", price: 100, stock: 1.5, visible: false },
    ] as any);
    expect(r.count).toBe(1);
    expect(r.total_stock_value).toBe(200);
    expect(r.stock_anomaly_items).toBe(2);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("reorderSuggestions は異常を分離し負の残日数を出さない", () => {
    const items: any[] = [
      { id: 1, name: "正常", stock: 1 },
      { id: 2, name: "負", stock: -5 },
      { id: 3, name: "小数", stock: 1.5 },
    ];
    const orders: any[] = [order({ items: [
      { item_id: 1, quantity: 10 }, { item_id: 2, quantity: 10 }, { item_id: 3, quantity: 10 },
    ] })];
    const r: any = reorderSuggestions(items, orders, 30, 7);
    expect(r.items.map((i: any) => i.item_id)).toEqual([1]);
    expect(r.items[0].estimated_days_left).toBeGreaterThanOrEqual(0);
    expect(r.stock_anomaly_rows.map((i: any) => i.item_id).sort()).toEqual([2, 3]);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
    expect(r.note).toContain("stock_anomaly_rows");
  });
});

describe("849 負数量明細の分離開示（bestSellers / categories / picking）", () => {
  const detail: any = order({ lines: [
    { item_id: 1, title: "A", price: 100, amount: 2, total: 200 },
    { item_id: 1, title: "A", price: 100, amount: -3, total: -300 },
    { item_id: 1, title: "A", price: 100, amount: 0, total: 0 },
  ] });
  it("analyzeBestSellers", () => {
    const r: any = analyzeBestSellers([detail]);
    expect(r.ranking[0].quantity).toBe(2);
    expect(r.ranking[0].sales).toBe(200);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-3);
    expect(r.note).toContain("negative_quantity_*");
  });
  it("analyzeCategories（カテゴリ別にも開示）", () => {
    const items: any[] = [{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 11, name: "C" }] }];
    const r: any = analyzeCategories(items, [detail]);
    const cat = r.categories.find((c: any) => c.category_id === 11);
    expect(cat.quantity).toBe(2);
    expect(cat.sales).toBe(200);
    expect(cat.negative_quantity_lines).toBe(1);
    expect(cat.negative_quantity_units).toBe(-3);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-3);
  });
  it("pickingList", () => {
    const r: any = pickingList([order({ items: [
      { item_id: 1, name: "A", quantity: 2 },
      { item_id: 1, name: "A", quantity: -3 },
    ] })] as any);
    expect(r.item_totals[0].quantity).toBe(2);
    expect(r.orders[0].items).toHaveLength(1);
    expect(r.orders[0].negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-3);
  });
});

describe("850 searchItemsLocal の名前/説明境界またぎ誤ヒット是正", () => {
  const items: any[] = [{ id: 1, name: "あい", detail: "うえお", price: 100, stock: 1, visible: true }];
  it("境界をまたぐ文字列はヒットしない", () => {
    expect(searchItemsLocal(items, "いう").hits).toBe(0);
    expect(searchItemsLocal(items, "あい").hits).toBe(1);
    expect(searchItemsLocal(items, "うえ").hits).toBe(1);
  });
});

describe("851 imageCount の同一ID優先（idKeyOf 正規化）", () => {
  it("同一IDでURLが違っても1枚、URLはIDなし要素だけ数える", () => {
    expect(imageCount({ images: [
      { id: 7, url: "a" }, { id: "007", url: "b" }, { id: 7 },
      { url: "c" }, { url: "c" }, "d",
    ] })).toBe(3);
    expect(imageCount({ images: [{ id: true, url: "x" }] })).toBe(1);
    expect(imageCount({ images: [{ id: " 12 ", url: "a" }], img: { id: 12, url: "b" } })).toBe(1);
  });
});

describe("852 variationImbalance の小数/負分離と不明種類時 max_share", () => {
  it("小数・負を分離し、集中度は正常な正の整数在庫が分母", () => {
    const r: any = variationImbalance([
      { id: 1, name: "a", variations: [{ stock: 10 }, { stock: -5 }, { stock: 1.5 }, { stock: 0 }] },
    ] as any);
    const row = r.items[0];
    expect(row.positive_stock_total).toBe(10);
    expect(row.decimal_stock_variations).toBe(1);
    expect(row.decimal_stock_units).toBe(1.5);
    expect(row.negative_stock_variations).toBe(1);
    expect(row.negative_stock_units).toBe(-5);
    expect(row.sold_out_variations).toBe(1);
    expect(row.max_share).toBe(1);
    expect(row.max_share_basis).toContain("positive_integer_stock");
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
  });
  it("不明種類がある場合は max_share=null で既知分前提を明示する", () => {
    const r: any = variationImbalance([
      { id: 1, name: "a", variations: [{ stock: 5 }, { stock: "" }, { stock: 5 }] },
    ] as any);
    const row = r.items[0];
    expect(row.unknown_stock_variations).toBe(1);
    expect(row.max_share).toBeNull();
    expect(row.max_share_known_stock_basis).toBe(0.5);
    expect(row.max_share_basis).toContain("known_stock_only");
    expect(r.unknown_stock_items).toBe(1);
    expect(r.note).toContain("max_share=null");
  });
});

describe("853 uncategorizedItems の {id:null,name:\"\"} 不正開示", () => {
  it("IDも名前も無いカテゴリ要素は不正として分ける", () => {
    const r: any = uncategorizedItems([
      { id: 1, name: "a", visible: true, categories: [] },
      { id: 2, name: "b", visible: true, categories: [{ id: null, name: "" }] },
      { id: 3, name: "c", visible: true, categories: [{ id: null, name: "C" }] },
      { id: 4, name: "d", visible: true, categories: [{ id: 1, name: "" }] },
      { id: 5, name: "e", visible: true, categories: [{ id: 1, name: "C" }, { id: null, name: "  " }] },
    ] as any);
    expect(r.count).toBe(1);
    expect(r.items[0].item_id).toBe(1);
    expect(r.invalid_category_count).toBe(1);
    expect(r.invalid_category_items[0].item_id).toBe(2);
    expect(r.invalid_category_element_items).toBe(2);
  });
});

describe("854 draftSnsPost は割引率を切り上げない", () => {
  it("99.9% を 100%OFF と書かない", () => {
    const r = draftSnsPost({ name: "商品", announcementType: "sale", originalPrice: 10000, salePrice: 10, taxIncluded: true });
    const text = r.body_drafts.map((d) => d.text).join("\n") + r.facts_used.join("\n");
    expect(text).toContain("99.9%OFF");
    expect(text).not.toContain("100%OFF");
  });
  it("49.6% を 50%OFF と書かず、0円のときだけ 100%OFF", () => {
    const r = draftSnsPost({ name: "商品", announcementType: "sale", originalPrice: 1000, salePrice: 504, taxIncluded: true });
    expect(r.body_drafts[0].text).toContain("49.6%OFF");
    expect(r.body_drafts[0].text).not.toContain("50%OFF");
    const free = draftSnsPost({ name: "商品", announcementType: "sale", originalPrice: 1000, salePrice: 0, taxIncluded: true });
    expect(free.body_drafts[0].text).toContain("100%OFF");
  });
});

describe("855 summarizeSales の負小計分離開示", () => {
  it("negative_subtotal_* に分離する", () => {
    const r: any = summarizeSales([
      order({ unique_key: "a", amounts: { subtotal: -500, total: 100 } }),
      order({ unique_key: "b", amounts: { subtotal: 1000, total: 1100 } }),
      order({ unique_key: "c", status: "cancelled", amounts: { subtotal: -999, total: 0 } }),
    ] as any);
    expect(r.subtotal_sales).toBe(500);
    expect(r.negative_subtotal_orders).toBe(1);
    expect(r.negative_subtotal_sales).toBe(-500);
    expect(buildSalesReport([
      order({ unique_key: "a", amounts: { subtotal: -500, total: 100 } }),
    ] as any)).toContain("小計が負数の注文: 1件");
  });
});
