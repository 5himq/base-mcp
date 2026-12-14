import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { normalizeOrder, mergeOrderDetail, orderHasLines, hasTimestamp } from "../src/normalize.js";
import { parseTimestampMs } from "../src/dates.js";
import { analyzeSeasonality, summarizeSales } from "../src/analysis.js";
import { fulfillmentAging } from "../src/insights2.js";
import { priceEndingAnalysis } from "../src/insights5.js";
import { catalogToCsv, diffCatalog } from "../src/practical.js";
import { bulkPriceAdjustPreview, exportOrdersMasked } from "../src/practical2.js";
import { uncategorizedItems, variationStockGaps } from "../src/practical3.js";
import { emptyCategories } from "../src/practical4.js";
import { packingSlipsMasked, priceChangeSimulator, stockAllocationPlan } from "../src/practical5.js";
import { repeatIntervalPlan } from "../src/practical6.js";
import { cohortRetentionPlan } from "../src/practical7.js";

describe("判定64 集計 有効明細の保持（1052/1053）", () => {
  it("1052 lines:[null] が正常な items を破壊せず不整合を開示する", () => {
    const o: any = normalizeOrder({ status: "ordered", items: [{ item_id: 1, name: "A", quantity: 2, price: 100 }], lines: [null] });
    expect(o.items).toHaveLength(1);
    expect(o.items[0].quantity).toBe(2);
    expect(o.item_count).toBe(2);
    expect(o.lines[0].amount).toBe(2);
    expect(o.items_lines_mismatch).toBe(true);
    expect(o.items_lines_mismatch_source).toBe("items");
    const rev: any = normalizeOrder({ status: "ordered", items: [{}], lines: [{ item_id: 1, title: "A", amount: 3, price: 100 }] });
    expect(rev.items[0].quantity).toBe(3);
    expect(rev.items_lines_mismatch).toBe(true);
    expect(rev.items_lines_mismatch_source).toBe("lines");
  });
  it("1053 詳細の [null]/[{}] は一覧明細を上書きせず packingSlipsMasked が例外にならない", () => {
    const list: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, name: "A", quantity: 2 }] };
    expect(orderHasLines({ items: [null] })).toBe(false);
    expect(orderHasLines({ items: [{}] })).toBe(false);
    expect(mergeOrderDetail(list, { unique_key: "k", status: "ordered", items: [null] }).items).toEqual(list.items);
    expect(mergeOrderDetail(list, { unique_key: "k", status: "ordered", items: [{}], lines: [null] }).items).toEqual(list.items);
    const r: any = packingSlipsMasked([list], { k: { items: [null] } });
    expect(r.slips[0].lines).toEqual([{ name: "A", quantity: 2, variation: "" }]);
    const r2: any = packingSlipsMasked([list], { k: { items: [{ item_id: 1, name: "B", quantity: 1 }, null] } });
    expect(r2.slips[0].lines).toHaveLength(1);
    expect(r2.slips[0].lines[0].name).toBe("B");
  });
});

describe("判定64 集計 epoch・発送状態・wrapper・amounts（1054〜1058）", () => {
  it("1054 epochミリ秒日時をISO正規化し集計でき、極端値は不正扱いにする", () => {
    const ms = Date.UTC(2026, 11, 1, 0, 0, 0);
    const o: any = normalizeOrder({ status: "ordered", ordered_at: ms, total: 1000 });
    expect(o.ordered_at).toBe(new Date(ms).toISOString());
    const s: any = summarizeSales([{ status: "ordered", ordered_at: ms, total: 1000 } as any]);
    expect(s.invalid_ordered_at_orders).toBe(0);
    expect(s.by_date["2026-12-01"].sales).toBe(1000);
    expect(parseTimestampMs(1)).toBeNull();
    expect(parseTimestampMs(999999999999999)).toBeNull();
    expect(hasTimestamp(1)).toBe(false);
    const bad: any = summarizeSales([{ status: "ordered", ordered_at: 1, total: 1000, dispatched_at: 999999999999999 } as any]);
    expect(bad.invalid_ordered_at_orders).toBe(1);
    expect(bad.by_status).toEqual({ ordered: 1 });
  });
  it("1055 発送の実証がある注文は by_status で dispatched になる", () => {
    const s: any = summarizeSales([
      { status: "ordered", ordered_at: "2026-12-01", total: 100, dispatched_at: "2026-12-02" },
      { status: "ordered", ordered_at: "2026-12-01", total: 100, shipped_at: "2026-12-02" },
      { status: "ordered", ordered_at: "2026-12-01", total: 100, dispatched: true },
      { status: "ordered", ordered_at: "2026-12-01", total: 100 },
    ] as any);
    expect(s.by_status).toEqual({ dispatched: 3, ordered: 1 });
    expect(s.undispatched_count).toBe(1);
  });
  it("1056 wrapper外側の status/amounts を消さず内側へ優先マージする", () => {
    const o: any = normalizeOrder({ status: "cancelled", amounts: { total: 500 },
      order: { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", amounts: { total: 1000, shipping_fee: 200 } } });
    expect(o.unique_key).toBe("k");
    expect(o.status).toBe("cancelled");
    expect(o.cancelled).toBe(true);
    expect(o.total).toBe(500);
    expect(o.amounts).toMatchObject({ total: 500, shipping_fee: 200 });
  });
  it("1057 amounts:\"abc\" を文字インデックス化せず不正割引を清理する", () => {
    const o: any = normalizeOrder({ status: "ordered", total: 1000, amounts: "abc", coupon_discount: "abc" });
    expect(o.amounts).toEqual({ total: 1000 });
    expect(o.coupon_discount).toBeUndefined();
    const o2: any = normalizeOrder({ status: "ordered", amounts: { total: 1000, coupon_discount: { amount: "abc" }, coin_discount: { amount: true } } });
    expect(o2.amounts.coupon_discount).toEqual({});
    expect(o2.amounts.coin_discount).toEqual({});
  });
  it("1058 lines から生成した items.total を price×quantity で補完する", () => {
    const o: any = normalizeOrder({ status: "ordered", lines: [{ item_id: 1, title: "A", price: 100, amount: 3 }] });
    expect(o.items[0].total).toBe(300);
  });
});

describe("判定64 集計 季節性（1059/1060）", () => {
  it("1059 期間省略でも補完期間で絞り期間外を開示する", () => {
    const jstToday = new Date(Date.now() + 9 * 3600000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const recent = fmt(new Date(jstToday.getTime() - 10 * 86400000));
    const old = fmt(new Date(jstToday.getTime() - 400 * 86400000));
    const r: any = analyzeSeasonality([
      { status: "ordered", ordered_at: old, total: 99900 },
      { status: "ordered", ordered_at: recent, total: 1000 },
    ] as any);
    expect(r.out_of_period_orders).toBe(1);
    expect(Object.keys(r.by_month)).toEqual([recent.slice(0, 7)]);
    const weekdaySales = Object.values(r.by_weekday).reduce((a: number, v: any) => a + v.sales, 0);
    expect(weekdaySales).toBe(1000);
  });
  it("1060 境界の部分月を見込み平均から除外して開示する", () => {
    const orders = [
      { status: "ordered", ordered_at: "2026-09-20", total: 30000 },
      { status: "ordered", ordered_at: "2026-10-10", total: 31000 },
      { status: "ordered", ordered_at: "2026-11-10", total: 30000 },
    ] as any;
    const r: any = analyzeSeasonality(orders, { from: "2026-09-15", to: "2026-11-15" });
    expect(r.next_month_simple_estimate).toBe(31000); // 完了暦月は10月のみ
    expect(r.estimate_excluded_partial_months).toEqual(["2026-09", "2026-11"]);
    const full: any = analyzeSeasonality(orders, { from: "2026-09-01", to: "2026-11-30" });
    expect(full.next_month_simple_estimate).toBe(30333);
    expect(full.estimate_excluded_partial_months).toEqual([]);
  });
});

describe("判定64 集計 滞留・価格末尾・種類在庫（1061〜1063）", () => {
  it("1061 日時不正の未発送注文が総数とbucketに残る", () => {
    const r: any = fulfillmentAging([{ unique_key: "a", status: "ordered", ordered_at: "garbage" }] as any,
      new Date("2026-12-10T00:00:00+09:00"));
    expect(r.undispatched).toBe(1);
    expect(r.invalid_ordered_at_orders).toBe(1);
    expect(r.buckets.invalid_date).toBe(1);
    expect(Object.values(r.buckets).reduce((a: number, b: any) => a + b, 0)).toBe(1);
  });
  it("1062 小数価格を整数末尾に数えず除外を整合させる", () => {
    const r: any = priceEndingAnalysis([{ price: 199 }, { price: 199.5 }, { price: 100.5 }, { price: 100 }] as any);
    expect(r.priced).toBe(2);
    expect(r.ending_99).toBe(1);
    expect(r.ending_00).toBe(1);
    expect(r.excluded.decimal).toBe(2);
    expect(r.ending_99_rate).toBe(0.5);
  });
  it("1063 種類在庫全不明は検出に残り、種類なし商品は出ない", () => {
    const r: any = variationStockGaps([
      { id: 1, name: "A", stock: 10, visible: true, variations: [{ id: 7, name: "赤" }, { id: 8, name: "青", stock: null }] },
      { id: 2, name: "B", visible: true },
      { id: 3, name: "C", stock: 10, visible: true, variations: [{ id: 9, name: "赤", stock: 2 }, { id: 10, name: "青" }] },
    ]);
    expect(r.count).toBe(2);
    const a = r.items.find((x: any) => x.item_id === 1);
    expect(a.variation_stock_unknown_all).toBe(true);
    expect(a.variations_stock_total).toBeNull();
    expect(a.stock_unknown).toBe(true);
    expect(a.mismatch).toBe(false);
    const c = r.items.find((x: any) => x.item_id === 3);
    expect(c.variation_stock_unknown_partial).toBe(true);
    expect(r.variation_stock_unknown_all_items).toBe(1);
    expect(r.variation_stock_unknown_partial_items).toBe(1);
  });
});

describe("判定64 集計 カテゴリ・CSV・一括価格・差分（1064〜1067）", () => {
  it("1064 category_id単独・不正要素+category_name を未分類/CSV/空カテゴリで統一する", () => {
    const items: any[] = [
      { id: 1, name: "A", price: 100, stock: 1, visible: true, category_id: 9 },
      { id: 2, name: "B", price: 100, stock: 1, visible: true, categories: [null], category_name: "書籍" },
    ];
    const u: any = uncategorizedItems(items);
    expect(u.count).toBe(0);
    expect(u.invalid_category_count).toBe(0);
    const e: any = emptyCategories([{ id: 9, name: "食品" }, { id: 10, name: "書籍" }], items);
    expect(e.count).toBe(0);
    const csv = catalogToCsv(items);
    expect(csv).toContain('"9"');
    expect(csv).toContain("書籍");
  });
  it("1065 注文CSVに数量不明・負数量の列が付く", () => {
    const r: any = exportOrdersMasked([{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", total: 1000,
      items: [{ item_id: 1 }, { item_id: 1, quantity: -2 }, { item_id: 1, quantity: 3 }] }], "csv");
    const [head, row] = r.csv.split("\n");
    expect(head).toContain("item_count_unknown_lines");
    expect(head).toContain("negative_quantity_lines");
    expect(head).toContain("negative_quantity_units");
    expect(row).toContain('"3","2","1","-2"');
    expect(r.item_count_unknown_lines).toBe(2);
  });
  it("1066 0%でも丸め0円化を件数・一覧・警告で開示する", () => {
    const r: any = bulkPriceAdjustPreview([{ id: 1, name: "A", price: 49 }, { id: 2, name: "B", price: 150 }], 0, 100);
    expect(r.rounded_to_zero_items).toBe(1);
    expect(r.rounded_to_zero_item_list[0].item_id).toBe(1);
    expect(r.note).toContain("警告");
  });
  it("1067 diffCatalog はカテゴリ改名・親変更を検出する", () => {
    const base: any = { id: 1, name: "A", price: 100, stock: 1, visible: true };
    const renamed: any = diffCatalog([{ ...base, categories: [{ id: 9, name: "新", parent_id: 1 }] }],
      [{ ...base, categories: [{ id: 9, name: "旧", parent_id: 1 }] }]);
    expect(renamed.changed[0].fields.some((f: any) => f.field === "categories")).toBe(true);
    const reparented: any = diffCatalog([{ ...base, categories: [{ id: 9, name: "食品", parent_id: 2 }] }],
      [{ ...base, categories: [{ id: 9, name: "食品", parent_id: 1 }] }]);
    expect(reparented.changed[0].fields.some((f: any) => f.field === "categories")).toBe(true);
    const same: any = diffCatalog([{ ...base, category_id: 9 }], [{ ...base, category_id: 9 }]);
    expect(same.changed).toHaveLength(0);
  });
});

describe("判定64 集計 割当・分母・古い順・価格sim（1068〜1071）", () => {
  it("1068 種類在庫全不明の割当は不明開示され種類名が保持される", () => {
    const r: any = stockAllocationPlan(
      [{ id: 1, name: "A", stock: 10, variations: [{ id: 7, name: "赤" }, { id: 8, name: "青", stock: null }] }],
      [{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 2, variation_id: 7 }] }]);
    expect(r.allocations[0].variation_name).toBe("赤");
    expect(r.allocations[0].stock_unknown).toBe(true);
    expect(r.allocations[0].allocated).toBe(0);
    expect(r.allocations[0].shortage).toBe(2);
    expect(r.stock_unknown_allocations).toBe(1);
  });
  it("1069 コホート/リピート間隔の分母は日時判定可能な顧客のみ", () => {
    const orders: any[] = [
      { status: "dispatched", ordered_at: "2026-11-01", customer_id_hash: "h1" },
      { status: "dispatched", ordered_at: "2026-12-01", customer_id_hash: "h1" },
      { status: "dispatched", ordered_at: "garbage", customer_id_hash: "h2" },
    ];
    const rep: any = repeatIntervalPlan(orders);
    expect(rep.customers_with_hash).toBe(2);
    expect(rep.repeat_rate_denominator_customers).toBe(1);
    expect(rep.invalid_date_only_customers).toBe(1);
    expect(rep.repeat_customers).toBe(1);
    const coh: any = cohortRetentionPlan(orders);
    expect(coh.repeat_rate_denominator_customers).toBe(1);
    expect(coh.invalid_date_only_customers).toBe(1);
    expect(coh.cohorts[0].customers).toBe(1);
  });
  it("1070 明細取得の古い順は文字列比較でなく実時刻順（不正は末尾）", () => {
    const src = readFileSync(new URL("../src/server.ts", import.meta.url), "utf8");
    expect(src).not.toContain("String(a.ordered_at).localeCompare");
    expect(src.match(/parseTimestampMs\(a\.ordered_at\)/g)?.length).toBeGreaterThanOrEqual(2);
    // 文字列順では逆になるTZ付き日時でも実時刻順になること
    const a = parseTimestampMs("2026-12-01T10:00:00+09:00")!;
    const b = parseTimestampMs("2026-12-01T02:00:00Z")!;
    expect(a).toBeLessThan(b);
  });
  it("1071 丸めで新価格不変なら需要も変えず実効変化率を開示する", () => {
    const r: any = priceChangeSimulator(
      [{ id: 1, name: "A", price: 10 }, { id: 2, name: "B", price: 1000 }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 10 }, { item_id: 2, quantity: 10 }] }],
      -4, -1);
    const a = r.items.find((x: any) => x.item_id === 1);
    expect(a.new_price).toBe(10);
    expect(a.effective_percent).toBe(0);
    expect(a.quantity_factor).toBe(1);
    expect(a.after_yen).toBe(a.before_yen);
    expect(a.rounding_affected).toBe(true);
    expect(r.rounding_affected_items).toBe(1);
    const b = r.items.find((x: any) => x.item_id === 2);
    expect(b.effective_percent).toBe(-4);
    expect(b.quantity_factor).toBe(1.04);
  });
});
