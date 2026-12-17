/** 判定94（候補1797）の回帰テスト。候補1798は誤検出のためテストなし。 */
import { describe, it, expect } from "vitest";
import { analyzeCategories } from "../src/analysis.js";

describe("判定94", () => {
  it("1797 parent が数値文字列IDでも親カテゴリへ集計する", () => {
    const r: any = analyzeCategories([
      { id: 1, visible: true, price: 100, stock: 2, categories: [{ id: 11, name: "子", parent: "2" }] },
      { id: 2, visible: true, price: 200, stock: 1, categories: [{ id: 2, name: "親" }] },
    ] as any);
    const parent = r.categories.find((c: any) => c.category_id === 2);
    const child = r.categories.find((c: any) => c.category_id === 11);
    expect(child.parent_category_id).toBe(2);
    expect(parent.category_name).toBe("親");
    expect(parent.item_count).toBe(2);
  });
  it("1797 parent が数値でも親カテゴリへ集計し、明示 parent_id を優先する", () => {
    const r: any = analyzeCategories([
      { id: 1, visible: true, price: 100, stock: 1, categories: [{ id: 11, name: "子", parent: 2 }] },
      { id: 2, visible: true, price: 100, stock: 1, categories: [{ id: 12, name: "子2", parent: "9", parent_id: 3 }] },
    ] as any);
    expect(r.categories.find((c: any) => c.category_id === 2)?.item_count).toBe(1);
    expect(r.categories.find((c: any) => c.category_id === 12)?.parent_category_id).toBe(3);
    expect(r.categories.some((c: any) => c.category_id === 9)).toBe(false);
  });
  it("1797 parent が名前文字列・自己参照なら親IDと誤認しない", () => {
    const r: any = analyzeCategories([
      { id: 1, visible: true, price: 100, stock: 1, categories: [{ id: 11, name: "子", parent: "親カテゴリ" }] },
      { id: 2, visible: true, price: 100, stock: 1, categories: [{ id: 12, name: "子2", parent: "12" }] },
    ] as any);
    expect(r.categories).toHaveLength(2);
    expect(r.categories.every((c: any) => c.parent_category_id === null)).toBe(true);
  });
});
