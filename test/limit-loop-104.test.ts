/** 判定104（候補1805）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { analyzeCategories } from "../src/analysis.js";

describe("判定104", () => {
  it("1805 有効要素と混在する null 要素をカテゴリ不明として開示する", () => {
    const r: any = analyzeCategories([
      { id: 1, name: "a", price: 100, stock: 1, visible: true, categories: [null, { id: 123, name: "A" }] },
    ] as any);
    expect(r.categories.map((c: any) => c.category_name).sort()).toEqual(["A", "カテゴリ不明"]);
    expect(r.invalid_category_items).toBe(1);
    expect(r.missing_category_id_items).toBe(1);
  });

  it("1805 非オブジェクト要素も同様に開示し、有効要素だけなら開示しない", () => {
    const mixed: any = analyzeCategories([
      { id: 1, name: "a", price: 100, stock: 1, visible: true, categories: ["x", { id: 123, name: "A" }] },
    ] as any);
    expect(mixed.categories.some((c: any) => c.category_name === "カテゴリ不明")).toBe(true);
    expect(mixed.invalid_category_items).toBe(1);
    const clean: any = analyzeCategories([
      { id: 1, name: "a", price: 100, stock: 1, visible: true, categories: [{ id: 123, name: "A" }] },
    ] as any);
    expect(clean.categories.map((c: any) => c.category_name)).toEqual(["A"]);
    expect(clean.invalid_category_items).toBe(0);
  });
});
