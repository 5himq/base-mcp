import { describe, it, expect } from "vitest";
import { summarizeSales, analyzeSeasonality, buildSalesReport } from "../src/analysis.js";
import { orderStatusBreakdown, imageCoverage } from "../src/insights4.js";
import { itemDataQuality, duplicateItems, searchItemsLocal } from "../src/insights2.js";
import { orderItemCountDistribution, variationImbalance } from "../src/insights3.js";
import { stockLevelDistribution, variationStockDistribution } from "../src/insights5.js";
import { normalizeOrder } from "../src/normalize.js";
import { reorderSuggestions, exportOrdersMasked, itemHealthCheck } from "../src/practical2.js";
import { stocktakeSheet } from "../src/practical3.js";
import { dispatchChecklist } from "../src/practical4.js";
import { pickingList } from "../src/practical.js";
import { packingSlipsMasked, salesGoalGap, stockAllocationPlan } from "../src/practical5.js";
import { markdownClearancePlan, launchReadinessChecklist, shippingCapacityPlan, bundleCandidatePlan } from "../src/practical6.js";
import { campaignRoiPlan, inventoryTurnoverPlan, cohortRetentionPlan } from "../src/practical7.js";
import { demandForecastPlan, customerLtvPlan } from "../src/practical8.js";

describe("判定60 集計: 季節性の年表記（0999年）", () => {
  it("0埋め月キーがbyMonthと一致し売上を見込みに入れる", () => {
    const orders = [1, 2, 3].map((m) => ({
      unique_key: `k${m}`, status: "dispatched",
      ordered_at: `0999-0${m}-10T00:00:00+09:00`, amounts: { total: 30000 },
    })) as any;
    const r: any = analyzeSeasonality(orders, { from: "0999-01-01", to: "0999-03-31" });
    expect(r.next_month_simple_estimate).toBe(30000);
  });
});

describe("判定60 集計: ステータス分類のキャンセル統一", () => {
  const orders = [
    { unique_key: "a", status: "canceled", ordered_at: "2026-12-01", amounts: { total: 100 } },
    { unique_key: "b", status: "ordered", cancelled: true, ordered_at: "2026-12-01", amounts: { total: 100 } },
    { unique_key: "c", status: "ordered", cancelled_at: "2026-12-02T00:00:00+09:00", ordered_at: "2026-12-01", amounts: { total: 100 } },
    { unique_key: "d", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 100 } },
  ] as any;
  it("summarizeSales by_status", () => {
    const r = summarizeSales(orders);
    expect(r.cancelled_count).toBe(3);
    expect(r.by_status).toEqual({ cancelled: 3, ordered: 1 });
  });
  it("orderStatusBreakdown", () => {
    const r: any = orderStatusBreakdown(orders);
    expect(r.by_status).toContainEqual({ status: "cancelled", count: 3, share: 0.75 });
    expect(r.by_status.find((x: any) => x.status === "canceled")).toBeUndefined();
  });
  it("売上レポートに負合計注記", () => {
    const md = buildSalesReport([
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01", amounts: { total: -500 } },
    ] as any);
    expect(md).toContain("合計金額が負数の注文: 1件");
  });
});

describe("判定60 集計: normalize の amounts 優先と種類正規化", () => {
  it("直下の古い total/subtotal/shipping_fee で amounts を上書きしない", () => {
    const o: any = normalizeOrder({
      status: "ordered", total: 1, subtotal: 1, shipping_fee: 1,
      amounts: { total: 2000, subtotal: 1500, shipping_fee: 500 },
    });
    expect(o.total).toBe(2000);
    expect(o.amounts.total).toBe(2000);
    expect(o.subtotal).toBe(1500);
    expect(o.shipping_fee).toBe(500);
  });
  it("items の variation オブジェクトから variation_id/name を補い total を計算する", () => {
    const o: any = normalizeOrder({
      status: "ordered",
      items: [{ item_id: 1, name: "A", price: 100, quantity: 2, variation: { id: "007", name: "赤" } }],
    });
    expect(o.items[0].variation_id).toBe(7);
    expect(o.items[0].variation_name).toBe("赤");
    expect(o.items[0].total).toBe(200);
  });
  it("items/lines の種類名だけの食い違いも mismatch として開示する", () => {
    const o: any = normalizeOrder({
      status: "ordered",
      items: [{ item_id: 1, name: "A", price: 100, quantity: 1, variation_name: "赤" }],
      lines: [{ item_id: 1, title: "A", price: 100, amount: 1, variation: "青" }],
    });
    expect(o.items_lines_mismatch).toBe(true);
    expect(o.items[0].variation_name).toBe("青");
  });
});

describe("判定60 集計: 明細形状の優先順位（items→lines→order_items）", () => {
  it("reorderSuggestions は lines のみ・order_items との食い違いでも items を使う", () => {
    const items = [{ id: 1, name: "A", price: 100, stock: 1, visible: true }] as any;
    const linesOnly = [{ status: "ordered", lines: [{ item_id: 1, amount: 30 }] }] as any;
    expect(reorderSuggestions(items, linesOnly, 30, 7).items[0].sold_in_period).toBe(30);
    const conflict = [{
      status: "ordered",
      items: [{ item_id: 1, quantity: 30 }],
      order_items: [{ item_id: 1, quantity: 1 }],
    }] as any;
    expect(reorderSuggestions(items, conflict, 30, 7).items[0].sold_in_period).toBe(30);
  });
  it("exportOrdersMasked / dispatchChecklist / bundle / cohort 系が lines を読む", () => {
    const o: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 100 }, lines: [{ item_id: 1, amount: 3 }] };
    expect((exportOrdersMasked([o]) as any).orders[0].item_count).toBe(3);
    expect((dispatchChecklist([o]) as any).orders[0].item_count).toBe(3);
    const pair: any = { status: "ordered", lines: [{ item_id: 1, amount: 1 }, { item_id: 2, amount: 1 }] };
    expect(bundleCandidatePlan([pair, pair], 2).count).toBe(1);
    const c: any = cohortRetentionPlan([
      { status: "ordered", ordered_at: "2026-11-01", customer_id_hash: "h" },
      { status: "ordered", ordered_at: "2026-12-01", customer_id_hash: "h" },
    ] as any);
    expect(c.cohorts[0].repeaters).toBe(1);
  });
  it("pickingList は order_items より lines を優先する", () => {
    const orders = [{
      unique_key: "k", status: "ordered", ordered_at: "2026-12-01",
      lines: [{ item_id: 1, title: "正", amount: 2 }],
      order_items: [{ item_id: 1, title: "古", quantity: 9 }],
    }] as any;
    const r: any = pickingList(orders);
    expect(r.item_totals[0].quantity).toBe(2);
    expect(r.item_totals[0].name).toBe("正");
  });
  it("packingSlipsMasked は種類オブジェクト名を出し lines を読む", () => {
    const orders = [{
      unique_key: "k", status: "ordered", ordered_at: "2026-12-01",
      lines: [{ item_id: 1, title: "A", amount: 1, variation: { id: 7, name: "赤" } }],
    }] as any;
    const r: any = packingSlipsMasked(orders);
    expect(r.slips[0].lines[0].variation).toBe("赤");
    expect(r.slips[0].text).not.toContain("[object Object]");
  });
});

describe("判定60 集計: 小数・負在庫の横展開", () => {
  const anomaly = { id: 1, name: "A", price: 1000, stock: 10, visible: true, variations: [{ stock: 10.5 }, { stock: -0.5 }] } as any;
  it("itemDataQuality / itemHealthCheck が decimal_stock を出す", () => {
    expect((itemDataQuality([anomaly]) as any).by_problem.decimal_stock).toBe(1);
    expect((itemHealthCheck([anomaly]) as any).items_needing_attention[0].issues).toContain("小数在庫");
  });
  it("markdownClearancePlan / inventoryTurnoverPlan は異常を金額から分離する", () => {
    const m: any = markdownClearancePlan([anomaly], [], 90);
    expect(m.count).toBe(0);
    expect(m.stock_anomaly_items).toBe(1);
    const t: any = inventoryTurnoverPlan([anomaly], [], 90, 60);
    expect(t.count).toBe(0);
    expect(t.stock_anomaly_items).toBe(1);
    expect(t.total_excess_value_yen).toBe(0);
  });
  it("demandForecastPlan は異常在庫の不足数を確定しない", () => {
    const today = new Date().toISOString();
    const r: any = demandForecastPlan([anomaly], [
      { status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: 10 }] },
    ] as any, 90, 30);
    expect(r.items[0].shortfall_units).toBeNull();
    expect(r.stock_anomaly_items).toBe(1);
  });
  it("launchReadinessChecklist は小数在庫を在庫OKにしない", () => {
    const item = { ...anomaly, visible: false, detail: "あ".repeat(60), identifier: "X1", images: [{ url: "https://example.com/a.png" }] };
    const r: any = launchReadinessChecklist([item]);
    expect(r.items[0].missing.join()).toContain("小数・負在庫");
  });
  it("stockLevelDistribution は在庫不明でも小数・負を数える", () => {
    const item = { id: 1, name: "A", variations: [{ stock: 1.5 }, { stock: -0.5 }, {}] } as any;
    const r: any = stockLevelDistribution([item]);
    expect(r.stock_unknown_items).toBe(1);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
  });
});

describe("判定60 集計: 開示・分母の是正", () => {
  it("orderItemCountDistribution は除外注文を注記する", () => {
    const r: any = orderItemCountDistribution([
      { status: "ordered", item_count: 2 },
      { status: "ordered" },
      { status: "ordered", item_count: -1 },
    ] as any);
    expect(r.note).toContain("分母から除外");
  });
  it("variationImbalance は種類在庫が全て不明な商品を開示する", () => {
    const r: any = variationImbalance([{ id: 1, name: "A", variations: [{}, {}] }] as any);
    expect(r.items_with_variations).toBe(0);
    expect(r.excluded_unknown_stock_items).toBe(1);
  });
  it("variationStockDistribution は総種類数と重複計上を明示する", () => {
    const r: any = variationStockDistribution([
      { id: 1, variations: [{ stock: 1 }, { stock: -0.5 }, {}] },
    ] as any);
    expect(r.total_variations).toBe(3);
    expect(r.normal_variations).toBe(1);
    expect(r.decimal_stock_variations).toBe(1);
    expect(r.negative_stock_variations).toBe(1);
    expect(r.note).toContain("一致しません");
  });
  it("salesGoalGap / campaignRoiPlan は負合計を開示する", () => {
    const orders = [
      { status: "ordered", amounts: { total: 1000 } },
      { status: "ordered", amounts: { total: -200 } },
    ] as any;
    const g: any = salesGoalGap(orders, 10000, 10);
    expect(g.negative_total_orders).toBe(1);
    expect(g.note).toContain("負数");
    const c: any = campaignRoiPlan(orders, 1000, 30);
    expect(c.negative_total_orders).toBe(1);
    expect(c.note).toContain("負数");
  });
  it("customerLtvPlan は純合計0以下で集中度を定義しない（#737維持）", () => {
    const r: any = customerLtvPlan([
      { status: "ordered", customer_id_hash: "a", amounts: { total: 1000 } },
      { status: "ordered", customer_id_hash: "b", amounts: { total: -5000 } },
    ] as any);
    expect(r.top10_share_percent).toBeNull();
    expect(r.negative_ltv_customers).toBe(1);
  });
  it("shippingCapacityPlan は item_count_unknown_lines を下限として伝播する", () => {
    const r: any = shippingCapacityPlan([
      { status: "ordered", item_count: 2, item_count_unknown_lines: 1 },
    ] as any, 10, "2026-12-14");
    expect(r.pending_units).toBe(2);
    expect(r.quantity_unknown_lines).toBe(1);
    expect(r.pending_units_is_lower_bound).toBe(true);
  });
});

describe("判定60 集計: 非文字列名・コードと在庫不明フラグ", () => {
  it("duplicateItems / searchItemsLocal は価格・公開状態・在庫不明を正規化する", () => {
    const items = [
      { id: 1, name: "A", price: "1000", visible: "false", variations: [{ stock: 1 }, {}] },
      { id: 2, name: "A", price: "abc", visible: true, stock: 3 },
    ] as any;
    const d: any = duplicateItems(items);
    expect(d.groups[0].items[0]).toMatchObject({ price: 1000, visible: null, stock_unknown: true });
    expect(d.groups[0].items[1].price).toBeNull();
    const s: any = searchItemsLocal(items, "A");
    expect(s.items[0]).toMatchObject({ price: 1000, visible: null, stock_unknown: true });
  });
  it("imageCoverage は非文字列名を null にする", () => {
    const r: any = imageCoverage([{ id: 1, name: { x: 1 } }] as any);
    expect(r.items_without_image[0].item_name).toBeNull();
  });
  it("stocktakeSheet は非文字列 identifier を空にする", () => {
    const r: any = stocktakeSheet([{ id: 1, name: "A", identifier: { x: 1 }, stock: 1 }], "json");
    expect(r.items[0].identifier).toBe("");
  });
  it("itemHealthCheck は非文字列 identifier を商品コードなしにする", () => {
    const r: any = itemHealthCheck([
      { id: 1, name: "A", price: 100, detail: "あ".repeat(40), identifier: { x: 1 }, images: [{ url: "https://example.com/a.png" }], stock: 1 },
    ]);
    expect(r.items_needing_attention[0].issues).toContain("商品コードなし");
  });
});

describe("判定60 集計: 在庫割当のキャンセル・負数量分離", () => {
  it("キャンセル明細を割当に入れず、負数量を開示する", () => {
    const items = [{ id: 1, name: "A", stock: 10 }] as any;
    const orders = [{
      unique_key: "k", status: "ordered", ordered_at: "2026-12-01",
      items: [
        { item_id: 1, quantity: 2, status: "cancelled" },
        { item_id: 1, quantity: -1 },
        { item_id: 1, quantity: 3 },
      ],
    }] as any;
    const r: any = stockAllocationPlan(items, orders);
    expect(r.cancelled_lines).toBe(1);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-1);
    expect(r.allocations.reduce((s: number, a: any) => s + a.allocated, 0)).toBe(3);
    expect(r.shortage_count).toBe(0);
  });
});
