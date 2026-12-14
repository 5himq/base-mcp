/** v0.0.54 限界ループ判定57 集計方向 候補763〜774 の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { normalizeOrder, isCancelled } from "../src/normalize.js";
import { summarizeSales, analyzeCustomers, analyzeBestSellers, analyzeCategories } from "../src/analysis.js";
import { dispatchChecklist } from "../src/practical4.js";
import { packingSlipsMasked, stockAllocationPlan } from "../src/practical5.js";
import { shippingCapacityPlan } from "../src/practical6.js";
import { assortmentGapPlan, workQueuePlan } from "../src/practical7.js";
import { inventoryValuation, fulfillmentAging } from "../src/insights2.js";
import { stockLevelDistribution } from "../src/insights5.js";
import { reorderSuggestions, slowMovingItems, exportOrdersMasked } from "../src/practical2.js";
import { customerLtvPlan } from "../src/practical8.js";

const order = (o: any = {}) => ({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01T10:00:00+09:00", ...o });

describe("763 ステータス空白ゆれ", () => {
  it("status:' cancelled ' はキャンセルとして売上から除く", () => {
    const r: any = summarizeSales([
      order({ unique_key: "A", status: " cancelled ", total: 1000 }),
      order({ unique_key: "B", total: 500 }),
    ] as any);
    expect(r.by_status).toEqual({ cancelled: 1, ordered: 1 });
    expect(r.cancelled_count).toBe(1);
    expect(r.order_count).toBe(1);
    expect(r.total_sales).toBe(500);
  });
  it("normalizeOrder の dispatched / detail.status も空白・大小を寄せる", () => {
    expect(normalizeOrder({ status: " Dispatched " }).dispatched).toBe(true);
    expect(normalizeOrder({ status: " cancelled " }).cancelled).toBe(true);
    expect(isCancelled({ detail: { status: " Cancelled " } })).toBe(true);
  });
});

describe("764 未知・完了ステータスを未発送に入れない", () => {
  const orders = [
    order({ unique_key: "A", items: [{ item_id: 1, quantity: 1 }] }),
    order({ unique_key: "B", status: "completed", items: [{ item_id: 1, quantity: 1 }] }),
  ];
  it("dispatchChecklist / packingSlipsMasked", () => {
    const d: any = dispatchChecklist(orders as any);
    expect(d.count).toBe(1);
    expect(d.unknown_status_orders).toBe(1);
    const p: any = packingSlipsMasked(orders as any);
    expect(p.count).toBe(1);
    expect(p.unknown_status_orders).toBe(1);
  });
  it("stockAllocationPlan / shippingCapacityPlan / workQueuePlan", () => {
    const a: any = stockAllocationPlan([{ id: 1, name: "a", stock: 5 }] as any, orders as any);
    expect(a.order_count).toBe(1);
    expect(a.unknown_status_orders).toBe(1);
    const s: any = shippingCapacityPlan(orders as any, 1, "2026-12-14");
    expect(s.pending_orders).toBe(1);
    expect(s.unknown_status_orders).toBe(1);
    const w: any = workQueuePlan([], orders as any);
    expect(w.queue[0].count).toBe(1);
    expect(w.unknown_status_orders).toBe(1);
  });
});

describe("765 customer_hash 別名", () => {
  it("customer_insights で identified になる", () => {
    const r: any = analyzeCustomers([
      order({ unique_key: "A", customer_hash: "h1", total: 100 }),
      order({ unique_key: "B", customer_hash: "h1", total: 200 }),
    ] as any, (s: string) => s);
    expect(r.identified_orders).toBe(2);
    expect(r.unique_customers).toBe(1);
    expect(r.repeat_customers).toBe(1);
  });
  it("normalizeOrder が customer_id_hash へ寄せる", () => {
    expect(normalizeOrder({ customer_hash: " h1 " }).customer_id_hash).toBe("h1");
  });
});

describe("766 小数 amount が整数 quantity フォールバックを塞がない", () => {
  const detail = order({ lines: [{ item_id: 1, title: "x", amount: 1.5, quantity: 2, price: 100 }] });
  it("best_sellers は数量2・売上200", () => {
    const r: any = analyzeBestSellers([detail] as any);
    expect(r.quantity_unknown_lines).toBe(0);
    expect(r.ranking[0].quantity).toBe(2);
    expect(r.ranking[0].sales).toBe(200);
  });
  it("category_insights も数量2・売上200", () => {
    const items = [{ id: 1, name: "x", price: 100, stock: 1, visible: true, categories: [{ id: 1, name: "C" }] }];
    const r: any = analyzeCategories(items as any, [detail] as any);
    const cat = r.categories.find((c: any) => c.category_name === "C");
    expect(cat.quantity).toBe(2);
    expect(cat.sales).toBe(200);
  });
});

describe("767 不正カテゴリ要素", () => {
  it("カテゴリ別売上も「カテゴリ不明」へ寄せる", () => {
    const items = [{ id: 1, name: "x", price: 100, stock: 1, visible: true, categories: [null] }];
    const detail = order({ lines: [{ item_id: 1, amount: 2, price: 100 }] });
    const r: any = analyzeCategories(items as any, [detail] as any);
    expect(r.invalid_category_items).toBe(1);
    const unknown = r.categories.find((c: any) => c.category_name === "カテゴリ不明");
    expect(unknown.item_count).toBe(1);
    expect(unknown.sales).toBe(200);
    expect(r.categories.find((c: any) => c.category_name === "カテゴリなし")).toBeUndefined();
  });
  it("品揃えでも商品が消えず開示される", () => {
    const items = [500, 1500, 2500].map((price, i) => ({ id: i + 1, name: "x", price, stock: 1, visible: true, categories: [null] }));
    const r: any = assortmentGapPlan(items as any);
    expect(r.invalid_category_items).toBe(3);
    expect(r.categories).toBe(1);
    expect(r.gaps.some((g: any) => g.category === "カテゴリ不明")).toBe(true);
  });
});

describe("768 種類在庫の小数・負数の相殺", () => {
  const items = [{ id: 1, name: "x", price: 100, visible: true, variations: [{ stock: 1.5 }, { stock: -0.5 }] }];
  it("inventoryValuation は小数・負在庫として分離し下限扱い", () => {
    const r: any = inventoryValuation(items as any);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
    expect(r.negative_stock_units).toBe(-0.5);
    expect(r.total_units).toBe(0);
    expect(r.total_value_yen).toBe(0);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("stockLevelDistribution も区分・合計へ混ぜない", () => {
    const r: any = stockLevelDistribution(items as any);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
    expect(r.negative_stock_units).toBe(-0.5);
    expect(r.total_units).toBe(0);
    expect(Object.values(r.by_stock_level).every((n: any) => n === 0)).toBe(true);
    expect(r.total_units_is_lower_bound).toBe(true);
  });
});

describe("769 種類ID/名前の交差で割当できる", () => {
  it("商品はID+名前、明細は名前だけでも allocated=1", () => {
    const items = [{ id: 1, name: "a", stock: 0, variations: [{ id: 10, name: "赤", stock: 5 }] }];
    const orders = [order({ items: [{ item_id: 1, variation_name: "赤", quantity: 1 }] })];
    const r: any = stockAllocationPlan(items as any, orders as any);
    expect(r.allocations[0].allocated).toBe(1);
    expect(r.allocations[0].shortage).toBe(0);
  });
  it("商品は名前だけ、明細はID+名前でも allocated=1", () => {
    const items = [{ id: 1, name: "a", stock: 0, variations: [{ name: "赤", stock: 5 }] }];
    const orders = [order({ items: [{ item_id: 1, variation_id: 10, variation_name: "赤", quantity: 1 }] })];
    const r: any = stockAllocationPlan(items as any, orders as any);
    expect(r.allocations[0].allocated).toBe(1);
  });
  it("normalizeOrder の lines→items で variation_id を保持する", () => {
    const r = normalizeOrder({ lines: [{ item_id: 1, variation_id: 10, variation_name: "赤", amount: 1, price: 100 }] });
    expect(r.items[0].variation_id).toBe(10);
    expect(r.items[0].variation_name).toBe("赤");
  });
});

describe("770 不正 ordered_at が有効 created_at を塞がない", () => {
  it("ordered_at:'2026-02-30' は created_at へ倒す", () => {
    const r = normalizeOrder({ ordered_at: "2026-02-30", created_at: "2026-12-01T10:00:00+09:00" });
    expect(r.ordered_at).toBe("2026-12-01T10:00:00+09:00");
  });
  it("有効な ordered_at はそのまま", () => {
    const r = normalizeOrder({ ordered_at: "2026-12-02", created_at: "2026-12-01" });
    expect(r.ordered_at).toBe("2026-12-02");
  });
});

describe("771 空 order_items が実明細 items を隠さない", () => {
  const items = [{ id: 1, name: "a", price: 100, stock: 1, visible: true }];
  const orders = [order({ order_items: [], items: [{ item_id: 1, quantity: 10 }] })];
  it("reorder / slowMoving が明細を拾う", () => {
    const r: any = reorderSuggestions(items as any, orders as any, 30, 7);
    expect(r.count).toBe(1);
    expect(r.items[0].sold_in_period).toBe(10);
    const s: any = slowMovingItems(items as any, orders as any, 1);
    expect(s.count).toBe(0);
  });
  it("exportOrdersMasked の item_count に反映される", () => {
    const r: any = exportOrdersMasked(orders as any);
    expect(r.orders[0].item_count).toBe(10);
  });
});

describe("772 品揃え親カテゴリ合成名が出現順に依存しない", () => {
  it("子が先行しても後から来た正式名になる", () => {
    const items = [
      { id: 1, name: "a", price: 500, stock: 1, visible: true, categories: [{ id: 2, name: "子", parent_id: 9 }] },
      { id: 2, name: "b", price: 1500, stock: 1, visible: true, categories: [{ id: 9, name: "親" }] },
      { id: 3, name: "c", price: 2500, stock: 1, visible: true, categories: [{ id: 9, name: "親" }] },
    ];
    for (const list of [items, [...items].reverse()]) {
      const r: any = assortmentGapPlan(list as any);
      expect(r.gaps.some((g: any) => g.category === "親" && g.category_items === 3)).toBe(true);
      expect(r.gaps.some((g: any) => g.category === "カテゴリID 9")).toBe(false);
    }
  });
});

describe("773 LTV上位集中度が100%を超えない", () => {
  it("顧客10人各100円＋1人-900円で top10 は100%以下", () => {
    const orders = [
      ...Array.from({ length: 10 }, (_, i) => order({ unique_key: `K${i}`, customer_id_hash: `h${i}`, total: 100 })),
      order({ unique_key: "KN", customer_id_hash: "hn", total: -900 }),
    ];
    const r: any = customerLtvPlan(orders as any);
    expect(r.top10_share_percent).not.toBeNull();
    expect(r.top10_share_percent).toBeLessThanOrEqual(100);
    expect(r.top10_share_percent).toBe(100);
    expect(r.negative_ltv_customers).toBe(1);
    expect(r.negative_ltv_sales_yen).toBe(-900);
  });
});

describe("774 滞留「古い順」は同日内も実時刻順", () => {
  it("同日 01:00 が 23:00 より先に返る", () => {
    const r: any = fulfillmentAging([
      { unique_key: "late", status: "ordered", ordered_at: "2026-12-01T23:00:00+09:00" },
      { unique_key: "early", status: "ordered", ordered_at: "2026-12-01T01:00:00+09:00" },
    ] as any, new Date("2026-12-10T00:00:00+09:00"));
    expect(r.oldest.map((o: any) => o.unique_key)).toEqual(["early", "late"]);
  });
});
