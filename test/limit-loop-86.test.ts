/** 判定86（候補1785〜1787）のうち真採用分の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { shippingFeeAnalysis } from "../src/insights3.js";

describe("判定86", () => {
  it("1785 合計欠落・負合計注文の送料が売上比率の基準外として開示される", () => {
    const r: any = shippingFeeAnalysis([
      { status: "paid", amounts: { shipping_fee: 500 } },
      { status: "paid", amounts: { shipping_fee: 300, total: -100 } },
      { status: "paid", amounts: { shipping_fee: 0, total: 1000 } },
    ] as any);
    expect(r.total_shipping_fee_yen).toBe(800);
    expect(r.shipping_fee_sales_excluded_orders).toBe(2);
    expect(r.shipping_fee_sales_excluded_yen).toBe(800);
    expect(r.sales_denominator_orders).toBe(1);
    expect(r.shipping_fee_share_of_sales).toBe(0);
    expect(r.note).toContain("shipping_fee_sales_excluded_*");
  });
  it("1785 基準外がなければ件数・金額は0で注記も出ない", () => {
    const r: any = shippingFeeAnalysis([
      { status: "paid", amounts: { shipping_fee: 500, total: 2000 } },
    ] as any);
    expect(r.shipping_fee_sales_excluded_orders).toBe(0);
    expect(r.shipping_fee_sales_excluded_yen).toBe(0);
    expect(r.note).not.toContain("shipping_fee_sales_excluded_*");
  });
});
