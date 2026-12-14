/** v0.0.55 限界ループ判定58 集計方向の回帰テスト（候補798まで前提）。 */
import { describe, it, expect } from "vitest";
import { normalizeOrder } from "../src/normalize.js";
import {
  summarizeSales, buildSalesReport, findLowStock, analyzeShop, analyzeCustomers,
  analyzeCategories, analyzeCampaign,
} from "../src/analysis.js";
import { soldOutVisibleItems, emptyCategories } from "../src/practical4.js";
import { itemDataQuality } from "../src/insights2.js";
import { shippingFeeAnalysis, stockConcentration } from "../src/insights3.js";
import { inventoryByVisibility, variationStockDistribution } from "../src/insights5.js";
import { itemHealthCheck } from "../src/practical2.js";
import { duplicateIdentifiers, uncategorizedItems } from "../src/practical3.js";
import { diffCatalog, pickingList } from "../src/practical.js";
import { stockAllocationPlan } from "../src/practical5.js";
import { assortmentGapPlan, workQueuePlan } from "../src/practical7.js";
import { customerLtvPlan, seasonalItemPlan } from "../src/practical8.js";
import { imageCount, hasImage } from "../src/images.js";
import { parseTimestampMs, isValidDateString, jstDateOf, addDaysToDateString } from "../src/dates.js";
import { runScheduledJob } from "../src/scheduler.js";

const order = (o: any = {}) => ({ unique_key: "K", status: "ordered", ordered_at: "2026-12-01T10:00:00+09:00", ...o });
const detail = "説明文です説明文です説明文です説明文です";

describe("判定58-1 種類在庫相殺を売り切れにしない", () => {
  const item: any = { id: 1, name: "相殺", price: 100, stock: 0, visible: true, detail, identifier: "X1",
    images: [{ url: "u" }], variations: [{ stock: 1 }, { stock: -1 }] };
  it("soldOutVisibleItems は負在庫として分離開示する", () => {
    const r: any = soldOutVisibleItems([item]);
    expect(r.count).toBe(0);
    expect(r.negative_stock_visible_items).toBe(1);
    expect(r.negative_stock_items[0].item_id).toBe(1);
  });
  it("analyzeShop は売り切れでなく負在庫として開示する", () => {
    const r: any = analyzeShop([item], []);
    expect(r.sold_out_visible_total).toBe(0);
    expect(r.negative_stock_visible_total).toBe(1);
    expect(r.negative_stock_count).toBe(1);
  });
  it("workQueuePlan は在庫0タスクでなく負在庫タスクにする", () => {
    const lowAnomaly: any = { id: 2, name: "僅少相殺", price: 100, visible: true, variations: [{ stock: 4 }, { stock: -1 }] };
    const r: any = workQueuePlan([item, lowAnomaly], []);
    expect(r.queue.find((q: any) => q.task.includes("在庫0"))).toBeUndefined();
    expect(r.queue.find((q: any) => q.task.includes("在庫僅少"))).toBeUndefined();
    expect(r.queue.find((q: any) => q.task.includes("負在庫"))?.count).toBe(2);
  });
  it("itemDataQuality / itemHealthCheck は負在庫のみ", () => {
    const dq: any = itemDataQuality([item]);
    expect(dq.by_problem.visible_but_out_of_stock).toBeUndefined();
    expect(dq.by_problem.negative_stock).toBe(1);
    const hc: any = itemHealthCheck([item]);
    const issues = hc.items_needing_attention[0].issues;
    expect(issues).toContain("負在庫");
    expect(issues).not.toContain("公開中だが在庫0");
  });
});

describe("判定58-2 小数・負在庫の相殺を集中度・可視性別・カテゴリで分離する", () => {
  const item: any = { id: 1, name: "小数相殺", price: 100, visible: true,
    variations: [{ stock: 1.5 }, { stock: -0.5 }], categories: [{ id: 11, name: "C" }] };
  it("stockConcentration", () => {
    const r: any = stockConcentration([item]);
    expect(r.total_value_yen).toBe(0);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.negative_stock_items).toBe(1);
    expect(r.negative_stock_value_yen).toBe(-50);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("inventoryByVisibility", () => {
    const r: any = inventoryByVisibility([item]);
    expect(r.visible.units).toBe(0);
    expect(r.visible.value_yen).toBe(0);
    expect(r.visible.decimal_stock_items).toBe(1);
    expect(r.visible.negative_stock_items).toBe(1);
    expect(r.visible.negative_stock_units).toBe(-0.5);
    expect(r.visible.negative_stock_value_yen).toBe(-50);
    expect(r.visible.value_is_lower_bound).toBe(true);
    expect(r.negative_stock_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("analyzeCategories の stock_units / negative / lower_bound", () => {
    const r: any = analyzeCategories([item]);
    const cat = r.categories.find((c: any) => c.category_id === 11);
    expect(cat.stock_units).toBe(0);
    expect(cat.stock_value).toBe(0);
    expect(cat.decimal_stock_count).toBe(1);
    expect(cat.negative_stock_count).toBe(1);
    expect(cat.negative_stock_units).toBe(-0.5);
    expect(cat.negative_stock_value).toBe(-50);
    expect(cat.stock_value_is_lower_bound).toBe(true);
  });
});

describe("判定58-3 findLowStock の小数・負を通常僅少にしない", () => {
  const items: any[] = [
    { id: 1, name: "小数", stock: 1.5, visible: true },
    { id: 2, name: "負", stock: -1, visible: true },
    { id: 3, name: "種類", visible: true, variations: [{ id: 1, name: "a", stock: -1 }, { id: 2, name: "b", stock: 0.5 }, { id: 3, name: "c", stock: 2 }] },
  ];
  it("正常な整数在庫だけを返す", () => {
    const low = findLowStock(items as any, 5);
    expect(low).toHaveLength(1);
    expect(low[0]).toMatchObject({ item_id: 3, variation_name: "c", stock: 2 });
  });
  it("analyzeShop.low_stock_count を水増しせず異常を開示する", () => {
    const r: any = analyzeShop(items, []);
    expect(r.low_stock_count).toBe(1);
    expect(r.decimal_stock_count).toBe(2);
    expect(r.negative_stock_count).toBe(2);
  });
  it("scheduler 件数も異常を分離する", async () => {
    const client: any = { get: async () => [
      { id: 1, stock: 0, visible: true, variations: [{ stock: 1 }, { stock: -1 }] },
      { id: 2, stock: 2, visible: true },
      { id: 3, stock: 1.5, visible: true },
    ] };
    const r = await runScheduledJob(client, { name: "j", task: "low_stock_check", schedule: "interval:30m", threshold: 5 });
    expect(r.detail.low_stock).toBe(1);
    expect(r.detail.negative_stock).toBe(1);
    expect(r.detail.decimal_stock).toBe(1);
    expect(r.summary).toContain("負在庫1件");
  });
});

describe("判定58-4 カテゴリ階層を商品またぎで祖先まで集計する", () => {
  const items: any[] = [
    { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 3, name: "孫", parent_id: 2 }] },
    { id: 2, name: "B", price: 100, stock: 1, visible: true, categories: [{ id: 2, name: "子", parent_id: 1 }] },
    { id: 3, name: "C", price: 100, stock: 1, visible: true, categories: [{ id: 1, name: "親" }] },
  ];
  it("analyzeCategories は祖父母まで商品数・売上を集計する", () => {
    const detailOrder = order({ lines: [{ item_id: 1, amount: 1, price: 100 }] });
    const r: any = analyzeCategories(items, [detailOrder] as any);
    const byId = (id: number) => r.categories.find((c: any) => c.category_id === id);
    expect(byId(3).item_count).toBe(1);
    expect(byId(2).item_count).toBe(2);
    expect(byId(1).item_count).toBe(3);
    expect(byId(1).category_name).toBe("親");
    expect(byId(1).sales).toBe(100);
    expect(byId(2).sales).toBe(100);
  });
  it("assortmentGapPlan も全商品から親子関係を収集する", () => {
    const gapItems: any[] = [
      ...[1, 2, 3].map(id => ({ id, name: "x", price: 500, stock: 1, visible: true, categories: [{ id: 3, name: "孫", parent_id: 2 }] })),
      { id: 4, name: "h", price: 500, stock: 1, visible: false, categories: [{ id: 2, name: "子", parent_id: 1 }] },
      { id: 5, name: "h", price: 500, stock: 1, visible: false, categories: [{ id: 1, name: "親" }] },
    ];
    const r: any = assortmentGapPlan(gapItems);
    expect(r.categories).toBe(3);
    expect(r.gaps.some((g: any) => g.category === "親" && g.category_items === 3)).toBe(true);
    expect(r.gaps.some((g: any) => g.category === "子" && g.category_items === 3)).toBe(true);
  });
});

describe("判定58-5 pickingList は variation_id 別行にする", () => {
  it("同名でも variation_id が違えば合算しない", () => {
    const orders = [
      order({ unique_key: "a", items: [
        { item_id: 1, name: "T", quantity: 1, variation_name: "赤", variation_id: 10 },
        { item_id: 2, name: "U", quantity: 1, variation_name: "青", variation_id: 20 },
      ] }),
      order({ unique_key: "b", items: [
        { item_id: 1, name: "T", quantity: 2, variation_name: "赤", variation_id: 11 },
        { item_id: 2, name: "U", quantity: 3, variation_name: "青" },
      ] }),
    ];
    const r: any = pickingList(orders as any);
    const t = r.item_totals.filter((x: any) => x.item_id === 1);
    expect(t).toHaveLength(2);
    expect(t.map((x: any) => [x.variation_id, x.quantity]).sort()).toEqual([[10, 1], [11, 2]]);
    // 名前だけの明細は一意な variation_id 行へ寄せる
    const u = r.item_totals.filter((x: any) => x.item_id === 2);
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ variation_id: 20, quantity: 4 });
  });
  it("lines 形状の明細も読む", () => {
    const r: any = pickingList([order({ lines: [{ item_id: 9, title: "L", amount: 2, variation_id: 5 }] })] as any);
    expect(r.item_totals[0]).toMatchObject({ item_id: 9, quantity: 2, variation_id: 5 });
  });
});

describe("判定58-6 normalizeOrder の小数数量は整数候補へ倒す", () => {
  it("items quantity:1.5, amount:2 → 2", () => {
    const n = normalizeOrder({ items: [{ item_id: 1, quantity: 1.5, amount: 2 }] });
    expect(n.items[0].quantity).toBe(2);
    expect(n.item_count).toBe(2);
    expect(n.item_count_unknown_lines).toBe(0);
  });
  it("lines amount:1.5, quantity:2 → 2", () => {
    const n = normalizeOrder({ lines: [{ item_id: 1, amount: 1.5, quantity: 2, price: 100 }] });
    expect(n.lines[0].amount).toBe(2);
    expect(n.items[0].quantity).toBe(2);
    expect(n.item_count).toBe(2);
  });
});

describe("判定58-9 summarizeSales の unknown_status_orders 分離開示", () => {
  const orders: any[] = [
    order({ unique_key: "a", total: 100 }),
    order({ unique_key: "b", status: "completed", total: 200 }),
    order({ unique_key: "c", status: "foo", total: 300 }),
    order({ unique_key: "d", status: "dispatched", total: 400 }),
    order({ unique_key: "e", status: "cancelled", total: 500 }),
  ];
  it("未知・完了ステータスを数え、売上には含める", () => {
    const r: any = summarizeSales(orders);
    expect(r.unknown_status_orders).toBe(2);
    expect(r.order_count).toBe(4);
    expect(r.total_sales).toBe(1000);
    expect(r.undispatched_count).toBe(1);
  });
  it("buildSalesReport 文面にも出す", () => {
    expect(buildSalesReport(orders)).toContain("ステータスが未知・完了等の注文: 2件");
  });
});

describe("判定58-10 shippingFeeAnalysis の負送料・負合計分離", () => {
  it("平均・無料率・比率は非負のみで計算する", () => {
    const r: any = shippingFeeAnalysis([
      { status: "ordered", amounts: { shipping_fee: 500, total: 1000 } },
      { status: "ordered", amounts: { shipping_fee: -300, total: 1000 } },
      { status: "ordered", amounts: { shipping_fee: 300, total: -1000 } },
      { status: "ordered", amounts: { shipping_fee: 0, total: 500 } },
    ] as any);
    expect(r.negative_shipping_fee_orders).toBe(1);
    expect(r.negative_shipping_fee_yen).toBe(-300);
    expect(r.negative_total_orders).toBe(1);
    expect(r.negative_total_sales_yen).toBe(-1000);
    expect(r.shipping_fee_basis_orders).toBe(3);
    expect(r.total_shipping_fee_yen).toBe(800);
    expect(r.mean_shipping_fee_yen).toBe(267);
    expect(r.free_shipping_rate).toBe(0.3333);
    expect(r.sales_denominator_orders).toBe(2);
    expect(r.shipping_fee_share_of_sales).toBe(0.3333);
  });
});

describe("判定58-11 aggregateCustomers の prehash とメール照合の併用", () => {
  it("prehash だけ／メールだけ／別 prehash でも同一顧客化する", () => {
    const r: any = analyzeCustomers([
      order({ unique_key: "a", customer_id_hash: "pre1", customer: { mail_address: "a@example.com" }, total: 100 }),
      order({ unique_key: "b", customer: { mail_address: "a@example.com" }, total: 200 }),
      order({ unique_key: "c", customer_id_hash: "pre2", customer: { mail_address: "a@example.com" }, total: 300 }),
    ] as any, (mail: string) => `mail:${mail}`);
    expect(r.identified_orders).toBe(3);
    expect(r.unique_customers).toBe(1);
    expect(r.repeat_customers).toBe(1);
    expect(r.top_repeat[0]).toMatchObject({ customer_hash: "pre1", orders: 3, total_sales: 600 });
  });
});

describe("判定58-12 customerLtvPlan の平均・中央値は正LTV基準", () => {
  it("負LTVで平均・中央値を相殺しない", () => {
    const r: any = customerLtvPlan([
      order({ unique_key: "a", customer_id_hash: "a", total: 1000 }),
      order({ unique_key: "b", customer_id_hash: "b", total: 3000 }),
      order({ unique_key: "c", customer_id_hash: "c", total: -500 }),
      order({ unique_key: "d", customer_id_hash: "d", total: 0 }),
    ] as any);
    expect(r.average_ltv_yen).toBe(2000);
    expect(r.median_ltv_yen).toBe(2000);
    expect(r.average_ltv_basis_customers).toBe(2);
    expect(r.positive_ltv_customers).toBe(2);
    expect(r.negative_ltv_customers).toBe(1);
    expect(r.negative_ltv_sales_yen).toBe(-500);
    expect(r.total_sales_yen).toBe(3500);
  });
});

describe("判定58-13 duplicateIdentifiers / uncategorizedItems の形状判定", () => {
  it("非文字列 identifier を重複誤検出しない", () => {
    const r: any = duplicateIdentifiers([
      { id: 1, name: "a", identifier: 123 },
      { id: 2, name: "b", identifier: 123 },
      { id: 3, name: "c", identifier: "123" },
      { id: 4, name: "d", identifier: "A" },
      { id: 5, name: "e", identifier: "A" },
      { id: 6, name: "f", identifier: null },
      { id: 7, name: "g", identifier: "  " },
    ] as any);
    expect(r.duplicate_count).toBe(1);
    expect(r.duplicates[0].identifier).toBe("A");
    expect(r.missing_count).toBe(2);
    expect(r.invalid_identifier_count).toBe(2);
  });
  it("不正カテゴリ要素は未設定と分ける", () => {
    const r: any = uncategorizedItems([
      { id: 1, name: "a", visible: true, categories: [] },
      { id: 2, name: "b", visible: true, categories: [null] },
      { id: 3, name: "c", visible: true, categories: [{ id: 1, name: "C" }] },
      { id: 4, name: "d", visible: true, categories: "x" },
      { id: 5, name: "e", visible: true, categories: [2] },
    ] as any);
    expect(r.count).toBe(2);
    expect(r.items.map((i: any) => i.item_id).sort()).toEqual([1, 4]);
    expect(r.invalid_category_count).toBe(2);
    expect(r.invalid_category_items.map((i: any) => i.item_id).sort()).toEqual([2, 5]);
  });
  it("emptyCategories も非オブジェクト要素を使用中と数えない", () => {
    const cats = [{ id: 1, name: "親" }, { id: 2, name: "子", parent_id: 1 }];
    expect(emptyCategories(cats as any, [{ categories: [2] }] as any).count).toBe(2);
    expect(emptyCategories(cats as any, [{ categories: [{ id: 2 }] }] as any).count).toBe(0);
  });
});

describe("判定58-14 imageCount の重複除去と全フィールド合算", () => {
  it("同一URL・同一IDは1枚、異なるフィールドの画像は合算する", () => {
    const item = {
      images: [{ url: "a" }, { url: "a" }, { url: "b" }],
      img: "a",
      image_url: "c",
      image_urls: ["c", "d"],
      image: { id: 7 },
      img_url: { id: "7" },
    };
    expect(imageCount(item)).toBe(5);
    expect(hasImage({ images: [{ url: "a" }, { url: "a" }] })).toBe(true);
    expect(imageCount({ images: [], img: "", image_url: null })).toBe(0);
  });
});

describe("判定58-15 dates の小数秒・オフセット範囲・0099年", () => {
  it("小数秒 .9999 は切り捨てる", () => {
    expect(parseTimestampMs("2026-12-01T00:00:00.9999Z")).toBe(Date.UTC(2026, 11, 1, 0, 0, 0, 999));
  });
  it("実在するオフセット範囲のみ有効", () => {
    expect(parseTimestampMs("2026-12-01T00:00:00+14:59")).toBeNull();
    expect(parseTimestampMs("2026-12-01T00:00:00+14:00")).not.toBeNull();
    expect(parseTimestampMs("2026-12-01T00:00:00-12:00")).not.toBeNull();
    expect(parseTimestampMs("2026-12-01T00:00:00-12:01")).toBeNull();
  });
  it("0099-01-01 が有効", () => {
    expect(isValidDateString("0099-01-01")).toBe(true);
    expect(jstDateOf("0099-01-01")).toBe("0099-01-01");
    expect(addDaysToDateString("0099-12-31", 1)).toBe("0100-01-01");
  });
});

describe("判定58-16 その他集計欠陥", () => {
  it("diffCatalog は同一IDの identifier 変更を changed にする", () => {
    const r: any = diffCatalog(
      [{ id: 1, identifier: "B", name: "A", price: 100, stock: 1, visible: true }],
      [{ id: 1, identifier: "A", name: "A", price: 100, stock: 1, visible: true }],
    );
    expect(r.counts).toMatchObject({ added: 0, removed: 0, changed: 1 });
    expect(r.changed[0].key).toBe("id:1");
    expect(r.changed[0].fields).toContainEqual({ field: "identifier", before: "A", after: "B" });
  });
  it("analyzeCampaign は数値形状の coupon_discount を invalid 計数する", () => {
    const r: any = analyzeCampaign([
      order({ unique_key: "a", total: 1000, coupon_discount: 500 }),
      order({ unique_key: "b", total: 1000, amounts: { total: 1000, coin_discount: "200" } }),
      order({ unique_key: "c", total: 1000, amounts: { total: 1000, coupon_discount: { amount: 100 } } }),
    ] as any);
    expect(r.invalid_discount_orders).toBe(2);
    expect(r.coupon.orders).toBe(1);
    expect(r.coupon.discount_amount).toBe(100);
  });
  it("seasonalItemPlan の最低件数は実件数基準", () => {
    const one = seasonalItemPlan([{ id: 1, name: "A" }] as any,
      [order({ items: [{ item_id: 1, quantity: 1 }] })] as any, 4) as any;
    expect(one.count).toBe(0);
    const three = seasonalItemPlan([{ id: 1, name: "A" }] as any,
      [order({ items: [{ item_id: 1, quantity: 3 }] })] as any, 4) as any;
    expect(three.count).toBe(1);
    expect(three.items[0]).toMatchObject({ total_units: 12, total_units_sampled: 3 });
  });
  it("variationStockDistribution は -0.5 を decimal にも数える", () => {
    const r: any = variationStockDistribution([
      { id: 1, variations: [{ stock: -0.5 }, { stock: 0 }, { stock: 2 }] },
    ] as any);
    expect(r.decimal_stock_variations).toBe(1);
    expect(r.negative_stock_variations).toBe(1);
    expect(r.negative_stock_units).toBe(-0.5);
    expect(r.variations).toBe(2);
    expect(r.total_units).toBe(2);
  });
  it("stockAllocationPlan の50件打ち切りを note 明示する", () => {
    const orders = Array.from({ length: 51 }, (_, i) =>
      order({ unique_key: `k${i}`, items: [{ item_id: 1, quantity: 1 }] }));
    const r: any = stockAllocationPlan([{ id: 1, name: "a", stock: 100 }] as any, orders as any);
    expect(r.order_count).toBe(51);
    expect(r.shown_orders).toBe(50);
    expect(r.allocation_truncated_orders).toBe(1);
    expect(r.note).toContain("先頭50件のみ");
    expect(r.note).toContain("残り1件");
  });
});
