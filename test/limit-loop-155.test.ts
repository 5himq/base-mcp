/** 判定155 ピッキング負数量明細の特定情報開示（候補1863）。 */
import { describe, it, expect } from "vitest";
import { pickingList } from "../src/practical.js";

describe("判定155 pickingList 負数量明細", () => {
  it("1863 負数量明細は対象・集計から分離しつつ negative_items で特定できる", () => {
    const r: any = pickingList(
      [{ unique_key: "k1", status: "ordered", ordered_at: "2026-12-01" }],
      { k1: { items: [
        { item_id: 1, name: "A", quantity: 2 },
        { item_id: 2, name: "B", quantity: -3, variation_name: "L" },
      ] } },
    );
    expect(r.orders[0].items).toEqual([{ item_id: 1, name: "A", quantity: 2, variation: null }]);
    expect(r.orders[0].negative_items).toEqual([{ item_id: 2, name: "B", quantity: -3, variation: "L" }]);
    expect(r.orders[0].negative_quantity_lines).toBe(1);
    expect(r.orders[0].negative_quantity_units).toBe(-3);
    expect(r.item_totals).toHaveLength(1);
    expect(r.note).toContain("negative_items");
  });
  it("1863 負数量が無ければ negative_items を付けない（既存形状互換）", () => {
    const r: any = pickingList(
      [{ unique_key: "k1", status: "ordered", ordered_at: "2026-12-01" }],
      { k1: { items: [{ item_id: 1, name: "A", quantity: 1 }] } },
    );
    expect("negative_items" in r.orders[0]).toBe(false);
  });
});
