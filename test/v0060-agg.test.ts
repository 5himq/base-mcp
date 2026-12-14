import { describe, it, expect } from "vitest";
import { normalizeOrder, customerIdentityKeys } from "../src/normalize.js";
import { analyzeBestSellers, analyzeCampaign, analyzeCustomers, findLowStock, summarizeSales } from "../src/analysis.js";
import { variationImbalance } from "../src/insights3.js";
import { imageCoverage, variationCoverage } from "../src/insights4.js";
import { diffCatalog } from "../src/practical.js";
import { exportOrdersMasked, reorderSuggestions } from "../src/practical2.js";
import { uncategorizedItems } from "../src/practical3.js";
import { dispatchChecklist, emptyCategories } from "../src/practical4.js";
import { itemCopyFixPreview, priceChangeSimulator, stockAllocationPlan } from "../src/practical5.js";
import { bundleCandidatePlan, markdownClearancePlan, operationsCalendarPlan, repeatIntervalPlan } from "../src/practical6.js";
import { assortmentGapPlan, cohortRetentionPlan } from "../src/practical7.js";
import { customerLtvPlan, fulfillmentSlaPlan } from "../src/practical8.js";

describe("判定63 集計 運営カレンダーの不正日付", () => {
  it("不正な注文日時があっても結果が消えず件数開示される", () => {
    const r: any = operationsCalendarPlan([
      { status: "ordered", ordered_at: "garbage", total: 100 },
      { status: "ordered", ordered_at: "2026-12-01", total: 100 },
    ] as any, "2026-12-14", 90);
    expect(r).toBeDefined();
    expect(r.days).toHaveLength(7);
    expect(r.invalid_ordered_at_orders).toBe(1);
  });
});

describe("判定63 集計 カテゴリ形状の統一", () => {
  it("assortment は category オブジェクト単独形状を「未分類」にしない", () => {
    const items = [1, 2, 3].map(id => ({ id, name: "A" + id, price: 500, visible: true, category: { id: 9, name: "食品" } }));
    const r: any = assortmentGapPlan(items as any);
    expect(r.categories).toBe(1);
    expect(r.gaps.length).toBeGreaterThan(0);
    expect(r.gaps.every((g: any) => g.category === "食品")).toBe(true);
  });
  it("uncategorized はフォールバックカテゴリがある商品をカテゴリ不正に数えない", () => {
    const r: any = uncategorizedItems([{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [null], category_name: "食品" }] as any);
    expect(r.count).toBe(0);
    expect(r.invalid_category_count).toBe(0);
    expect(r.invalid_category_element_items).toBe(1);
  });
  it("emptyCategories は同一IDの重複カテゴリ行で同名複数と誤判定しない", () => {
    const r: any = emptyCategories(
      [{ id: 9, name: "食品" }, { id: "009", name: "食品" }] as any,
      [{ id: 1, category_name: "食品" }] as any);
    expect(r.count).toBe(0);
  });
});

describe("判定63 集計 発送日時の別名", () => {
  it("SLA は delivery.shipped_at を発送日時として測る", () => {
    const r: any = fulfillmentSlaPlan([
      { status: "dispatched", ordered_at: "2026-12-01", delivery: { shipped_at: "2026-12-03" } },
    ] as any);
    expect(r.measured_orders).toBe(1);
    expect(r.median_days).toBe(2);
    expect(r.missing_shipped_at_orders).toBe(0);
  });
});

describe("判定63 集計 在庫割当の種類・名前照合", () => {
  it("種類オブジェクトの名前だけ指定はその種類の在庫で判定する", () => {
    const r: any = stockAllocationPlan(
      [{ id: 1, name: "A", stock: 10, variations: [{ id: 7, name: "赤", stock: 0 }, { id: 8, name: "青", stock: 10 }] }] as any,
      [{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 2, variation: { name: "赤" } }] }] as any);
    expect(r.allocations[0].variation_name).toBe("赤");
    expect(r.allocations[0].allocated).toBe(0);
    expect(r.allocations[0].shortage).toBe(2);
  });
  it("名前だけ明細は一意な商品名で在庫プールへ結び付ける", () => {
    const r: any = stockAllocationPlan(
      [{ id: 1, name: "A", stock: 10 }] as any,
      [{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ name: "A", quantity: 2 }] }] as any);
    expect(r.name_matched_lines).toBe(1);
    expect(r.lines_missing_item_id).toBe(0);
    expect(r.allocations[0].item_id).toBe(1);
    expect(r.allocations[0].allocated).toBe(2);
  });
});

describe("判定63 集計 負数量の分離開示", () => {
  const order: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: -2 }, { item_id: 1, quantity: 3 }] };
  it("dispatchChecklist は負数量を分離開示する", () => {
    const r: any = dispatchChecklist([order]);
    expect(r.orders[0].item_count).toBe(3);
    expect(r.orders[0].item_count_unknown_lines).toBe(1); // 既存意味は保持
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-2);
  });
  it("exportOrdersMasked も負数量を分離する", () => {
    const r: any = exportOrdersMasked([order]);
    expect(r.orders[0].item_count_unknown_lines).toBe(1);
    expect(r.negative_quantity_lines).toBe(1);
    expect(r.negative_quantity_units).toBe(-2);
  });
});

describe("判定63 集計 名前だけ明細の照合統一", () => {
  it("bundle は item_name と空名+title の明細を共起に数える", () => {
    const r: any = bundleCandidatePlan([
      { status: "ordered", items: [{ item_name: "A", quantity: 1 }, { item_id: 2, quantity: 1 }] },
      { status: "ordered", items: [{ item_name: "A", quantity: 1 }, { item_id: 2, quantity: 1 }] },
      { status: "ordered", items: [{ name: "", title: "B", quantity: 1 }, { item_id: 2, quantity: 1 }] },
      { status: "ordered", items: [{ name: "", title: "B", quantity: 1 }, { item_id: 2, quantity: 1 }] },
    ] as any);
    expect(r.count).toBe(2);
  });
  it("markdown は空名+title 明細を販売実績として結び付ける", () => {
    const r: any = markdownClearancePlan(
      [{ id: 1, name: "A", price: 1000, stock: 100 }] as any,
      [{ status: "ordered", items: [{ name: "", title: "A", quantity: 1 }] }] as any);
    expect(r.name_matched_lines).toBe(1);
    expect(r.items[0].sold_quantity).toBe(1);
  });
  it("同一IDの重複商品行は同名複数として名前照合を止めない", () => {
    const best: any = analyzeBestSellers(
      [{ status: "dispatched", items: [{ name: "A", quantity: 2, price: 100 }] }] as any,
      [{ id: 1, name: "A", price: 100, stock: 5, visible: true }, { id: 1, name: "A", price: 100, stock: 5, visible: true }] as any);
    expect(best.name_matched_lines).toBe(1);
    expect(best.name_ambiguous_lines).toBe(0);
    expect(best.dead_stock_count).toBe(0);
    const re: any = reorderSuggestions(
      [{ id: 1, name: "A", price: 100, stock: 1 }, { id: 1, name: "A", price: 100, stock: 1 }] as any,
      [{ status: "ordered", items: [{ item_name: "A", quantity: 10 }] }] as any, 10, 7);
    expect(re.name_matched_lines).toBe(1);
    expect(re.name_ambiguous_lines).toBe(0);
  });
});

describe("判定63 集計 商品名・種類要素の表示", () => {
  it("findLowStock は title 形状の商品名と variation_id を出す", () => {
    const rows: any = findLowStock([{ id: 1, title: "題", price: 100, stock: 9, visible: true, variations: [{ variation_id: 7, stock: 0 }] }] as any, 5);
    expect(rows[0].item_name).toBe("題");
    expect(rows[0].variation_name).toBe("種類ID 7");
  });
  it("insights は title 形状の商品名を null にしない", () => {
    const imb: any = variationImbalance([{ id: 1, title: "題", variations: [{ stock: 0 }, { stock: 10 }] }] as any);
    expect(imb.items[0].item_name).toBe("題");
    const cov: any = imageCoverage([{ id: 1, title: "題" }] as any);
    expect(cov.items_without_image[0].item_name).toBe("題");
  });
  it("variationCoverage は配列要素を種類数に数えず不正として開示する", () => {
    const r: any = variationCoverage([{ variations: [[]] }] as any);
    expect(r.with_variations).toBe(0);
    expect(r.invalid_variation_elements).toBe(1);
  });
});

describe("判定63 集計 正規化・差分・整形", () => {
  it("normalizeOrder は非文字列の明細名を文字列候補へ倒す", () => {
    const o: any = normalizeOrder({ status: "ordered", items: [{ item_id: 1, name: { x: 1 }, title: "題", quantity: 1, price: 100 }] });
    expect(o.items[0].name).toBe("題");
    expect(o.items[0].title).toBe("題");
  });
  it("diffCatalog は重複要素だけの違いを変更にせず画像差し替えを検知する", () => {
    const base: any = { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 1 }], images: [{ id: 1, url: "a" }] };
    const dup: any = diffCatalog([{ ...base, categories: [{ id: 1 }, { id: 1 }] }], [base]);
    expect(dup.changed).toHaveLength(0);
    const img: any = diffCatalog([{ ...base, images: [{ id: 2, url: "b" }] }], [base]);
    expect(img.changed[0].fields.some((f: any) => f.field === "images")).toBe(true);
  });
  it("itemCopyFixPreview は除去で再生成される誇大表現も消し非文字列説明を化けさせない", () => {
    const r: any = itemCopyFixPreview([{ id: 1, name: "絶絶対対セール", detail: "", description: { x: 1 } }] as any);
    expect(r.items[0].after_name).toBe("セール");
    expect(r.items[0].after_detail_preview).toBe("");
  });
  it("priceChangeSimulator は価格除外商品を開示する", () => {
    const r: any = priceChangeSimulator([{ id: 1, name: "A" }, { id: 2, name: "B", price: 0 }, { id: 3, name: "C", price: -5 }] as any, [], 10);
    expect(r.count).toBe(0);
    expect(r.excluded_missing_or_nonpositive_price_items).toBe(3);
  });
});

describe("判定63 集計 割引・決済手段", () => {
  it("空の割引オブジェクトは割引額不明として開示する", () => {
    const r: any = analyzeCampaign([{ status: "ordered", total: 1000, amounts: { total: 1000, coupon_discount: {} } }] as any);
    expect(r.invalid_discount_orders).toBe(1);
    expect(r.coupon.orders).toBe(0);
  });
  it("summarizeSales は payment_method 別名を読む", () => {
    const s: any = summarizeSales([{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", total: 100, payment_method: "credit" }] as any);
    expect(s.by_payment_method).toEqual({ credit: 1 });
  });
});

describe("判定63 集計 キャンセル注文を介した顧客同一判定", () => {
  const orders: any[] = [
    { status: "dispatched", ordered_at: "2026-11-01", total: 1000, customer_id_hash: "h1" },
    { status: "cancelled", ordered_at: "2026-11-15", total: 500, customer_id_hash: "h1", customer: { mail_address: "a@example.com" } },
    { status: "dispatched", ordered_at: "2026-12-01", total: 2000, customer: { mail_address: "a@example.com" } },
  ];
  it("customerIdentityKeys はキャンセル注文を集計せず橋渡しに使う", () => {
    expect(customerIdentityKeys(orders)).toEqual(["h1", null, "h1"]);
  });
  it("顧客集計・LTV・リピート・コホートで同一顧客に結ばれる", () => {
    const cust: any = analyzeCustomers(orders, (m: string) => "hash:" + m);
    expect(cust.unique_customers).toBe(1);
    expect(cust.repeat_customers).toBe(1);
    expect(cust.order_count).toBe(2);
    const ltv: any = customerLtvPlan(orders);
    expect(ltv.customers).toBe(1);
    expect(ltv.total_sales_yen).toBe(3000);
    expect(ltv.unidentified_orders).toBe(0);
    const rep: any = repeatIntervalPlan(orders);
    expect(rep.customers_with_hash).toBe(1);
    expect(rep.repeat_customers).toBe(1);
    const coh: any = cohortRetentionPlan(orders);
    expect(coh.customers_with_hash).toBe(1);
    expect(coh.cohorts[0].repeaters).toBe(1);
  });
});
