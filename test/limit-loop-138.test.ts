/** 判定138（候補1835）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { normalizeOrder } from "../src/normalize.js";

describe("判定138 items/lines 補完の割当順", () => {
  it("1835 先行する別種類の明細が後続の種類一致明細の補完元を奪わない", () => {
    const o = normalizeOrder({
      id: 1,
      items: [{ item_id: 1, name: "商品", title: "商品", variation_name: "赤", variation_id: 10, quantity: 1, price: 100 }],
      lines: [
        { item_id: 1, variation: "青", amount: 1, price: 100 },
        { item_id: 1, variation: "赤", amount: 1, price: 100 },
      ],
    });
    expect(o.items_lines_mismatch).toBe(true);
    // 青に赤の種類ID10が付かず、赤が名前・種類IDの補完を受ける
    expect(o.items[0].variation_name).toBe("青");
    expect(o.items[0].variation_id).toBeNull();
    expect(o.items[1].variation_name).toBe("赤");
    expect(o.items[1].variation_id).toBe(10);
    expect(o.items[1].name).toBe("商品");
  });

  it("1835 種類が食い違う相手からは種類IDを補わない（商品名は補う）", () => {
    const o = normalizeOrder({
      id: 2,
      items: [{ item_id: 1, name: "商品", variation_name: "赤", variation_id: 10, quantity: 1, price: 100 }],
      lines: [{ item_id: 1, variation: "青", amount: 1, price: 100 }],
    });
    expect(o.items[0].name).toBe("商品");
    expect(o.items[0].variation_name).toBe("青");
    expect(o.items[0].variation_id).toBeNull();
  });

  it("1835 linesに種類が無い場合は従来どおり種類名・種類IDを補う", () => {
    const o = normalizeOrder({
      id: 3,
      items: [{ item_id: 1, name: "商品", variation_name: "赤", variation_id: 10, quantity: 2, price: 100 }],
      lines: [{ item_id: 1, amount: 1, price: 100 }],
    });
    expect(o.items[0].name).toBe("商品");
    expect(o.items[0].variation_name).toBe("赤");
    expect(o.items[0].variation_id).toBe(10);
  });
});
