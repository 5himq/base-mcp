/** 判定109（候補1810）の回帰テスト。1811・1812は誤検出として除外。 */
import { describe, it, expect } from "vitest";
import { findLowStock } from "../src/analysis.js";

describe("判定109", () => {
  it("1810 null・非オブジェクト要素が混在しても正常要素の僅少抽出を続ける", () => {
    const r = findLowStock([
      { id: 1, stock: 1, visible: true },
      null,
      "invalid_item",
      undefined,
      { id: 2, stock: 0, visible: false },
      { id: 3, stock: 99, visible: true },
    ] as any, 5);
    expect(r.map((e) => e.item_id)).toEqual([2, 1]);
    expect(r.map((e) => e.stock)).toEqual([0, 1]);
  });

  it("1810 有効要素だけなら従来どおり", () => {
    expect(findLowStock([{ id: 1, stock: 3, visible: true }] as any, 5)).toHaveLength(1);
    expect(findLowStock([] as any, 5)).toEqual([]);
  });
});
