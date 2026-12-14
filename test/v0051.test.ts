/** v0.0.51 集計方向 候補646〜657 の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { idValue, idKeyOf } from "../src/values.js";
import { isCancelled, normalizeOrder, hasTimestamp } from "../src/normalize.js";
import { findLowStock, analyzeCategories, analyzeBestSellers, summarizeSales, findUndispatched } from "../src/analysis.js";
import { inventoryValuation, itemDataQuality, duplicateItems, searchItemsLocal, fulfillmentAging } from "../src/insights2.js";
import { shippingFeeAnalysis, stockConcentration } from "../src/insights3.js";
import { itemVisibilitySummary, titleLengthDistribution } from "../src/insights4.js";
import { inventoryByVisibility, titleKeywordFrequency } from "../src/insights5.js";
import { reorderSuggestions, slowMovingItems, exportOrdersMasked, itemHealthCheck } from "../src/practical2.js";
import { soldOutVisibleItems, dispatchChecklist } from "../src/practical4.js";
import { priceChangeSimulator, packingSlipsMasked } from "../src/practical5.js";
import { bundleCandidatePlan } from "../src/practical6.js";

describe("646 大きな数値IDを丸めない", () => {
  it("safe integer範囲外の整数文字列は文字列のまま", () => {
    expect(idValue("9007199254740993")).toBe("9007199254740993");
    expect(idValue("0009007199254740993")).toBe("9007199254740993"); // 先行ゼロ同一視
    expect(idValue("-9007199254740993")).toBe("-9007199254740993");
    expect(idValue("9007199254740991")).toBe(9007199254740991); // 範囲内は数値
    expect(idValue("0012")).toBe(12);
    expect(idKeyOf("0009007199254740993")).toBe(idKeyOf("9007199254740993"));
  });
  it("正規化・カテゴリ・売れ筋でも大きなIDが文字列で残る", () => {
    const n = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: "9007199254740993", name: "x", price: 100, quantity: 1 }] });
    expect(n.items[0].item_id).toBe("9007199254740993");
    const best = analyzeBestSellers([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      lines: [{ item_id: "9007199254740993", title: "x", amount: 1, price: 100, total: 100 }] }] as any);
    expect(best.ranking[0].item_id).toBe("9007199254740993");
    const cats = analyzeCategories([{ id: 1, name: "a", price: 100, stock: 1, visible: true,
      categories: [{ id: "9007199254740993", name: "大" }] }] as any);
    expect(cats.categories[0].category_id).toBe("9007199254740993");
  });
});

describe("647 日時でない文字列をキャンセル/発送済みにしない", () => {
  it("hasTimestamp は解釈可能な日時か正の数値のみ", () => {
    expect(hasTimestamp("2026-12-01T10:00:00+09:00")).toBe(true);
    expect(hasTimestamp("2026-12-01")).toBe(true);
    expect(hasTimestamp(1735689600000)).toBe(true);
    for (const v of ["yes", "true", "false", "2026-02-30", "2026-13-01", "未発送", "", 0, -1, true, [], {}])
      expect(hasTimestamp(v)).toBe(false);
  });
  it("cancelled_at が日時でなければキャンセル扱いしない", () => {
    expect(isCancelled({ status: "ordered", cancelled_at: "yes" })).toBe(false);
    expect(isCancelled({ status: "ordered", cancelled_at: "2026-02-30" })).toBe(false);
    expect(isCancelled({ status: "ordered", cancelled_at: "2026-12-01T00:00:00+09:00" })).toBe(true);
    const n = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", cancelled_at: "yes" });
    expect(n.status).toBe("ordered"); expect(n.cancelled).toBe(false);
  });
  it("dispatched_at が日時でなければ未発送のまま。delivery側の有効日時へ倒す", () => {
    const n = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "発送済み" });
    expect(n.dispatched).toBe(false); expect(n.dispatched_at).toBeNull();
    const n2 = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      dispatched_at: "yes", delivery: { dispatched_at: "2026-12-02T10:00:00+09:00" } });
    expect(n2.dispatched).toBe(true); expect(n2.dispatched_at).toBe("2026-12-02T10:00:00+09:00");
    const aging = fulfillmentAging([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "yes" }] as any,
      new Date("2026-12-05T00:00:00+09:00"));
    expect(aging.undispatched).toBe(1);
    expect(findUndispatched([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "yes" }] as any)).toHaveLength(1);
    expect(dispatchChecklist([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "yes", items: [] }]).count).toBe(1);
    expect(packingSlipsMasked([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", dispatched_at: "yes", items: [] }]).count).toBe(1);
  });
});

describe("648 種類在庫一部欠落でも既知種類は種類単位判定", () => {
  it("親在庫があっても既知の種類在庫0が消えない", () => {
    const item = { id: 1, name: "a", stock: 3, visible: true,
      variations: [{ id: 1, name: "赤", stock: 0 }, { id: 2, name: "青" }] } as any;
    const low = findLowStock([item], 5);
    expect(low).toHaveLength(1);
    expect(low[0].variation_name).toBe("赤"); expect(low[0].stock).toBe(0);
  });
  it("欠落種類は不明として出さず、既知種類が閾値超なら親でも出さない", () => {
    const item = { id: 1, name: "a", stock: 1, visible: true,
      variations: [{ id: 1, name: "赤", stock: 10 }, { id: 2, name: "青" }] } as any;
    expect(findLowStock([item], 5)).toHaveLength(0);
    const noVarStock = { id: 2, name: "b", stock: 0, visible: true, variations: [{ id: 1, name: "赤" }] } as any;
    expect(findLowStock([noVarStock], 5)[0].variation_name).toBeNull(); // 種類在庫なしは親判定のまま
  });
});

describe("649 カテゴリ親合成名は正式名で上書きされる（順序非依存）", () => {
  const childFirst = [
    { id: 1, name: "a", price: 100, stock: 1, visible: true, categories: [{ id: 12, name: "子", parent_id: 11 }] },
    { id: 2, name: "b", price: 100, stock: 1, visible: true, categories: [{ id: 11, name: "正式な親", parent_id: 10 }] },
  ] as any;
  it("合成名が先に来ても正式名・parent_id に更新される", () => {
    const r = analyzeCategories(childFirst);
    const parent = r.categories.find(c => c.category_id === 11)!;
    expect(parent.category_name).toBe("正式な親");
    expect(parent.parent_category_id).toBe(10);
    expect(parent.item_count).toBe(2);
  });
  it("正式名が先でも合成名で上書きされない", () => {
    const r = analyzeCategories([...childFirst].reverse());
    const parent = r.categories.find(c => c.category_id === 11)!;
    expect(parent.category_name).toBe("正式な親");
    expect(parent.parent_category_id).toBe(10);
  });
  it("同一商品内で合成→正式の順でも更新される", () => {
    const r = analyzeCategories([{ id: 1, name: "a", price: 100, stock: 1, visible: true,
      categories: [{ id: 12, name: "子", parent_id: 11 }, { id: 11, name: "正式な親" }] }] as any);
    expect(r.categories.find(c => c.category_id === 11)!.category_name).toBe("正式な親");
  });
});

describe("650 価格欠落時は在庫評価額が下限であることを開示する", () => {
  const items = [
    { id: 1, name: "価格あり", price: 1000, stock: 2, visible: true },
    { id: 2, name: "価格なし", price: null, stock: 5, visible: true },
    { id: 3, name: "価格なし在庫0", price: null, stock: 0, visible: true },
  ] as any;
  it("inventoryValuation", () => {
    const r = inventoryValuation(items);
    expect(r.total_value_yen).toBe(2000);
    expect(r.total_is_lower_bound).toBe(true);
    expect(r.price_missing_value_items).toBe(1); // 在庫0の価格欠落は評価額に影響しない
    expect(r.note).toContain("下限");
  });
  it("stockConcentration", () => {
    const r = stockConcentration(items);
    expect(r.total_is_lower_bound).toBe(true);
    expect(r.price_missing_value_items).toBe(1);
    expect(r.note).toContain("下限");
  });
  it("inventoryByVisibility（insights5）", () => {
    const r = inventoryByVisibility(items);
    expect(r.total_is_lower_bound).toBe(true);
    expect(r.price_missing_value_items).toBe(1);
    expect(r.visible.value_is_lower_bound).toBe(true);
    expect(r.visible.price_missing_value_items).toBe(1);
  });
  it("カテゴリ stock_value", () => {
    const r = analyzeCategories(items.map((i: any) => ({ ...i, categories: [{ id: 11, name: "親" }] })));
    const cat = r.categories.find(c => c.category_id === 11)!;
    expect(cat.stock_value).toBe(2000);
    expect(cat.price_missing_count).toBe(1);
    expect(cat.stock_value_is_lower_bound).toBe(true);
  });
  it("価格が揃っていれば下限フラグは立たない", () => {
    const ok = [{ id: 1, name: "a", price: 100, stock: 2, visible: true }] as any;
    expect(inventoryValuation(ok).total_is_lower_bound).toBe(false);
    expect(stockConcentration(ok).total_is_lower_bound).toBe(false);
    expect(inventoryByVisibility(ok).total_is_lower_bound).toBe(false);
  });
});

describe("651 shipping_fee_analysis の欠落件数", () => {
  it("送料欠落と合計欠落を独立に数え、新名で開示する", () => {
    const r = shippingFeeAnalysis([
      { status: "ordered", amounts: { shipping_fee: 500, total: 1000 } },
      { status: "ordered", amounts: { total: 2000 } },               // 送料欠落
      { status: "ordered", amounts: { shipping_fee: 300 } },          // 合計欠落
      { status: "ordered", amounts: {} },                             // 両方欠落
      { status: "ordered", amounts: { shipping_fee: "abc" }, shipping_fee: 700, total: 3000 }, // firstValidNumで直下へ
    ] as any);
    expect(r.orders_shipping_fee_missing).toBe(2);
    expect(r.orders_total_missing).toBe(2); // 互換併記（送料欠落と同値）
    expect(r.total_missing_orders).toBe(2); // 合計欠落は独立計数
    expect(r.orders).toBe(3);
    expect(r.total_shipping_fee_yen).toBe(1500);
    expect(r.sales_denominator_orders).toBe(2);
  });
});

describe("652 bundleCandidatePlan の quantity_unknown_lines", () => {
  it("some短絡で取りこぼさず全明細を数える", () => {
    const r = bundleCandidatePlan([
      { status: "ordered", items: [{ item_id: 1, quantity: 1 }, { item_id: 2 }, { item_id: 3 }] },
      { status: "ordered", items: [{ item_id: 1 }, { item_id: 2, quantity: 1 }] },
      { status: "ordered", items: [{ name: "名前だけ" }] }, // ペアにならない注文の不明明細も数える
      { status: "cancelled", items: [{ item_id: 9 }] },     // キャンセル注文は数えない
    ], 1);
    expect(r.quantity_unknown_lines).toBe(4);
  });
});

describe("653 IDなし名前だけ明細をIDあり商品へ結び付ける", () => {
  const items = [{ id: 1, name: "商品A", price: 1000, stock: 1, visible: true }] as any;
  const orders = [{ status: "ordered", items: [{ name: "商品A", quantity: 10 }] }] as any;
  it("reorderSuggestions", () => {
    const r = reorderSuggestions(items, orders, 30, 7);
    expect(r.count).toBe(1);
    expect(r.items[0].sold_in_period).toBe(10);
    expect(r.name_matched_lines).toBe(1);
    expect(r.note).toContain("商品名で結び付け");
  });
  it("slowMovingItems（名前明細で売れた商品は死に筋にしない）", () => {
    const r = slowMovingItems(items, orders);
    expect(r.count).toBe(0);
    expect(r.name_matched_lines).toBe(1);
  });
  it("priceChangeSimulator", () => {
    const r = priceChangeSimulator(items, orders, 10, -1);
    expect(r.items[0].sold_quantity).toBe(10);
    expect(r.name_matched_lines).toBe(1);
    expect(r.note).toContain("商品名で結び付け");
  });
  it("ID明細と名前明細は合算される", () => {
    const mixed = [
      { status: "ordered", items: [{ item_id: 1, name: "商品A", quantity: 3 }] },
      { status: "ordered", items: [{ name: "商品A", quantity: 4 }] },
    ] as any;
    expect(reorderSuggestions(items, mixed, 30, 7).items[0].sold_in_period).toBe(7);
    expect(priceChangeSimulator(items, mixed, 10, -1).items[0].sold_quantity).toBe(7);
  });
});

describe("654 明細合計の負数を売上から分離する", () => {
  const details = [{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", lines: [
    { item_id: 1, title: "A", amount: 2, price: 1000, total: 2000 },
    { item_id: 1, title: "A", amount: 1, price: 1000, total: -500 },
    { item_id: 2, title: "B", amount: 1, price: -300 },
  ] }] as any;
  it("bestSellers", () => {
    const r = analyzeBestSellers(details);
    const a = r.ranking.find(x => x.item_id === 1)!;
    expect(a.sales).toBe(2000); // 負数で相殺しない
    expect(a.negative_sales_lines).toBe(1);
    expect(a.negative_sales_yen).toBe(-500);
    expect(r.negative_sales_lines).toBe(2);
    expect(r.negative_sales_yen).toBe(-800);
    expect(r.note).toContain("negative_sales");
  });
  it("categories", () => {
    const items = [
      { id: 1, name: "A", price: 1000, stock: 1, visible: true, categories: [{ id: 11, name: "親" }] },
      { id: 2, name: "B", price: 300, stock: 1, visible: true, categories: [{ id: 11, name: "親" }] },
    ] as any;
    const r = analyzeCategories(items, details);
    const cat = r.categories.find(c => c.category_id === 11)!;
    expect(cat.sales).toBe(2000);
    expect(cat.negative_sales_lines).toBe(2);
    expect(cat.negative_sales).toBe(-800);
    expect(r.negative_sales_lines).toBe(2);
  });
});

describe("655 負数・小数の item_count を不明として除外・開示する", () => {
  it("summarizeSales: total_items を減らさない", () => {
    const s = summarizeSales([
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 1000 }, item_count: 3 },
      { unique_key: "b", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 1000 }, item_count: -2 },
      { unique_key: "c", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 1000 }, item_count: 1.5 },
      { unique_key: "d", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 1000 } },
    ] as any);
    expect(s.total_items).toBe(3);
    expect(s.item_count_unknown_orders).toBe(3);
    expect(s.item_count_invalid_orders).toBe(2);
    expect(s.total_items_is_lower_bound).toBe(true);
  });
  it("normalize: 明細なしの負数・小数 item_count は null＋開示", () => {
    const n = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01", item_count: -3 });
    expect(n.item_count).toBeNull(); expect(n.item_count_invalid).toBe(true);
    const n2 = normalizeOrder({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: 1, name: "x", price: 100, quantity: -1 }, { item_id: 2, name: "y", price: 100, quantity: 1.5 },
              { item_id: 3, name: "z", price: 100, quantity: 2 }] });
    expect(n2.item_count).toBe(2);
    expect(n2.item_count_unknown_lines).toBe(2);
  });
  it("exportOrdersMasked: 明細再計算を優先し、負数・小数を輸出しない", () => {
    const r = exportOrdersMasked([
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01", total: 1000, item_count: -5,
        items: [{ item_id: 1, quantity: 2 }, { item_id: 2, quantity: -1 }] },
      { unique_key: "b", status: "ordered", ordered_at: "2026-12-01", total: 1000, item_count: 1.5, items: [] },
      { unique_key: "c", status: "ordered", ordered_at: "2026-12-01", total: 1000, item_count: 4, items: [] },
    ]);
    expect(r.orders[0].item_count).toBe(2);
    expect(r.orders[0].item_count_unknown_lines).toBe(1);
    expect(r.orders[1].item_count).toBeNull();
    expect(r.orders[2].item_count).toBe(4);
    expect(r.item_count_invalid_orders).toBe(2);
    const csv = exportOrdersMasked([{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01", total: 1000, item_count: -5, items: [] }], "csv");
    expect(csv.csv).not.toContain("-5");
    expect(csv.item_count_invalid_orders).toBe(1);
  });
  it("dispatchChecklist: 明細再計算＋開示", () => {
    const r = dispatchChecklist([
      { unique_key: "a", status: "ordered", ordered_at: "2026-12-01", total: 1000, item_count: -5,
        items: [{ item_id: 1, quantity: 2 }] },
    ]);
    expect(r.orders[0].item_count).toBe(2);
    expect(r.item_count_invalid_orders).toBe(1);
  });
});

describe("656 負在庫を売り切れに数えない（===0統一）", () => {
  const items = [
    { id: 1, name: "売り切れ", price: 100, stock: 0, visible: true },
    { id: 2, name: "負在庫", price: 100, stock: -3, visible: true },
    { id: 3, name: "在庫あり", price: 100, stock: 5, visible: true },
  ] as any;
  it("soldOutVisibleItems（practical4）", () => {
    const r = soldOutVisibleItems(items);
    expect(r.count).toBe(1);
    expect(r.items[0].item_id).toBe(1);
    expect(r.negative_stock_visible_items).toBe(1);
    expect(r.negative_stock_items[0].item_id).toBe(2);
  });
  it("itemVisibilitySummary（insights4）", () => {
    const r = itemVisibilitySummary(items);
    expect(r.visible_out_of_stock).toBe(1);
    expect(r.visible_negative_stock).toBe(1);
  });
  it("itemDataQuality（insights2）: 負在庫は negative_stock のみ", () => {
    const r = itemDataQuality(items);
    expect(r.by_problem.visible_but_out_of_stock).toBe(1);
    expect(r.by_problem.negative_stock).toBe(1);
    const neg = r.issues.find(i => i.item_id === 2)!;
    expect(neg.problems).not.toContain("visible_but_out_of_stock");
  });
  it("itemHealthCheck でも在庫0と負在庫を分ける", () => {
    const r = itemHealthCheck(items.map((i: any) => ({ ...i, detail: "説明文です説明文です説明文です説明文です", identifier: "X", images: [{ url: "u" }] })));
    const neg = r.items_needing_attention.find((i: any) => i.item_id === 2);
    expect(neg?.issues).toContain("負在庫");
    expect(neg?.issues).not.toContain("公開中だが在庫0");
  });
});

describe("657 商品名が非文字列でも例外にしない", () => {
  const items = [
    { id: 1, name: 12345, price: 100, stock: 1, visible: true, detail: "説明" },
    { id: 2, name: { ja: "名前" }, price: 100, stock: 1, visible: true, detail: "説明" },
    { id: 3, name: "通常商品", price: 100, stock: 1, visible: true, detail: "説明" },
    { id: 4, name: "通常商品", price: 100, stock: 1, visible: true, detail: "説明" },
  ] as any;
  it("itemDataQuality: 非文字列名は name_missing", () => {
    const r = itemDataQuality(items);
    expect(r.by_problem.name_missing).toBe(2);
    expect(r.issues.find(i => i.item_id === 1)!.item_name).toBeNull();
  });
  it("duplicateItems: 非文字列名は対象外、通常の重複は検出", () => {
    const r = duplicateItems(items);
    expect(r.duplicate_groups).toBe(1);
    expect(r.groups[0].name).toBe("通常商品");
  });
  it("searchItemsLocal: 非文字列名でも検索でき、item_name は null", () => {
    const r = searchItemsLocal(items, "説明");
    expect(r.hits).toBe(4);
    expect(r.items.find(i => i.item_id === 1)!.item_name).toBeNull();
    expect(searchItemsLocal(items, "通常").hits).toBe(2);
  });
  it("titleLengthDistribution / titleKeywordFrequency も例外なし", () => {
    expect(titleLengthDistribution(items).by_length["0"]).toBe(2);
    expect(() => titleKeywordFrequency(items)).not.toThrow();
  });
});
