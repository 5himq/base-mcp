/** 判定79〜84（候補1701〜1781）のうち真・軽微採用分の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { scrubPiiText } from "../src/pii.js";
import { writeBudgetRefund } from "../src/budget.js";
import { fetchOrdersWith } from "../src/fetchers.js";
import { compactValue } from "../src/compact.js";
import { analyzeBestSellers } from "../src/analysis.js";
import { normalizeOrder } from "../src/normalize.js";

describe("判定79-84", () => {
  it("1762 国際電話のアンダースコア区切りも伏せる", () => {
    for (const s of ["0081_90_1234_5678", "+44_20_7946_0958", "(+81)_90_1234_5678", "+44(0)_20_7946_0958"]) {
      expect(scrubPiiText(s)).not.toMatch(/\d{4}/);
    }
    expect(scrubPiiText("SKU:12345")).toBe("SKU:12345");
  });
  it("1730 明細スカラーの成功形では予算を返却しない", () => {
    for (const r of [["true"], [true], [1], ["success"]]) {
      expect(writeBudgetRefund(JSON.stringify({ executed: false, results: r }), false)).toBe(false);
    }
    expect(writeBudgetRefund(JSON.stringify({ executed: false, results: [{ ok: false }] }), false)).toBe(true);
  });
  it("1735 probeページが全重複でも打ち切りとして開示する", async () => {
    const page1 = Array.from({ length: 200 }, (_, i) => ({ unique_key: `k${i}` }));
    const probe = page1.slice(0, 100);
    const client: any = { post: async (_path: string, body: any) => ({ orders: body.page === 2 ? probe : page1 }) };
    const r = await fetchOrdersWith(client, undefined, undefined, 1);
    expect(r.orders.length).toBe(200);
    expect(r.truncated).toBe(true);
  });
  it("1709 Map省略通知はペア形", () => {
    const m = new Map(Array.from({ length: 201 }, (_, i) => [`k${i}`, i]));
    const c: any = compactValue(m);
    expect(c[c.length - 1]).toEqual(["…（省略）", 201]);
  });
  it("1777 価格欠落明細がある行は sales_is_lower_bound", () => {
    const r: any = analyzeBestSellers([{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01", lines: [{ item_id: 1, amount: 1, quantity: 1 }] }] as any);
    expect(r.ranking[0].sales_is_lower_bound).toBe(true);
  });
  it("1759 items/lines不一致時に件数内訳を開示する", () => {
    const r: any = normalizeOrder({ unique_key: "a", items: [{ item_id: 1, quantity: 1, price: 100 }, { item_id: 2, quantity: 1, price: 200 }], lines: [{ item_id: 1, amount: 1, price: 100 }] } as any);
    expect(r.items_lines_mismatch).toBe(true);
    expect(r.items_lines_mismatch_counts).toEqual({ items: 2, lines: 1 });
  });
});
