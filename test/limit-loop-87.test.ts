/** 判定87（候補1788）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { itemVisibilitySummary } from "../src/insights4.js";

describe("判定87", () => {
  it("1788 公開中の在庫0と負在庫は分離開示に加え合算でも開示される", () => {
    const r: any = itemVisibilitySummary([
      { id: 1, visible: true, stock: 0 },
      { id: 2, visible: true, stock: -5 },
      { id: 3, visible: true, stock: 3 },
      { id: 4, visible: false, stock: -1 },
    ] as any);
    expect(r.visible_out_of_stock).toBe(1);
    expect(r.visible_negative_stock).toBe(1);
    expect(r.visible_out_of_stock_or_negative_stock).toBe(2);
  });
  it("1788 種類在庫の相殺で正味0でも負在庫があれば合算は1件だけ数える", () => {
    const r: any = itemVisibilitySummary([
      { id: 1, visible: true, variations: [{ stock: 2 }, { stock: -2 }] },
    ] as any);
    expect(r.visible_negative_stock).toBe(1);
    expect(r.visible_out_of_stock_or_negative_stock).toBe(1);
  });
});
