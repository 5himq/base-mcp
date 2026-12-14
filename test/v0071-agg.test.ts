/** 限界ループ判定74 集計方向の回帰テスト（候補1471〜1485）。 */
import { describe, it, expect } from "vitest";
import { summarizeSales, analyzeCampaign, analyzeSeasonality, analyzeBestSellers, analyzeCategories, analyzeCustomers } from "../src/analysis.js";
import { inventoryValuation } from "../src/insights2.js";
import { shippingFeeAnalysis, orderItemCountDistribution, variationImbalance, stockConcentration } from "../src/insights3.js";
import { stockLevelDistribution, shippingBySubtotalBand, variationStockDistribution, inventoryByVisibility } from "../src/insights5.js";
import { csvCell, catalogToCsv, cloneDraftPayload, parseCsv, validateItemCsv } from "../src/practical.js";
import { reorderSuggestions, slowMovingItems, itemHealthCheck } from "../src/practical2.js";
import { stocktakeSheet, duplicateIdentifiers } from "../src/practical3.js";
import { soldOutVisibleItems } from "../src/practical4.js";
import { priceChangeSimulator } from "../src/practical5.js";
import { operationsCalendarPlan, bundleCandidatePlan, markdownClearancePlan } from "../src/practical6.js";
import { inventoryTurnoverPlan, campaignRoiPlan } from "../src/practical7.js";
import { demandForecastPlan, customerLtvPlan, revenueConcentrationPlan } from "../src/practical8.js";
import { isCancelled, orderStatusKey, normalizeOrder, mergeOrderDetail, customerIdentityKeys } from "../src/normalize.js";
import { effectiveStock } from "../src/stock.js";
import { customerHashKey, dedupeItemsById, idKeyOf, tieCmp } from "../src/values.js";

const INV = "\u200b\ufeff";
const B = 1e308;
const today = new Date().toISOString();
const bigItems: any[] = [1, 2, 3].map((id) => ({
  id, name: "商品" + id, price: B, stock: 10, visible: true, identifier: "C" + id,
  categories: [{ id: 10, name: "子" }], category_id: 10, category_name: "子",
  variations: [
    { id: id * 10, name: "赤", stock: B, price: B },
    { id: id * 10 + 1, name: "青", stock: 10, price: B },
  ],
}));
const bigOrders: any[] = [1, 2, 3].map((i) => ({
  unique_key: "k" + i, status: "ordered", ordered_at: today, total: B, subtotal: B,
  shipping_fee: B, item_count: B, customer_id_hash: "h" + (i % 2),
  amounts: { total: B, subtotal: B, shipping_fee: B, coupon_discount: { amount: B } },
  items: [{ item_id: 1, name: "商品1", quantity: 10, price: B }, { item_id: 2, name: "商品2", quantity: 10, price: B }],
}));
const finiteDeep = (v: any): boolean =>
  typeof v === "number" ? Number.isFinite(v)
  : Array.isArray(v) ? v.every(finiteDeep)
  : v && typeof v === "object" ? Object.values(v).every(finiteDeep)
  : typeof v !== "string" || !/(Infinity|NaN)/.test(v);

describe("判定74 集計 候補1471 analysis合計溢れ飽和", () => {
  it("合計は飽和し平均は逐次平均で正しい", () => {
    const s = summarizeSales(bigOrders);
    expect(Number.isFinite(s.total_sales)).toBe(true);
    expect(s.average_order_value).toBe(B);
    expect(finiteDeep(analyzeCampaign(bigOrders))).toBe(true);
    expect(finiteDeep(analyzeSeasonality(bigOrders))).toBe(true);
    expect(finiteDeep(analyzeBestSellers(bigOrders, bigItems, false, B))).toBe(true);
    expect(finiteDeep(analyzeCategories(bigItems, bigOrders, B))).toBe(true);
    const c = analyzeCustomers(bigOrders, (m) => "h:" + m);
    expect(c.top_repeat.every((r) => Number.isFinite(r.total_sales))).toBe(true);
  });
});

describe("判定74 集計 候補1472 insights合計/平均/比率溢れ", () => {
  it("評価額・送料比率・平均・集中度が有限で比率も保たれる", () => {
    expect(inventoryValuation(bigItems).top.every((r: any) => Number.isFinite(r.value))).toBe(true);
    const ship = shippingFeeAnalysis(bigOrders);
    expect(Number.isFinite(ship.total_shipping_fee_yen)).toBe(true);
    expect(ship.mean_shipping_fee_yen).toBe(B);
    expect(ship.shipping_fee_share_of_sales).toBe(1);
    const cnt = orderItemCountDistribution(bigOrders);
    expect(Number.isFinite(cnt.total_items)).toBe(true);
    expect(cnt.mean_items).toBe(B);
    expect(Number.isFinite(stockLevelDistribution(bigItems).total_units)).toBe(true);
    expect(finiteDeep(shippingBySubtotalBand(bigOrders))).toBe(true);
    expect(Number.isFinite(variationStockDistribution(bigItems).total_units)).toBe(true);
    expect(finiteDeep(inventoryByVisibility(bigItems))).toBe(true);
    expect(stockConcentration(bigItems).top1_share).toBeCloseTo(1 / 3, 3);
    const imb = variationImbalance([{ id: 1, name: "A", price: 100, stock: 0, visible: true,
      variations: [{ id: 1, name: "赤", stock: B }, { id: 2, name: "青", stock: B }, { id: 3, name: "緑", stock: B }] }] as any);
    expect(imb.items[0].max_share).toBeCloseTo(1 / 3, 3);
    expect(Number.isFinite(imb.items[0].positive_stock_total)).toBe(true);
  });
});

describe("判定74 集計 候補1473 practical/normalize/stock積合計溢れ（根源飽和）", () => {
  it("明細合計・種類在庫合計・計画系の積と差が有限", () => {
    const n = normalizeOrder(bigOrders[0]);
    expect(Number.isFinite(n.items[0].total)).toBe(true);
    expect(Number.isFinite(effectiveStock(bigItems[0]))).toBe(true);
    expect(finiteDeep(slowMovingItems(bigItems, []))).toBe(true);
    const sim = priceChangeSimulator(bigItems, bigOrders, 10, 0, B);
    expect(finiteDeep(sim)).toBe(true);
    expect(sim.total_diff_yen).toBeGreaterThanOrEqual(0); // 飽和域でも符号を反転させない
    expect(finiteDeep(markdownClearancePlan(bigItems, bigOrders, 90, B))).toBe(true);
    expect(finiteDeep(inventoryTurnoverPlan(bigItems, bigOrders, 90, 60, B))).toBe(true);
    expect(finiteDeep(reorderSuggestions(bigItems, bigOrders, 10, 7, B))).toBe(true);
    expect(finiteDeep(demandForecastPlan(bigItems, bigOrders, 90, 30, B))).toBe(true);
    expect(finiteDeep(campaignRoiPlan(bigOrders, B, 30))).toBe(true);
    const ltv = customerLtvPlan(bigOrders);
    expect(finiteDeep(ltv)).toBe(true);
    expect(ltv.top10_share_percent).toBe(100);
    expect(finiteDeep(revenueConcentrationPlan(bigItems, bigOrders, B))).toBe(true);
  });
});

describe("判定74 集計 候補1474 明細名照合不可視塞ぎ横展開", () => {
  const items: any[] = [{ id: 1, name: "実名商品", price: 100, stock: 5, visible: true }];
  const orders: any[] = [{ unique_key: "a", status: "ordered", ordered_at: today,
    items: [{ name: INV, item_name: "実名商品", quantity: 3, price: 100 },
            { name: INV, title: "実名商品", quantity: 2, price: 100 }] }];
  it("不可視のみ name の後ろの item_name/title で照合する", () => {
    expect(reorderSuggestions(items, orders, 10, 7).name_matched_lines).toBe(2);
    expect(analyzeBestSellers(orders, items).ranking[0]?.quantity).toBe(5);
    expect(markdownClearancePlan(items, orders, 90).name_matched_lines).toBe(2);
    expect(demandForecastPlan(items, orders, 90, 30).name_matched_lines).toBe(2);
    expect(priceChangeSimulator(items, orders, 10).name_matched_lines).toBe(2);
    const bundle = bundleCandidatePlan([{ status: "ordered", ordered_at: today, items: [
      { name: INV, item_name: "実名商品", quantity: 1 }, { item_id: 9, name: "別商品", quantity: 1 }] }], 1);
    expect(bundle.pairs[0]?.items.some((x: any) => x.name === "実名商品")).toBe(true);
  });
});

describe("判定74 集計 候補1475 表示識別子不可視塞ぎ", () => {
  it("不可視のみ identifier は code へ倒し、混入は除去して表示する", () => {
    const items: any[] = [
      { id: INV, name: "A", price: 100, stock: 0, visible: true, identifier: INV, code: "REAL1" },
      { id: 2, name: "B", price: 100, stock: 0, visible: true, identifier: "AB\u200bCD" },
      { id: 3, name: "C", price: 100, stock: 0, visible: true, identifier: INV, code: "REAL1" },
    ];
    const sheet = stocktakeSheet(items, "json");
    expect(sheet.items.map((r: any) => r.identifier)).toContain("REAL1");
    expect(sheet.items.map((r: any) => r.identifier)).toContain("ABCD");
    expect(sheet.items.find((r: any) => r.name === "A")?.item_id).toBeNull();
    expect(duplicateIdentifiers(items).duplicate_count).toBe(1);
    expect(soldOutVisibleItems(items).items.map((r: any) => r.identifier)).toContain("REAL1");
    const csv = catalogToCsv(items);
    expect(csv).toContain("REAL1");
    expect(csv).not.toContain(INV);
    expect(itemHealthCheck([{ id: 1, name: "A", price: 100, stock: 1, visible: true, identifier: INV }])
      .items_needing_attention[0].issues).toContain("商品コードなし");
    expect(cloneDraftPayload({ name: INV, title: "実名", price: 100 }, { new_identifier: INV }).identifier).toBeUndefined();
    expect(cloneDraftPayload({ name: "実名", price: 100 }, { new_identifier: "A\u200bB" }).identifier).toBe("AB");
  });
});

describe("判定74 集計 候補1476 CSV空レコード黙殺", () => {
  it("区切り・引用符のある空レコードは残し、真の空行だけ飛ばす", () => {
    expect(parseCsv("a,b\n,\n")).toHaveLength(2);
    expect(parseCsv('a,b\n""\n')).toHaveLength(2);
    expect(parseCsv("a,b\n\n1,2\n")).toHaveLength(2);
    const r = validateItemCsv("name,price\n,\n実名,100\n");
    expect(r.ok).toBe(false);
    expect(r.total_rows).toBe(2);
    expect(r.errors.some((e) => e.row === 2)).toBe(true);
  });
});

describe("判定74 集計 候補1477 CSVヘッダー行番号", () => {
  it("先行空行がある場合もヘッダーの実物理行で報告する", () => {
    const r = validateItemCsv("\n\nname,price,foo\nA,100,x\n");
    expect(r.errors.some((e) => e.row === 3 && e.message.includes("未知のヘッダー"))).toBe(true);
    const r2 = validateItemCsv("\nfoo,bar\nA,100\n");
    expect(r2.errors.some((e) => e.row === 2 && e.message.includes("name（商品名）"))).toBe(true);
  });
});

describe("判定74 集計 候補1478 csvCell日付%/時刻/真偽/通貨保護", () => {
  it("表計算が変換する文字列様式を保護する", () => {
    for (const v of ["2026/12/01", "12/1", "2026年12月1日", "2026-12-01 10:30", "12:30", "12:30:45",
      "50%", "TRUE", "false", "¥1000", "1000円", "$1,000", "1,000", "1/2"]) {
      expect(csvCell(v), v).toContain("'");
    }
    expect(csvCell("通常の商品名")).not.toContain("'");
    expect(csvCell(123)).toBe('"123"');
  });
});

describe("判定74 集計 候補1479 CSV取込不可視除去", () => {
  it("ヘッダー・商品名・価格・説明・コードの不可視文字を除去する", () => {
    const r = validateItemCsv(`na\u200bme,pri\u200bce,detail,identifier\n商\u200b品,1\u200b00,説\u200b明,A\u200bBC\n`);
    expect(r.ok).toBe(true);
    expect(r.drafts[0]).toMatchObject({ name: "商品", price: 100, detail: "説明", identifier: "ABC" });
  });
});

describe("判定74 集計 候補1480 detail真偽フラグ証拠", () => {
  it("detail.cancelled / detail.dispatched を状態証拠にする", () => {
    expect(isCancelled({ status: "ordered", detail: { cancelled: true } })).toBe(true);
    expect(isCancelled({ status: "ordered", detail: { canceled: true } })).toBe(true);
    expect(orderStatusKey({ status: "ordered", detail: { dispatched: true } })).toBe("dispatched");
    const n = normalizeOrder({ unique_key: "a", status: "ordered", ordered_at: today, detail: { dispatched: true } } as any);
    expect(n.dispatched).toBe(true);
    expect(n.status).toBe("dispatched");
  });
});

describe("判定74 集計 候補1481 mergePlain total_price/日時ガード", () => {
  it("ネストした不正 total_price・日時で土台の実値を消さない", () => {
    const merged = mergeOrderDetail(
      { unique_key: "a", amounts: { total_price: 5000 }, payment: { paid_at: today }, delivery: { dispatched_at: today } },
      { amounts: { total_price: "garbage" }, payment: { paid_at: "garbage" }, delivery: { dispatched_at: "garbage" } });
    expect(merged.amounts.total_price).toBe(5000);
    expect(merged.payment.paid_at).toBe(today);
    expect(merged.delivery.dispatched_at).toBe(today);
  });
});

describe("判定74 集計 候補1482 dedupeItemsById後行実値補完", () => {
  it("名前だけでなく価格・在庫・コード・説明・公開状態も後行で補う", () => {
    const out = dedupeItemsById([
      { id: 1, name: INV, price: "garbage", stock: null, identifier: INV, detail: INV, visible: "yes" },
      { id: 1, name: "実名", price: 1000, stock: 5, identifier: "CODE1", detail: "実説明", visible: true },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "実名", price: 1000, stock: 5, identifier: "CODE1", detail: "実説明", visible: true });
    const slow = slowMovingItems([
      { id: 1, name: INV, price: null, stock: null, visible: true },
      { id: 1, name: "実名", price: 1000, stock: 5, visible: true },
    ], []);
    expect(slow.total_inventory_value).toBe(5000);
  });
});

describe("判定74 集計 候補1483 prehash大小統一", () => {
  it("大文字小文字ゆれの prehash を同一顧客にする", () => {
    expect(customerHashKey({ customer_id_hash: "ABC123" })).toBe("abc123");
    const orders: any[] = [
      { unique_key: "a", status: "ordered", ordered_at: today, total: 100, customer_id_hash: "ABC123" },
      { unique_key: "b", status: "ordered", ordered_at: today, total: 200, customer_id_hash: "abc123" },
    ];
    expect(analyzeCustomers(orders, (m) => "h:" + m).unique_customers).toBe(1);
    const keys = customerIdentityKeys(orders);
    expect(keys[0]).not.toBeNull();
    expect(keys[0]).toBe(keys[1]);
  });
});

describe("判定74 集計 候補1484 operationsCalendar期間逆転", () => {
  it("当日・periodDays=1 で逆転期間を作らず昨日を基準に混ぜない", () => {
    const now = new Date("2026-12-14T03:00:00Z"); // JST 12:00
    const orders: any[] = [
      { unique_key: "y", status: "ordered", ordered_at: "2026-12-13T10:00:00+09:00", total: 1000 },
      { unique_key: "t", status: "ordered", ordered_at: "2026-12-14T09:00:00+09:00", total: 500 },
    ];
    const r = operationsCalendarPlan(orders, "2026-12-14", 1, now);
    expect(r.baseline_days).toBe(0);
    expect(r.baseline_period.from <= r.baseline_period.to).toBe(true);
    expect(r.days[0].actual_orders_so_far).toBe(1);
    expect(r.days[0].full_day_expected_orders).toBe(0);
    expect(r.days[0].expected_orders).toBe(1);
  });
});

describe("判定74 集計 候補1485 tieCmp巨大ID/idKey末尾ドット", () => {
  it("巨大整数IDを数値順に並べ、末尾ドットIDを同一視する", () => {
    const small = { id: "9".repeat(30), name: "A" };
    const large = { id: "1" + "0".repeat(30), name: "B" };
    expect(tieCmp(small, large)).toBeLessThan(0);
    expect(tieCmp(large, small)).toBeGreaterThan(0);
    expect([large, small].sort(tieCmp)).toEqual([small, large]);
    expect(idKeyOf("12.")).toBe("12");
    expect(idKeyOf("12.e2")).toBe("1200");
    expect(idKeyOf("1.50")).toBe(idKeyOf(1.5));
  });
});
