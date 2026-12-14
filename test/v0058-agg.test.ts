import { describe, it, expect } from "vitest";
import { normalizeOrder, orderHasLines, representedScale, mergeOrderDetail } from "../src/normalize.js";
import { analyzeBestSellers, analyzeCategories, findLowStock } from "../src/analysis.js";
import { itemVisibilitySummary, variationCoverage } from "../src/insights4.js";
import { variationStockDistribution } from "../src/insights5.js";
import { slowMovingItems, duplicateVariationNames } from "../src/practical2.js";
import { stocktakeSheet, variationStockGaps } from "../src/practical3.js";
import { catalogToCsv, pickingList } from "../src/practical.js";
import { packingSlipsMasked, priceChangeSimulator, stockAllocationPlan } from "../src/practical5.js";
import { bundleCandidatePlan, markdownClearancePlan, shippingCapacityPlan } from "../src/practical6.js";
import { assortmentGapPlan, inventoryTurnoverPlan } from "../src/practical7.js";
import { demandForecastPlan, seasonalItemPlan, revenueConcentrationPlan } from "../src/practical8.js";

const anomaly = { id: 1, name: "A", price: 1000, stock: 10, visible: true, variations: [{ stock: 1.5 }, { stock: -0.5 }] } as any;

describe("判定61 集計: order_items のみの明細形状", () => {
  const order: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", order_items: [{ item_id: 1, title: "A", price: 100, amount: 3 }] };
  it("normalizeOrder が items/lines/item_count を生成する", () => {
    const o: any = normalizeOrder(order);
    expect(o.items[0].quantity).toBe(3);
    expect(o.lines[0].amount).toBe(3);
    expect(o.item_count).toBe(3);
    expect(o.item_count_unknown_lines).toBe(0);
  });
  it("orderHasLines / representedScale / mergeOrderDetail が order_items を明細として数える", () => {
    expect(orderHasLines(order)).toBe(true);
    expect(representedScale([order], {}).represented).toBe(1);
    const merged: any = mergeOrderDetail(order, { unique_key: "k", status: "ordered", items: [], lines: [] });
    expect(merged.order_items).toHaveLength(1);
  });
  it("best_sellers / category_insights が order_items を集計する", () => {
    const best: any = analyzeBestSellers([order]);
    expect(best.ranking[0].quantity).toBe(3);
    expect(best.ranking[0].sales).toBe(300);
    const cats: any = analyzeCategories(
      [{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 9, name: "C" }] }] as any, [order]);
    const cat = cats.categories.find((c: any) => c.category_name === "C");
    expect(cat.quantity).toBe(3);
    expect(cat.sales).toBe(300);
  });
  it("明細優先順位は items→lines→order_items で、非配列明細で例外にしない", () => {
    const conflict: any = { status: "ordered", items: [{ item_id: 1, quantity: 2, price: 100 }], lines: [{ item_id: 1, amount: 9, price: 100 }], order_items: [{ item_id: 1, amount: 7, price: 100 }] };
    expect((analyzeBestSellers([conflict]) as any).ranking[0].quantity).toBe(2);
    const weird: any = { status: "ordered", items: "abc", lines: [{ item_id: 1, amount: 4, price: 100 }] };
    expect((analyzeBestSellers([weird]) as any).ranking[0].quantity).toBe(4);
    expect((analyzeBestSellers([{ status: "ordered", lines: "abc" }] as any) as any).ranking).toHaveLength(0);
  });
  it("明細要素が null でも normalize が例外にならず数量不明として開示する", () => {
    const o: any = normalizeOrder({ status: "ordered", order_items: [null, { item_id: 1, amount: 2 }] });
    expect(o.item_count).toBe(2);
    expect(o.item_count_unknown_lines).toBe(1);
  });
});

describe("判定61 集計: 小数・負在庫の分離横展開", () => {
  it("slowMovingItems は異常在庫を滞留評価額へ混ぜない", () => {
    const r: any = slowMovingItems([anomaly], [], 1);
    expect(r.count).toBe(0);
    expect(r.total_inventory_value).toBe(0);
    expect(r.stock_anomaly_items).toBe(1);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
    expect(r.note).toContain("stock_anomaly_rows");
  });
  it("stockAllocationPlan は小数点数を割り当てず異常を開示する", () => {
    const r: any = stockAllocationPlan([{ id: 1, name: "A", stock: 1.5 }] as any,
      [{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 2 }] }] as any);
    expect(r.allocations[0].allocated).toBe(1);
    expect(r.allocations[0].shortage).toBe(1);
    expect(r.allocations[0].stock_anomaly).toBe(true);
    expect(r.stock_anomaly_items).toBe(1);
    expect(r.stock_anomaly_allocations).toBe(1);
  });
  it("itemVisibilitySummary は相殺で正味正の非公開商品を hidden_with_stock に数えない", () => {
    const r: any = itemVisibilitySummary([{ ...anomaly, visible: false }]);
    expect(r.hidden_with_stock).toBe(0);
    expect(r.hidden_stock_anomaly).toBe(1);
  });
  it("variationStockGaps は合計一致でも小数種類在庫を開示する", () => {
    const r: any = variationStockGaps([{ id: 1, name: "A", visible: true, stock: 1, variations: [{ id: 1, name: "赤", stock: 1.5 }, { id: 2, name: "青", stock: -0.5 }] }] as any);
    expect(r.items[0].mismatch).toBe(false);
    expect(r.items[0].decimal_stock_variations).toHaveLength(2);
    expect(r.items[0].negative_stock_variations).toHaveLength(1);
  });
  it("stocktakeSheet は相殺在庫にも decimal/negative フラグを出す", () => {
    const r: any = stocktakeSheet([anomaly], "json");
    expect(r.items[0].system_stock).toBe(1);
    expect(r.items[0].decimal_stock).toBe(true);
    expect(r.items[0].negative_stock).toBe(true);
    expect(r.decimal_stock_items).toBe(1);
    const csv: any = stocktakeSheet([anomaly], "csv");
    expect(csv.csv.split("\n")[0]).toContain("decimal_stock");
  });
});

describe("判定61 集計: 負数量・数量不明の黙殺防止", () => {
  const negOrder: any = { status: "ordered", items: [{ item_id: 1, quantity: -5, price: 100 }] };
  it("packingSlipsMasked", () => {
    const r: any = packingSlipsMasked([{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, name: "A", quantity: -2 }, { item_id: 1, name: "A", quantity: 1 }] }] as any);
    expect(r.slips[0].total_quantity).toBe(1);
    expect(r.slips[0].negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-2);
    expect(r.slips[0].text).toContain("負数量");
  });
  it("priceChangeSimulator / bundleCandidatePlan / shippingCapacityPlan", () => {
    const sim: any = priceChangeSimulator([{ id: 1, name: "A", price: 1000 }] as any,
      [{ status: "ordered", items: [{ item_id: 1, quantity: -5 }, { item_id: 1 }] }] as any, 10);
    expect(sim.negative_quantity_lines).toBe(1);
    expect(sim.quantity_unknown_lines).toBe(1);
    const bundle: any = bundleCandidatePlan([{ status: "ordered", items: [{ item_id: 1, quantity: -1 }, { item_id: 2, quantity: 1 }] }] as any, 1);
    expect(bundle.negative_quantity_lines).toBe(1);
    expect(bundle.negative_quantity_units).toBe(-1);
    const cap: any = shippingCapacityPlan([{ status: "ordered", items: [{ item_id: 1, quantity: -2 }] }] as any, 10, "2026-12-14");
    expect(cap.pending_units).toBe(0);
    expect(cap.negative_quantity_lines).toBe(1);
  });
  it("markdown / turnover は数量不明・負数量を開示する", () => {
    const items = [{ id: 1, name: "A", price: 1000, stock: 10 }] as any;
    const orders = [{ status: "ordered", items: [{ item_id: 1, quantity: -5 }, { item_id: 1 }] }] as any;
    const m: any = markdownClearancePlan(items, orders, 90);
    expect(m.negative_quantity_lines).toBe(1);
    expect(m.quantity_unknown_lines).toBe(1);
    const t: any = inventoryTurnoverPlan(items, orders);
    expect(t.negative_quantity_lines).toBe(1);
    expect(t.quantity_unknown_lines).toBe(1);
  });
  it("demand / seasonal / revenue は負数量を開示する", () => {
    const today = new Date().toISOString();
    const d: any = demandForecastPlan([{ id: 1, name: "A", stock: 10 }] as any,
      [{ status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: -5 }] }] as any);
    expect(d.negative_quantity_lines).toBe(1);
    const s: any = seasonalItemPlan([{ id: 1, name: "A" }] as any,
      [{ status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: -5 }] }] as any);
    expect(s.negative_quantity_units).toBe(-5);
    const rev: any = revenueConcentrationPlan([{ id: 1, name: "A" }] as any, [negOrder]);
    expect(rev.negative_quantity_lines).toBe(1);
    expect(rev.total_item_sales_yen).toBe(0);
  });
  it("slowMovingItems は負数量明細を販売実績に数えず開示する", () => {
    const r: any = slowMovingItems([{ id: 1, name: "A", price: 100, stock: 5 }] as any, [negOrder], 1);
    expect(r.count).toBe(1);
    expect(r.negative_quantity_lines).toBe(1);
  });
});

describe("判定61 集計: 形状ゆれの誤集計・例外防止", () => {
  it("variationCoverage / variationStockDistribution は非配列 variations を種類数に化けさせない", () => {
    const cov: any = variationCoverage([{ id: 1, variations: "abcd" }] as any);
    expect(cov.with_variations).toBe(0);
    expect(cov.total_variations).toBe(0);
    expect(cov.invalid_variations_items).toBe(1);
    const dist: any = variationStockDistribution([{ id: 1, variations: "abcd" }] as any);
    expect(dist.total_variations).toBe(0);
    expect(dist.invalid_variations_items).toBe(1);
  });
  it("duplicateVariationNames は null 種類要素で例外にならない", () => {
    const r: any = duplicateVariationNames([{ id: 1, name: "A", variations: [null, { name: "赤" }, { name: "赤" }] }] as any);
    expect(r.count).toBe(1);
    expect(r.invalid_variation_elements).toBe(1);
  });
  it("catalogToCsv は null カテゴリ・非文字列名で例外や [object Object] を出さない", () => {
    const csv = catalogToCsv([{ id: 1, name: { x: 1 }, price: 100, stock: 1, identifier: { y: 2 }, categories: [null, { name: "分類" }] }]);
    expect(csv).not.toContain("[object Object]");
    expect(csv).toContain("分類");
  });
  it("pickingList は種類オブジェクト名で別種類を分ける", () => {
    const r: any = pickingList([{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [
      { item_id: 1, name: "A", quantity: 1, variation: { name: "赤" } },
      { item_id: 1, name: "A", quantity: 2, variation: { name: "青" } },
    ] }] as any);
    expect(r.item_totals).toHaveLength(2);
    expect(r.item_totals.map((t: any) => t.variation).sort()).toEqual(["赤", "青"]);
  });
  it("findLowStock は非文字列名を素通ししない", () => {
    const r = findLowStock([{ id: 1, name: { x: 1 }, stock: 10, variations: [{ id: 7, name: { y: 2 }, stock: 1 }] }] as any, 5);
    expect(r[0].item_name).toBe("");
    expect(r[0].variation_name).toBe("種類ID 7");
  });
  it("assortmentGapPlan の missing_category_id_items は要素数でなく商品数", () => {
    const r: any = assortmentGapPlan([{ id: 1, name: "A", price: 100, visible: true, categories: [{ name: "" }, { name: "" }] }] as any);
    expect(r.missing_category_id_items).toBe(1);
  });
});
