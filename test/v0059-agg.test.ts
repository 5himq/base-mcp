import { describe, it, expect } from "vitest";
import { normalizeOrder, orderHasLines, representedScale, mergeOrderDetail, undispatchedOrderState } from "../src/normalize.js";
import { analyzeBestSellers, analyzeCategories, analyzeSeasonality, analyzeShop, findUndispatched, summarizeSales } from "../src/analysis.js";
import { fulfillmentAging } from "../src/insights2.js";
import { variationImbalance } from "../src/insights3.js";
import { orderStatusBreakdown, titleLengthDistribution, variationCoverage } from "../src/insights4.js";
import { titleKeywordFrequency, variationStockDistribution } from "../src/insights5.js";
import { catalogToCsv, cloneDraftPayload, currentStock, diffCatalog, pickingList } from "../src/practical.js";
import { bulkPriceAdjustPreview } from "../src/practical2.js";
import { priceOutliers, uncategorizedItems, variationStockGaps } from "../src/practical3.js";
import { emptyCategories, variationPriceSpread } from "../src/practical4.js";
import { packingSlipsMasked } from "../src/practical5.js";
import { repeatIntervalPlan, shippingCapacityPlan } from "../src/practical6.js";
import { assortmentGapPlan, cohortRetentionPlan } from "../src/practical7.js";
import { customerLtvPlan } from "../src/practical8.js";

describe("判定62 集計 #959 details のみの明細形状", () => {
  const order: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", details: [{ item_id: 1, title: "A", price: 100, amount: 3 }] };
  it("normalizeOrder が items/lines/item_count を生成する", () => {
    const o: any = normalizeOrder(order);
    expect(o.items[0].quantity).toBe(3);
    expect(o.item_count).toBe(3);
  });
  it("orderHasLines / representedScale / mergeOrderDetail が details を明細として数える", () => {
    expect(orderHasLines(order)).toBe(true);
    expect(representedScale([order], {}).represented).toBe(1);
    const merged: any = mergeOrderDetail(order, { unique_key: "k", status: "ordered", items: [], lines: [] });
    expect(merged.details).toHaveLength(1);
  });
  it("best_sellers が details を集計する", () => {
    const best: any = analyzeBestSellers([order]);
    expect(best.ranking[0].quantity).toBe(3);
    expect(best.ranking[0].sales).toBe(300);
  });
});

describe("判定62 集計 #960 category_name/category 単独形状と要素別名", () => {
  const item: any = { id: 1, name: "A", price: 100, stock: 2, visible: true, category_name: "食品" };
  const order: any = { status: "ordered", items: [{ item_id: 1, quantity: 2, price: 100 }] };
  it("category_insights が「カテゴリなし」でなく食品へ集計する", () => {
    const cats: any = analyzeCategories([item], [order]);
    const cat = cats.categories.find((c: any) => c.category_name === "食品");
    expect(cat.sales).toBe(200);
    expect(cats.categories.some((c: any) => c.category_name === "カテゴリなし")).toBe(false);
  });
  it("uncategorized / empty_categories / CSV / assortment が同じ基準で読む", () => {
    expect((uncategorizedItems([item]) as any).count).toBe(0);
    expect((emptyCategories([{ id: 9, name: "食品" }], [item]) as any).count).toBe(0);
    expect(catalogToCsv([item])).toContain("食品");
    const gaps: any = assortmentGapPlan([item, { ...item, id: 2 }, { ...item, id: 3 }]);
    expect(gaps.categories).toBe(1);
  });
  it("category 文字列形状もカテゴリとして読む", () => {
    const s: any = { ...item, category_name: undefined, category: "食品" };
    const cats: any = analyzeCategories([s], [order]);
    expect(cats.categories[0].category_name).toBe("食品");
    expect((uncategorizedItems([s]) as any).count).toBe(0);
  });
  it("要素別名 category_id/category_name を id/name と同等に読む", () => {
    const e: any = { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ category_id: 9, category_name: "食品" }] };
    const cats: any = analyzeCategories([e], []);
    expect(cats.categories[0].category_id).toBe(9);
    expect(cats.categories[0].category_name).toBe("食品");
    expect((uncategorizedItems([e]) as any).invalid_category_element_items).toBe(0);
    expect((emptyCategories([{ id: 9, name: "食品" }], [e]) as any).count).toBe(0);
  });
});

describe("判定62 集計 #961 null種類要素・非配列 variations", () => {
  it("分布・価格差が null 要素で例外にならず開示する", () => {
    const dist: any = variationStockDistribution([{ variations: [null, { stock: 2 }] }] as any);
    expect(dist.invalid_variation_elements).toBe(1);
    expect(dist.total_units).toBe(2);
    const spread: any = variationPriceSpread([{ id: 1, variations: [null, { price: 100 }, { price: 1000 }] }]);
    expect(spread.count).toBe(1);
  });
  it("文字列 variations を種類数に化けさせない", () => {
    const imb: any = variationImbalance([{ id: 1, variations: "abcd" }] as any);
    expect(imb.invalid_variations_items).toBe(1);
    expect(imb.excluded_unknown_stock_items).toBe(0);
    const gaps: any = variationStockGaps([{ id: 1, stock: 1, variations: "abcd" }]);
    expect(gaps.invalid_variations_items).toBe(1);
  });
  it("coverage は null 要素を種類数に数えない", () => {
    const cov: any = variationCoverage([{ variations: [null] }] as any);
    expect(cov.with_variations).toBe(0);
    expect(cov.invalid_variation_elements).toBe(1);
  });
  it("gaps は null 要素を開示する", () => {
    const gaps: any = variationStockGaps([{ id: 1, stock: 3, variations: [null, { stock: 3 }] }]);
    expect(gaps.invalid_variation_elements).toBe(1);
  });
});

describe("判定62 集計 #962 メールのみ顧客識別の横展開", () => {
  const mailOrders: any[] = [
    { status: "dispatched", ordered_at: "2026-11-01", total: 1000, customer: { mail_address: "a@example.com" } },
    { status: "dispatched", ordered_at: "2026-12-01", total: 2000, customer: { mail_address: "a@example.com" } },
  ];
  it("repeat / cohort / LTV がメールのみ顧客を識別する", () => {
    const rep: any = repeatIntervalPlan(mailOrders);
    expect(rep.customers_with_hash).toBe(1);
    expect(rep.repeat_customers).toBe(1);
    expect(rep.unidentified_orders).toBe(0);
    const coh: any = cohortRetentionPlan(mailOrders);
    expect(coh.customers_with_hash).toBe(1);
    expect(coh.cohorts[0].repeaters).toBe(1);
    const ltv: any = customerLtvPlan(mailOrders);
    expect(ltv.customers).toBe(1);
    expect(ltv.total_sales_yen).toBe(3000);
  });
  it("prehash+メールとメールのみが同一顧客に結ばれる", () => {
    const mixed: any[] = [
      { status: "dispatched", ordered_at: "2026-11-01", total: 1000, customer_id_hash: "h1", customer: { mail_address: "a@example.com" } },
      { status: "dispatched", ordered_at: "2026-12-01", total: 2000, customer: { mail_address: "a@example.com" } },
    ];
    const ltv: any = customerLtvPlan(mixed);
    expect(ltv.customers).toBe(1);
    expect(ltv.total_sales_yen).toBe(3000);
    expect(ltv.unidentified_orders).toBe(0);
  });
});

describe("判定62 集計 #963 detail.status / shipped_at の発送判定統一", () => {
  it("detail.status=dispatched は発送済み、ordered は未発送", () => {
    expect(undispatchedOrderState({ status: "ordered", detail: { status: "dispatched" } })).toBe("dispatched");
    expect(undispatchedOrderState({ detail: { status: "ordered" } })).toBe("pending");
    const s: any = summarizeSales([{ status: "ordered", ordered_at: "2026-12-01", total: 1000, detail: { status: "dispatched" } }] as any);
    expect(s.undispatched_orders ?? s.undispatched ?? 0).toBe(0);
  });
  it("shipped_at / delivery.shipped_at は発送済み", () => {
    expect(undispatchedOrderState({ status: "ordered", shipped_at: "2026-12-02" })).toBe("dispatched");
    expect(undispatchedOrderState({ status: "ordered", delivery: { shipped_at: "2026-12-02" } })).toBe("dispatched");
  });
  it("状態別集計も detail.status を読む", () => {
    const b: any = orderStatusBreakdown([{ status: "ordered", detail: { status: "dispatched" } }] as any);
    expect(b.by_status[0].status).toBe("dispatched");
  });
});

describe("判定62 集計 #964/#965/#966 打ち切り・除外開示", () => {
  it("#964 packing は表示50件外の負数量も総数に数える", () => {
    const orders = Array.from({ length: 60 }, (_, i) => ({
      unique_key: `k${i}`, status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: 1, quantity: i >= 50 ? -1 : 1 }],
    }));
    const r: any = packingSlipsMasked(orders as any);
    expect(r.count).toBe(60);
    expect(r.shown).toBe(50);
    expect(r.negative_quantity_lines).toBe(10);
  });
  it("#965 picking は未知ステータスを開示する", () => {
    const r: any = pickingList([
      { unique_key: "a", status: "mystery", items: [{ item_id: 1, quantity: 1 }] },
      { unique_key: "b", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 1 }] },
    ] as any);
    expect(r.order_count).toBe(1);
    expect(r.unknown_status_orders).toBe(1);
  });
  it("#966 priceOutliers 早期returnでも除外件数を出す / bulk は shown を出す", () => {
    const o: any = priceOutliers([{ id: 1, price: 100 }, { id: 2 }, { id: 3, price: -50 }]);
    expect(o.excluded_missing_or_invalid_price).toBe(2);
    const bulk: any = bulkPriceAdjustPreview(Array.from({ length: 150 }, (_, i) => ({ id: i, price: 100 })), 10);
    expect(bulk.count).toBe(150);
    expect(bulk.shown).toBe(100);
  });
});

describe("判定62 集計 #967 clone の異常在庫・負価格・非文字列名", () => {
  it("小数・負の相殺在庫を複製先へ持ち込まない", () => {
    const p: any = cloneDraftPayload({ name: "A", price: 100, variations: [{ stock: 1.5 }, { stock: -0.5 }] }, { copy_stock: true });
    expect(p.stock).toBe(0);
    const neg: any = cloneDraftPayload({ name: "A", price: 100, stock: -5 }, { copy_stock: true });
    expect(neg.stock).toBe(0);
  });
  it("負価格は0、非文字列名は化けさせない", () => {
    const p: any = cloneDraftPayload({ name: { x: 1 }, price: -100, stock: 1 }, { copy_stock: true });
    expect(p.price).toBe(0);
    expect(p.name).toBe("商品（コピー）");
    const t: any = cloneDraftPayload({ title: "題", price: 100, stock: 2 }, { copy_stock: true });
    expect(t.name).toBe("題（コピー）");
    expect(t.stock).toBe(2);
  });
});

describe("判定62 集計 #968 diffCatalog の変更検知", () => {
  it("カテゴリ付け替え・説明変更・種類再配分を changed に出す", () => {
    const base: any = { id: 1, name: "A", price: 100, stock: 2, visible: true, categories: [{ id: 1, name: "旧" }], detail: "旧説明", variations: [{ id: 1, stock: 0 }, { id: 2, stock: 2 }] };
    const cat: any = diffCatalog([{ ...base, categories: [{ id: 2, name: "新" }] }], [base]);
    expect(cat.changed[0].fields.some((f: any) => f.field === "categories")).toBe(true);
    const det: any = diffCatalog([{ ...base, detail: "新説明" }], [base]);
    expect(det.changed[0].fields.some((f: any) => f.field === "detail")).toBe(true);
    const vars: any = diffCatalog([{ ...base, variations: [{ id: 1, stock: 2 }, { id: 2, stock: 0 }] }], [base]);
    expect(vars.changed[0].fields.some((f: any) => f.field === "variations")).toBe(true);
  });
  it("順序だけの違いは変更にしない", () => {
    const a: any = { id: 1, name: "A", price: 100, stock: 2, visible: true, categories: [{ id: 1 }, { id: 2 }] };
    const b: any = { ...a, categories: [{ id: 2 }, { id: 1 }] };
    expect((diffCatalog([b], [a]) as any).changed).toHaveLength(0);
  });
});

describe("判定62 集計 #969 created_at フォールバック", () => {
  const order: any = { unique_key: "k", status: "ordered", ordered_at: "garbage", created_at: "2026-12-01", total: 1000 };
  it("sales / seasonality / aging / undispatched が created_at へ倒す", () => {
    const s: any = summarizeSales([order]);
    expect(Object.keys(s.by_date)).toContain("2026-12-01");
    const sea: any = analyzeSeasonality([order]);
    expect(sea.by_month["2026-12"].orders).toBe(1);
    const aging: any = fulfillmentAging([order], new Date("2026-12-10T00:00:00+09:00"));
    expect(aging.invalid_ordered_at_orders).toBe(0);
    expect(aging.undispatched).toBe(1);
    const und = findUndispatched([order], new Date("2026-12-10T00:00:00+09:00"));
    expect(und[0].age_days).toBe(9);
  });
});

describe("判定62 集計 #970 名前だけ明細の一意照合", () => {
  it("best_sellers は一意な名前明細で死に筋から外す", () => {
    const best: any = analyzeBestSellers(
      [{ status: "dispatched", items: [{ name: "A", quantity: 2, price: 100 }] }] as any,
      [{ id: 1, name: "A", price: 100, stock: 5, visible: true }] as any);
    expect(best.name_matched_lines).toBe(1);
    expect(best.dead_stock_count).toBe(0);
    expect(best.ranking[0].item_id).toBe(1);
  });
  it("同名複数は結び付けず開示する", () => {
    const best: any = analyzeBestSellers(
      [{ status: "dispatched", items: [{ name: "A", quantity: 2, price: 100 }] }] as any,
      [{ id: 1, name: "A", price: 100, stock: 5, visible: true }, { id: 2, name: "A", price: 100, stock: 5, visible: true }] as any);
    expect(best.name_ambiguous_lines).toBe(1);
    expect(best.name_matched_lines).toBe(0);
  });
  it("category_insights は名前明細を本来のカテゴリへ入れる", () => {
    const cats: any = analyzeCategories(
      [{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 9, name: "C" }] }] as any,
      [{ status: "ordered", items: [{ name: "A", quantity: 2, price: 100 }] }] as any);
    const cat = cats.categories.find((c: any) => c.category_name === "C");
    expect(cat.sales).toBe(200);
    expect(cats.name_matched_lines).toBe(1);
  });
});

describe("判定62 集計 #971 同一商品ID重複行のカテゴリ和集合", () => {
  it("後行で前行の売上先カテゴリを消さない", () => {
    const items: any[] = [
      { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 1, name: "旧" }] },
      { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 2, name: "新" }] },
    ];
    const cats: any = analyzeCategories(items, [{ status: "ordered", items: [{ item_id: 1, quantity: 2, price: 100 }] }] as any);
    expect(cats.categories.find((c: any) => c.category_name === "旧").sales).toBe(200);
    expect(cats.categories.find((c: any) => c.category_name === "新").sales).toBe(200);
    expect(cats.duplicate_item_ids).toBe(1);
  });
});

describe("判定62 集計 #972/#973/#974", () => {
  it("#972 capacity は item_count 使用時も負数量を開示する", () => {
    const r: any = shippingCapacityPlan(
      [{ status: "ordered", item_count: 3, items: [{ item_id: 1, quantity: -2 }, { item_id: 1, quantity: 5 }] }] as any, 10, "2026-12-14");
    expect(r.pending_units).toBe(3);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-2);
  });
  it("#973 variation_id 別名で在庫を引ける / gaps 表示にも出す", () => {
    expect(currentStock({ variations: [null, { variation_id: 7, stock: 3 }] }, 7)).toBe(3);
    const gaps: any = variationStockGaps([{ id: 1, name: "A", stock: 0, visible: true, variations: [{ variation_id: 7, name: "赤", stock: 0 }] }]);
    expect(gaps.items[0].zero_stock_variations[0].variation_id).toBe(7);
  });
  it("#974 非文字列名・title 形状の名前正規化", () => {
    const shop: any = analyzeShop(
      [{ id: 1, name: { x: 1 }, price: 100, stock: 0, visible: true }, { id: 2, title: "題のみ", price: 100, stock: 0, visible: true }] as any, []);
    const names = shop.sold_out_visible.map((x: any) => x.item_name);
    expect(names).toContain("");
    expect(names).toContain("題のみ");
    const len: any = titleLengthDistribution([{ title: "あいうえおかきくけこさ" }] as any);
    expect(len.by_length["10-29"]).toBe(1);
    const kw: any = titleKeywordFrequency([{ title: "りんご ジュース" }] as any);
    expect(kw.distinct_keywords).toBeGreaterThan(0);
  });
});
