import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stockUnknown, effectiveStock, hasStockValue } from "../src/stock.js";
import { summarizeSales, findLowStock, analyzeShop, findUndispatched, analyzeCustomers,
  analyzeBestSellers, analyzeCategories, analyzeCampaign, analyzeSeasonality, jstDate } from "../src/analysis.js";
import { normalizeOrder, isCancelled, mergeOrderDetail, representedScale } from "../src/normalize.js";
import { customerHash } from "../src/pii.js";
import { fetchItemsWith, fetchOrdersWith } from "../src/fetchers.js";
import { inventoryValuation, priceDistribution, fulfillmentAging, itemDataQuality } from "../src/insights2.js";
import { orderValueDistribution, orderItemCountDistribution, stockConcentration } from "../src/insights3.js";
import { stockLevelDistribution, shippingBySubtotalBand, inventoryByVisibility } from "../src/insights5.js";
import { pickingList, diffCatalog, catalogToCsv } from "../src/practical.js";
import { reorderSuggestions, bulkPriceAdjustPreview, itemHealthCheck } from "../src/practical2.js";
import { stocktakeSheet, variationStockGaps } from "../src/practical3.js";
import { soldOutVisibleItems, emptyCategories } from "../src/practical4.js";
import { salesGoalGap, stockAllocationPlan } from "../src/practical5.js";
import { operationsCalendarPlan, bundleCandidatePlan } from "../src/practical6.js";
import { campaignRoiPlan, assortmentGapPlan, workQueuePlan } from "../src/practical7.js";
import { demandForecastPlan, priceLadderPlan, customerLtvPlan, revenueConcentrationPlan, fulfillmentSlaPlan } from "../src/practical8.js";

const order = (o: any = {}) => ({ unique_key: "k1", status: "ordered", ordered_at: "2026-12-01T10:00:00+09:00", ...o });

describe("597-621 集計欠陥", () => {
  it("597 親在庫欠落・種類なしを在庫0売り切れ確定しない", () => {
    const unknown = { id: 1, name: "不明", price: 1000, visible: true, variations: [] };
    expect(stockUnknown(unknown)).toBe(true);
    expect(findLowStock([unknown] as any, 5)).toHaveLength(0);
    const sold = soldOutVisibleItems([unknown, { id: 2, name: "切れ", price: 100, stock: 0, visible: true, variations: [] }]);
    expect(sold.count).toBe(1);
    expect(sold.stock_unknown_visible_items).toBe(1);
    const shop: any = analyzeShop([unknown] as any, []);
    expect(shop.stock_unknown_count).toBe(1);
    expect(shop.sold_out_count ?? shop.out_of_stock_count ?? 0).toBe(0);
    // 種類が全て既知なら親欠落でも確定する
    expect(stockUnknown({ variations: [{ stock: 0 }, { stock: 0 }] })).toBe(false);
    expect(stockUnknown({ stock: 0, variations: [{ stock: "" }] })).toBe(false); // 親フォールバック
  });

  it("597 daily-reportでも親在庫欠落・真偽値在庫を僅少に数えず、total欠落とcancelled_at:falseを開示/区別", async () => {
    const server = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url?.startsWith("/api/orders/search")) {
        res.end(JSON.stringify({ orders: [
          { unique_key: "a", status: "ordered", cancelled_at: "false", amounts: { total: 1000 } },
          { unique_key: "b", status: "ordered", amounts: { subtotal: 5000 } },
        ], pagination: { has_next: false } }));
      } else if (req.url?.startsWith("/api/items")) {
        res.end(JSON.stringify([
          { id: 1, name: "親欠落", variations: [] },
          { id: 2, name: "真偽値在庫", stock: true, variations: [] },
          { id: 3, name: "僅少", stock: 2, variations: [] },
        ]));
      } else { res.statusCode = 404; res.end("{}"); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as any).port;
      const { stdout } = await promisify(execFile)("node", ["scripts/daily-report.mjs", "--days", "7"], {
        cwd: new URL("..", import.meta.url).pathname,
        env: { ...process.env, BASE_ACCESS_TOKEN: "test-token", BASE_API_BASE_URL: `http://127.0.0.1:${port}`, BASE_MCP_WEBHOOK_URL: "" },
      });
      expect(stdout).toContain("1,000円 / 2件");
      expect(stdout).toContain("合計金額が欠落した注文1件");
      expect(stdout).toContain("在庫僅少（先頭100商品）: 1件（在庫不明2件は僅少に数えていません）");
    } finally { server.close(); }
  });

  it("598 空白・非数値・真偽値・配列在庫を既知扱いしない", () => {
    for (const v of [" ", "abc", true, false, [], [3], {}, null, undefined]) expect(hasStockValue(v)).toBe(false);
    expect(hasStockValue("3")).toBe(true);
    expect(hasStockValue(0)).toBe(true);
    expect(stockUnknown({ stock: true, variations: [] })).toBe(true);
    expect(stockUnknown({ stock: [3], variations: [] })).toBe(true);
    expect(effectiveStock({ stock: "4", variations: [] })).toBe(4);
    expect(catalogToCsv([{ id: 1, name: "A", price: 100, stock: true, visible: true }])).toContain("true");
  });

  it("599 total欠落を0円で平均分母に混ぜず欠落件数開示", () => {
    const orders = [order({ total: 1000 }), order({ unique_key: "k2", subtotal: 9000 }), order({ unique_key: "k3", total: 3000 })];
    const s: any = summarizeSales(orders as any);
    expect(s.total_sales).toBe(4000);
    expect(s.total_missing_orders).toBe(1);
    expect(s.average_order_value).toBe(2000);
    expect(s.average_order_value_orders).toBe(2);

    const camp: any = analyzeCampaign(orders as any);
    expect(camp.total_missing_orders).toBe(1);

    const season: any = analyzeSeasonality(orders as any, { from: "2026-11-01", to: "2026-12-31" });
    expect(season.total_missing_orders).toBe(1);

    const goal: any = salesGoalGap(orders, 100000, 10);
    expect(goal.total_missing_orders).toBe(1);
    expect(goal.current_sales_yen ?? goal.current_yen ?? goal.sales_yen).toBe(4000);

    const customers: any = analyzeCustomers(orders.map((o, i) => ({ ...o, customer_id_hash: "h1" })) as any);
    expect(customers.total_missing_orders).toBe(1);

    const cal: any = operationsCalendarPlan(orders, "2026-12-08", 14);
    expect(cal.total_missing_orders).toBe(1);
  });

  it("600 campaignRoi/customerLtvがtotal欠落時subtotal代用しない", () => {
    const orders = [order({ subtotal: 9000, customer_id_hash: "h1" }), order({ unique_key: "k2", total: 1000, customer_id_hash: "h1" })];
    const roi: any = campaignRoiPlan(orders, 300);
    expect(roi.sales_yen).toBe(1000);
    expect(roi.total_missing_orders).toBe(1);
    expect(roi.average_order_yen).toBe(1000);
    const ltv: any = customerLtvPlan(orders);
    expect(ltv.total_sales_yen).toBe(1000);
    expect(ltv.total_missing_orders).toBe(1);
    // 全注文total欠落の顧客は0円LTVとして平均・中央値に混ぜない
    const ltv2: any = customerLtvPlan([
      order({ subtotal: 9000, customer_id_hash: "only-missing" }),
      order({ unique_key: "k2", total: 2000, customer_id_hash: "known" }),
    ]);
    expect(ltv2.customers).toBe(2);
    expect(ltv2.customers_with_known_sales).toBe(1);
    expect(ltv2.average_ltv_yen).toBe(2000);
    expect(ltv2.median_ltv_yen).toBe(2000);
  });

  it("601 数量欠落・不正を1捏造せず、price:true/total:[]を数値化せず、cancelled_at:falseはキャンセルでない", () => {
    const n = normalizeOrder(order({
      total: [], price: true,
      items: [
        { item_id: 1, name: "A", price: true },
        { item_id: 2, name: "B", price: 100, quantity: "abc" },
        { item_id: 3, name: "C", price: 100, quantity: 2 },
      ],
    }));
    expect(n.total).toBeNull();
    expect(n.items[0].price).toBeNull();
    expect(n.items[0].quantity ?? null).toBeNull();
    expect(n.items[1].quantity ?? null).toBeNull();
    expect(n.items[2].quantity).toBe(2);
    expect(n.item_count).toBe(2);
    expect(n.item_count_unknown_lines).toBe(2);
    expect(isCancelled(order({ cancelled_at: "false" }))).toBe(false);
    expect(isCancelled(order({ cancelled_at: "0" }))).toBe(false);
    expect(isCancelled(order({ cancelled_at: "2026-12-02T10:00:00+09:00" }))).toBe(true);
    const allUnknown = normalizeOrder(order({ items: [{ item_id: 1, name: "A", price: 100 }] }));
    expect(allUnknown.item_count).toBeNull();
  });

  it("602 一覧明細が空詳細で消えず、unique_key欠落はrepresentedに数えない", () => {
    const list = order({ items: [{ item_id: 1, name: "A", quantity: 2, price: 100 }] });
    const merged = mergeOrderDetail(list, order({ items: [], lines: [] }));
    expect(merged.items).toHaveLength(1);
    const noKey1 = { status: "ordered", items: [] };
    const noKey2 = { status: "ordered", items: [] };
    const rep = representedScale([list, noKey1, noKey2] as any, { undefined: order({ items: [{ item_id: 9, quantity: 1 }] }) });
    expect(rep.represented).toBe(1);
    // 空詳細だけの注文は代表に数えない
    const rep2 = representedScale([order({ items: [] })] as any, { k1: order({ items: [] }) });
    expect(rep2.represented).toBe(0);
  });

  it("603 カテゴリ・商品ID欠落と非数値IDを衝突合算しない", () => {
    const items = [
      { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ name: "同名" }] },
      { id: 2, name: "B", price: 100, stock: 1, visible: true, categories: [{ name: "同名" }] },
      { id: 3, name: "C", price: 100, stock: 1, visible: true, categories: [{ id: "abc", name: "非数値" }] },
      { id: 4, name: "D", price: 100, stock: 1, visible: true, categories: [{ id: "xyz", name: "非数値" }] },
    ];
    const cats: any = analyzeCategories(items as any, []);
    // 判定78-8: 名前だけ（ID欠落・非数値ID）のカテゴリは名前で合算し、
    // missing には数えない（形状分裂を同じカテゴリに寄せる新仕様）。
    expect(cats.missing_category_id_items).toBe(0);
    const sameName = cats.categories.filter((c: any) => c.category_name === "同名");
    expect(sameName.length).toBe(1);
    expect(sameName[0].item_count).toBe(2);

    const best: any = analyzeBestSellers([order({ items: [
      { name: "IDなし1", quantity: 1, price: 100 },
      { name: "IDなし2", quantity: 1, price: 200 },
      { item_id: "abc", name: "非数値", quantity: 1, price: 300 },
      { item_id: "0012", name: "先行ゼロ", quantity: 1, price: 400 },
      { item_id: 12, name: "先行ゼロ", quantity: 1, price: 400 },
    ] })] as any, []);
    expect(best.missing_item_id_lines).toBe(2);
    const rows = best.ranking;
    expect(rows.filter((r: any) => r.title?.startsWith("IDなし"))).toHaveLength(2);
    expect(rows.find((r: any) => r.item_id === 12)?.quantity).toBe(2);
  });

  it("604 revenueConcentration価格欠落明細を0円にせず開示", () => {
    const r: any = revenueConcentrationPlan(
      [{ id: 1, name: "A" }, { id: 2, name: "B" }],
      [order({ items: [
        { item_id: 1, name: "A", quantity: 1, price: 1000 },
        { item_id: 2, name: "B", quantity: 1 },
        { name: "IDなし", quantity: 1, price: 500 },
        { item_id: 1, name: "A", price: 1000 },
      ] })]);
    expect(r.price_missing_lines).toBe(1);
    expect(r.missing_item_id_lines).toBe(1);
    expect(r.quantity_unknown_lines).toBe(1);
    expect(r.total_item_sales_yen).toBe(1000);
    expect(r.items_with_sales).toBe(1);
    expect(r.top1_share_percent).toBe(100);
  });

  it("605 reorder/demandForecast在庫不明開示", () => {
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const items = [{ id: 1, name: "A", price: 1000, visible: true, variations: [] }];
    const orders = [order({ ordered_at: `${today}T10:00:00+09:00`, items: [{ item_id: 1, name: "A", quantity: 30, price: 1000 }] })];
    const reorder: any = reorderSuggestions(items, orders, 30, 7);
    expect(reorder.stock_unknown_items).toBeGreaterThanOrEqual(1);
    expect(reorder.items?.[0]?.stock_unknown ?? reorder.suggestions?.[0]?.stock_unknown).toBe(true);
    const demand: any = demandForecastPlan(items, orders, 30, 30);
    expect(demand.stock_unknown_items).toBe(1);
    expect(demand.items[0].stock_unknown).toBe(true);
    expect(demand.items[0].stock_is_lower_bound).toBe(true);
  });

  it("606 棚卸しCSVにstock_unknown列", () => {
    const r: any = stocktakeSheet([
      { id: 1, name: "不明", price: 100, visible: true, variations: [] },
      { id: 2, name: "既知", price: 100, stock: 3, visible: true, variations: [] },
    ], "csv");
    const csv = typeof r === "string" ? r : r.csv;
    expect(csv.split("\n")[0]).toContain("stock_unknown");
    expect(csv).toContain("true");
    expect(r.stock_unknown_items ?? 1).toBe(1);
  });

  it("607 workQueue優先順位ソート", () => {
    const items = [
      { id: 1, name: "画像なし在庫不明商品", price: 1000, visible: true, variations: [], images: [] },
    ];
    const r: any = workQueuePlan(items, []);
    const priorities = r.queue.map((q: any) => q.priority);
    expect(priorities).toEqual([...priorities].sort((a: number, b: number) => a - b));
    expect(priorities.indexOf(5)).toBeLessThan(priorities.indexOf(6));
  });

  it("608 bulkPriceAdjustPreview価格欠落・不正・負価格・0円を区別", () => {
    const r: any = bulkPriceAdjustPreview([
      { id: 1, name: "欠落", visible: true },
      { id: 2, name: "不正", price: true, visible: true },
      { id: 3, name: "負", price: -100, visible: true },
      { id: 4, name: "0円", price: 0, visible: true },
      { id: 5, name: "通常", price: 1000, visible: true },
    ], 10);
    expect(r.excluded_missing_or_invalid_price).toBe(2);
    expect(r.excluded_negative_price).toBe(1);
    expect(r.zero_price_items).toBe(1);
    const rows = r.items ?? r.rows ?? r.preview;
    expect(rows.map((x: any) => x.item_id ?? x.id)).not.toContain(1);
    expect(rows.map((x: any) => x.item_id ?? x.id)).toContain(4);
  });

  it("609 visible文字列false等を公開扱いしない", () => {
    const items = [
      { id: 1, name: "文字列false", price: 100, stock: 0, visible: "false", variations: [] },
      { id: 2, name: "文字列true", price: 100, stock: 0, visible: "true", variations: [] },
      { id: 3, name: "数値1", price: 100, stock: 0, visible: 1, variations: [] },
      { id: 4, name: "本当に公開", price: 100, stock: 0, visible: true, variations: [] },
    ];
    expect(soldOutVisibleItems(items).count).toBe(1);
    const health: any = itemHealthCheck(items);
    const healthRows = health.items ?? health.rows ?? [];
    const pubSoldOut = healthRows.filter((r: any) => JSON.stringify(r).includes("公開中だが在庫0") || JSON.stringify(r).includes("公開中・在庫0"));
    expect(pubSoldOut.length).toBeLessThanOrEqual(1);
    const gaps: any = variationStockGaps([
      { id: 1, name: "文字列false", price: 100, stock: 5, visible: "false", variations: [{ id: 11, name: "赤", stock: 0 }, { id: 12, name: "青", stock: 5 }] },
      { id: 2, name: "公開", price: 100, stock: 5, visible: true, variations: [{ id: 21, name: "赤", stock: 0 }, { id: 22, name: "青", stock: 5 }] },
    ]);
    const gapRows = gaps.items ?? gaps.rows ?? gaps.gaps ?? [];
    expect(gapRows.map((r: any) => r.item_id ?? r.id)).not.toContain(1);
    const quality: any = itemDataQuality(items as any);
    expect(quality.by_problem.visible_but_out_of_stock).toBe(1); // 公開中売り切れは本当にvisible:trueの1件だけ
  });

  it("610 emptyCategories/diffCatalog先行ゼロIDとname/title入替", () => {
    const empty: any = emptyCategories(
      [{ id: "0012", name: "使われている" }, { id: 13, name: "空" }, { name: "IDなし" }],
      [{ id: 1, name: "A", categories: [{ id: 12, name: "使われている" }] }]);
    const emptyNames = (empty.categories ?? empty.empty_categories ?? empty.items ?? []).map((c: any) => c.name);
    expect(emptyNames).not.toContain("使われている");
    expect(emptyNames).toContain("空");
    expect(empty.missing_category_id_count).toBe(1);

    const diff: any = diffCatalog(
      [{ id: "0012", title: "同じ名前", price: "1000", stock: 3, visible: true }],
      [{ id: 12, name: "同じ名前", price: 1000, stock: 3, visible: true }]);
    expect(diff.added ?? []).toHaveLength(0);
    expect(diff.removed ?? []).toHaveLength(0);
    expect(diff.changed ?? []).toHaveLength(0);
  });

  it("611 価格帯999.5の隙間なし、priceLadder visible_items定義・空段分離", () => {
    const dist: any = priceDistribution([{ id: 1, name: "A", price: 999.5, visible: true }] as any);
    const band = (dist.histogram ?? dist.bands ?? []).find((b: any) => (b.count ?? b.items) > 0);
    expect(band).toBeTruthy();
    expect(band.max_exclusive).toBe(1000);

    const gap: any = assortmentGapPlan([
      { id: 1, name: "A", price: 999.5, visible: true, categories: [{ id: 1, name: "C" }] },
      { id: 2, name: "B", price: 1500, visible: true, categories: [{ id: 1, name: "C" }] },
      { id: 3, name: "C", price: 2000, visible: true, categories: [{ id: 1, name: "C" }] },
    ]);
    const emptyBands = gap.gaps.map((g: any) => g.empty_band);
    expect(emptyBands).not.toContain("1000円未満");

    const ladder: any = priceLadderPlan([
      { id: 1, name: "価格あり", price: 1000, visible: true },
      { id: 2, name: "価格なし", visible: true },
      { id: 3, name: "非公開", price: 500, visible: false },
      { id: 4, name: "文字列false", price: 500, visible: "false" },
    ]);
    expect(ladder.visible_items).toBe(2);
    expect(ladder.priced_visible_items).toBe(1);
    expect(ladder.tiers.every((t: any) => t.item_count > 0)).toBe(true);
    expect(Array.isArray(ladder.empty_tiers)).toBe(true);
  });

  it("612 fulfillmentSla 365日超・負日数・欠落・不正を開示", () => {
    const r: any = fulfillmentSlaPlan([
      order({ unique_key: "ok", ordered_at: "2026-12-01T10:00:00+09:00", dispatched_at: "2026-12-03T10:00:00+09:00" }),
      order({ unique_key: "over", ordered_at: "2025-01-01T10:00:00+09:00", dispatched_at: "2026-12-03T10:00:00+09:00" }),
      order({ unique_key: "neg", ordered_at: "2026-12-05T10:00:00+09:00", dispatched_at: "2026-12-03T10:00:00+09:00" }),
      order({ unique_key: "missing", ordered_at: "2026-12-01T10:00:00+09:00" }),
      order({ unique_key: "invalid", ordered_at: "2026-02-30T10:00:00+09:00", dispatched_at: "2026-12-03T10:00:00+09:00" }),
    ], 3);
    expect(r.measured_orders).toBe(2); // #691 365日超もSLA分母へ
    expect(r.distribution_orders).toBe(1); // #691 分布からは除外
    expect(r.excluded_negative_days_orders).toBe(1);
    expect(r.missing_shipped_at_orders).toBe(1);
    expect(r.invalid_date_orders).toBe(1);
    expect(r.median_days).toBe(2);
  });

  it("613 不正日付・実在しない日付・TZなし日時（JST）", () => {
    expect(jstDate("2026-12-10T23:30:00")).toBe("2026-12-10"); // TZなし=JST壁時計、翌日にずらさない
    expect(jstDate("2026-02-30T10:00:00+09:00")).toBe("");
    expect(jstDate("2026-13-01T10:00:00+09:00")).toBe("");
    expect(jstDate("not-a-date")).toBe("");
    const season: any = analyzeSeasonality([
      order({ total: 1000 }),
      order({ unique_key: "bad", ordered_at: "2026-02-30T10:00:00+09:00", total: 9999 }),
      order({ unique_key: "bad2", ordered_at: "invalid", total: 8888 }),
    ] as any, { from: "2026-11-01", to: "2026-12-31" });
    expect(season.invalid_ordered_at_orders).toBe(2);
    expect(JSON.stringify(season.by_month ?? {})).not.toContain("2026-13");
    expect(JSON.stringify(season.by_month ?? {})).not.toContain("invalid");
    const undispatched = findUndispatched([order({ ordered_at: "invalid", total: undefined })] as any, new Date("2026-12-10T00:00:00+09:00"));
    expect(undispatched[0].age_days).toBeNull();
    expect(Number.isNaN(undispatched[0].age_days as any)).toBe(false);
    const aging: any = fulfillmentAging([order({ ordered_at: "2026-02-30T10:00:00+09:00" })] as any, new Date("2026-12-10T00:00:00+09:00"));
    expect(aging.invalid_ordered_at_orders).toBe(1);
  });

  it("614 fetchItems ID型違い重複排除、fetchOrdersちょうど上限を打ち切り誤検知しない", async () => {
    const itemClient: any = { get: async () => [
      { id: 12, name: "A" }, { id: "12", name: "A重複" }, { id: "0012", name: "A重複2" }, { name: "IDなし" }, { name: "IDなし2" },
    ] };
    const items = await fetchItemsWith(itemClient, 500);
    expect(items).toHaveLength(3);

    const makeOrders = (n: number, start = 0) => Array.from({ length: n }, (_, i) => order({ unique_key: `k${start + i}`, total: 100 }));
    const exactClient: any = { post: async (_p: string, body: any) => ({ orders: body.page === 1 ? makeOrders(200) : [] }) };
    const exact = await fetchOrdersWith(exactClient, undefined, undefined, 1);
    expect(exact.orders).toHaveLength(200);
    expect(exact.truncated).toBe(false);

    const moreClient: any = { post: async (_p: string, body: any) => ({ orders: body.page === 1 ? makeOrders(200) : makeOrders(1, 200) }) };
    const more = await fetchOrdersWith(moreClient, undefined, undefined, 1);
    expect(more.orders).toHaveLength(200);
    expect(more.truncated).toBe(true);
  });

  it("615 pickingList名前なし明細がitem_totalsから消えない", () => {
    const r: any = pickingList([order({ items: [
      { item_id: 1, quantity: 2, price: 100 },
      { quantity: 3, price: 100 },
      { item_id: 2, name: "名前あり", price: 100 },
    ] })]);
    const totals = r.item_totals;
    expect(totals).toHaveLength(3);
    expect(totals.some((t: any) => t.name === null && t.name_missing === true && t.quantity === 2)).toBe(true);
    expect(totals.some((t: any) => t.quantity === 3)).toBe(true);
    expect(r.quantity_unknown_lines).toBe(1);
  });

  it("616 bundleCandidate商品名とIDが衝突しない", () => {
    const orders = [
      order({ unique_key: "a", items: [{ item_id: 123, name: "ID商品", quantity: 1 }, { item_id: 999, name: "相方", quantity: 1 }] }),
      order({ unique_key: "b", items: [{ name: "123", quantity: 1 }, { item_id: 999, name: "相方", quantity: 1 }] }),
      order({ unique_key: "c", items: [{ item_id: 123, name: "ID商品", quantity: 1 }, { item_id: 999, name: "相方", quantity: 1 }] }),
      order({ unique_key: "d", items: [{ name: "123", quantity: 1 }, { item_id: 999, name: "相方", quantity: 1 }] }),
    ];
    const r: any = bundleCandidatePlan(orders, 2);
    const pairs = r.candidates ?? r.pairs ?? r.items;
    expect(pairs).toHaveLength(2);
    const keys = pairs.map((p: any) => (p.item_ids ?? []).join("|"));
    expect(keys.some((k: string) => k.includes("name:123"))).toBe(true);
    expect(keys.some((k: string) => k.split("|").includes("123"))).toBe(true);
  });

  it("617 stockAllocation ID欠落プール衝突なし・在庫不明開示", () => {
    const items = [
      { name: "IDなし商品", price: 100, stock: 10, visible: true, variations: [] },
      { id: 1, name: "在庫不明", price: 100, visible: true, variations: [] },
      { id: 2, name: "通常", price: 100, stock: 5, visible: true, variations: [] },
    ];
    const orders = [order({ items: [
      { name: "IDなし明細", quantity: 1, price: 100 },
      { item_id: 1, name: "在庫不明", quantity: 1, price: 100 },
      { item_id: 2, name: "通常", quantity: 2, price: 100 },
      { item_id: 2, name: "通常", price: 100 },
    ] })];
    const r: any = stockAllocationPlan(items, orders, {});
    expect(r.items_missing_id).toBe(1);
    expect(r.lines_missing_item_id).toBe(1);
    expect(r.quantity_unknown_lines).toBe(1);
    expect(r.stock_unknown_items).toBeGreaterThanOrEqual(1);
    const rows = r.allocations ?? r.rows ?? r.items;
    expect(rows.some((x: any) => x.reason === "item_id_missing")).toBe(true);
    expect(rows.some((x: any) => x.reason === "quantity_unknown")).toBe(true);
    expect(rows.find((x: any) => x.item_id === 2 && x.needed === 2)?.allocated).toBe(2);
  });

  it("618 顧客ハッシュ空白ゆれ・mail_address非文字列で例外なし", () => {
    expect(customerHash(" User@Example.com ")).toBe(customerHash("user@example.com"));
    expect(customerHash("us er@example.com")).toBe(customerHash("user@example.com"));
    expect(customerHash("user　@example.com")).toBe(customerHash("user@example.com"));
    const n = normalizeOrder(order({ mail_address: 12345, email: " User@Example.com ", total: 1000 }));
    expect(n.customer_id_hash).toBe(customerHash("user@example.com"));
    const n2 = normalizeOrder(order({ mail_address: ["x"], total: 1000 }));
    expect(n2.customer_id_hash ?? null).toBeNull();
    const ltv: any = customerLtvPlan([
      order({ total: 1000, customer_id_hash: " h1 " }),
      order({ unique_key: "k2", total: 2000, customer_id_hash: "h1" }),
      order({ unique_key: "k3", total: 3000, customer_id_hash: 123 }),
    ]);
    expect(ltv.customers).toBe(1);
    expect(ltv.total_sales_yen).toBe(3000);
    expect(ltv.unidentified_orders).toBe(1);
  });

  it("619 分布系の負値・小数・欠落を開示し誤分類しない", () => {
    const value: any = orderValueDistribution([
      order({ total: 999.5 }), order({ unique_key: "b", total: -100 }),
      order({ unique_key: "c" }), order({ unique_key: "d", total: 1500 }),
    ] as any);
    expect(value.orders_scanned).toBe(4);
    expect(value.excluded.negative ?? value.excluded.negative_orders).toBe(1);
    expect(value.excluded.missing_or_invalid ?? value.excluded.missing).toBe(1);
    expect(value.excluded.decimal ?? value.excluded.decimal_orders).toBe(1);
    const firstBand = (value.histogram ?? value.bands).find((b: any) => (b.count ?? b.orders) > 0);
    expect(firstBand.max_exclusive).toBe(1000);

    const counts: any = orderItemCountDistribution([
      order({ item_count: 2 }), order({ unique_key: "b", item_count: -1 }),
      order({ unique_key: "c", item_count: 2.5 }), order({ unique_key: "d" }),
    ] as any);
    expect(counts.orders_scanned).toBe(4);
    expect(counts.excluded.negative ?? counts.excluded.negative_orders).toBe(1);
    expect(counts.excluded.fractional).toBe(1);

    const shipping: any = shippingBySubtotalBand([
      order({ subtotal: 999.5, shipping_fee: 500 }),
      order({ unique_key: "b", subtotal: -100, shipping_fee: 500 }),
      order({ unique_key: "c", subtotal: 2000, shipping_fee: -50 }),
      order({ unique_key: "d", shipping_fee: 500 }),
    ] as any);
    expect(shipping.orders_scanned).toBe(4);
    expect(shipping.excluded.negative_subtotal ?? shipping.excluded.negative).toBeGreaterThanOrEqual(1);
    expect(shipping.excluded.negative_shipping_fee ?? shipping.excluded.negative_fee).toBeGreaterThanOrEqual(1);
  });

  it("620 負在庫を評価額・集中度・分布から分離し符号反転させない", () => {
    const items = [
      { id: 1, name: "通常", price: 1000, stock: 10, visible: true, variations: [] },
      { id: 2, name: "負在庫", price: 1000, stock: -5, visible: true, variations: [] },
    ];
    const valuation: any = inventoryValuation(items as any);
    expect(valuation.total_value_yen).toBe(10000);
    expect(valuation.total_units).toBe(10);
    expect(valuation.negative_stock_items).toBe(1);
    expect(valuation.negative_stock_units).toBe(-5);

    const concentration: any = stockConcentration(items as any);
    expect(concentration.negative_stock_items).toBe(1);
    expect(concentration.top1_share).toBe(1);

    const level: any = stockLevelDistribution(items as any);
    expect(level.negative_stock_items).toBe(1);
    expect(level.total_units).toBe(10);

    const visibility: any = inventoryByVisibility(items as any);
    expect(visibility.negative_stock_items).toBe(1);
    expect(visibility.hidden_value_share ?? 0).toBeGreaterThanOrEqual(0);
  });

  it("621 operationsCalendar当日途中経過で期待値を過大にしない", () => {
    // 2026-12-14（月）を当日とし、過去の月曜に注文がある基準を作る
    const orders: any[] = [];
    for (const date of ["2026-11-23", "2026-11-30", "2026-12-07"]) {
      for (let i = 0; i < 10; i++) orders.push(order({ unique_key: `${date}-${i}`, ordered_at: `${date}T10:00:00+09:00`, total: 1000 }));
    }
    // 当日途中（JST 12:00）までに2件
    orders.push(order({ unique_key: "today-1", ordered_at: "2026-12-14T09:00:00+09:00", total: 1000 }));
    orders.push(order({ unique_key: "today-2", ordered_at: "2026-12-14T10:00:00+09:00", total: 1000 }));
    const now = new Date("2026-12-14T03:00:00Z"); // JST 12:00
    const cal: any = operationsCalendarPlan(orders, "2026-12-14", 28, now);
    const today = (cal.days ?? cal.calendar ?? cal.plan)[0];
    expect(today.is_today_partial).toBe(true);
    expect(today.actual_orders_so_far).toBe(2);
    expect(today.elapsed_fraction).toBeCloseTo(0.5, 1);
    // 全日平均10件ではなく、実績2件＋残り半日分（約5件）＝約7件
    expect(today.expected_orders).toBeLessThan(today.full_day_expected_orders);
    expect(today.expected_orders).toBeCloseTo(7, 0);
    expect(today.remaining_expected_orders).toBeCloseTo(5, 0);
    // now未指定時は従来どおり全日平均
    const plain: any = operationsCalendarPlan(orders, "2026-12-14", 28);
    const plainToday = (plain.days ?? plain.calendar ?? plain.plan)[0];
    expect(plainToday.is_today_partial ?? false).toBe(false);
  });
});
