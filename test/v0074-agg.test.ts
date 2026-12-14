/** 限界ループ判定77 集計方向の回帰テスト（候補1604〜1619）。 */
import { describe, it, expect } from "vitest";
import { meanOf, ratioOfSums, idKeyOf, idValue, charCount, truncateGraphemes, dedupeItemsById, customerHashKey } from "../src/values.js";
import { normalizeImageUrl, imageCount } from "../src/images.js";
import { dedupedVariations } from "../src/stock.js";
import { summarizeSales } from "../src/analysis.js";
import { csvCell, catalogToCsv, diffCatalog } from "../src/practical.js";
import { exportOrdersMasked, itemHealthCheck, duplicateVariationNames } from "../src/practical2.js";
import { stocktakeSheet, duplicateIdentifiers, variationStockGaps } from "../src/practical3.js";
import { stockAllocationPlan } from "../src/practical5.js";
import { normalizeOrder, mergeOrderDetail } from "../src/normalize.js";

const INV = "\u200b";

describe("判定77 集計 候補1604 巨大値相殺で小さい実値が消えない", () => {
  it("meanOf / ratioOfSums / summarizeSales 平均注文単価", () => {
    expect(meanOf([1e308, 1, -1e308])).toBeCloseTo(1 / 3, 12);
    expect(meanOf([1, -1e308, 1e308])).toBeCloseTo(1 / 3, 12);
    expect(ratioOfSums([1e308, 3, -1e308], [6])).toBeCloseTo(0.5, 12);
    expect(ratioOfSums([6], [1e308, 12, -1e308])).toBeCloseTo(0.5, 12);
    const s = summarizeSales([
      { status: "ordered", total: 1e308 },
      { status: "ordered", total: 3 },
      { status: "ordered", total: -1e308 },
    ] as any);
    expect(s.average_order_value).toBe(1);
  });
});

describe("判定77 集計 候補1605 巨大指数IDの丸め衝突と表示", () => {
  it("指数を正確に区別し、0に潰れる表示は文字列キーにする", () => {
    expect(idKeyOf("1e999999999999999999")).not.toBe(idKeyOf("1e1000000000000000000"));
    expect(idKeyOf("1.0e999999999999999999")).toBe(idKeyOf("1e999999999999999999"));
    expect(idKeyOf("-2.5e-999999999999999999")).not.toBe(idKeyOf("-2.5e-1000000000000000000"));
    expect(idValue("1e-400")).toBe("1e-400");
    expect(idValue("1e10000")).toBe("1e10000");
    expect(idValue("1.50")).toBe(1.5);
  });
});

describe("判定77 集計 候補1606 単独ZWJと不可視文字の切り詰め", () => {
  it("単独ZWJを1文字に数えず、不可視は上限を消費しない", () => {
    expect(charCount("\u200d")).toBe(0);
    expect(charCount("a\u200d")).toBe(1);
    expect(charCount("👨\u200d👩\u200d👧")).toBe(1);
    const cut = truncateGraphemes(`${INV}abc`, 2);
    expect(cut).toBe(`${INV}ab`);
    expect(charCount(cut)).toBe(2);
  });
});

describe("判定77 集計 候補1607 末尾ドットhost・プロトコル相対URLの同一画像化", () => {
  it("4件の表記ゆれを1枚として数える", () => {
    expect(normalizeImageUrl("//example.com./a.jpg")).toBe("https://example.com/a.jpg");
    expect(imageCount({ images: [
      "https://example.com/a.jpg",
      "https://example.com./a.jpg",
      "//example.com/a.jpg",
      "//example.com./a.jpg",
    ] })).toBe(1);
  });
});

describe("判定77 集計 候補1608 csvCell の数値・年月・時刻様文字列保護", () => {
  it("先頭シングルクォートで文字列として保護する", () => {
    for (const v of [".50", "5.", "2026-12", "2026/12", ".5e3", "1.e3", "12:34:56.789"]) {
      expect(csvCell(v), v).toContain(`'${v}`);
    }
    expect(csvCell(5)).toBe('"5"');
    expect(csvCell("通常の商品名")).not.toContain("'");
  });
});

describe("判定77 集計 候補1609 exportOrdersMasked CSV の item_count_invalid 列", () => {
  it("CSVヘッダーと行に不正フラグを出す", () => {
    const r = exportOrdersMasked([
      { unique_key: "k1", status: "ordered", total: 100, item_count: -1 },
      { unique_key: "k2", status: "ordered", total: 200, item_count: 2 },
    ], "csv");
    const lines = r.csv.split("\n");
    expect(lines[0]).toContain("item_count_invalid");
    expect(lines[1]).toContain("true");
    expect(lines[2]).toContain("false");
  });
});

describe("判定77 集計 候補1610 商品ID別名 item_id の統一", () => {
  it("catalogToCsv / diffCatalog / stocktakeSheet / duplicateIdentifiers が item_id を読む", () => {
    expect(catalogToCsv([{ item_id: 42, name: "A", price: 100, stock: 1 }])).toContain('"42"');
    const d = diffCatalog(
      [{ item_id: 1, name: "A", price: 100, stock: 1 }],
      [{ id: 1, name: "A", price: 100, stock: 1 }],
    );
    expect(d.counts).toMatchObject({ added: 0, removed: 0, changed: 0 });
    expect(stocktakeSheet([{ item_id: 7, name: "A", stock: 1 }], "json").items[0].item_id).toBe(7);
    const dup = duplicateIdentifiers([
      { item_id: 1, name: "A", identifier: "X1" },
      { item_id: 2, name: "B", identifier: "X1" },
    ]);
    expect(dup.duplicates[0].items.map((x: any) => x.item_id)).toEqual([1, 2]);
  });
});

describe("判定77 集計 候補1611 商品コード別名 sku の統一", () => {
  it("catalogToCsv / stocktakeSheet / duplicateIdentifiers / itemHealthCheck が sku を読む", () => {
    expect(catalogToCsv([{ id: 1, name: "A", price: 100, stock: 1, sku: "SKU-1" }])).toContain("SKU-1");
    expect(stocktakeSheet([{ id: 1, name: "A", stock: 1, sku: "SKU-2" }], "json").items[0].identifier).toBe("SKU-2");
    const dup = duplicateIdentifiers([
      { id: 1, name: "A", sku: "SKU-3" },
      { id: 2, name: "B", identifier: "SKU-3" },
    ]);
    expect(dup.duplicate_count).toBe(1);
    expect(dup.missing_count).toBe(0);
    const health = itemHealthCheck([{ id: 1, name: "A", price: 100, stock: 1, sku: "SKU-4", detail: "説明".repeat(20), img: "https://example.com/a.jpg", visible: false }]);
    expect(health.items_needing_attention.flatMap((x: any) => x.issues)).not.toContain("商品コードなし");
  });
});

describe("判定77 集計 候補1612 diffCatalog ネスト画像の差し替え検知", () => {
  it("{image:{url}} の差し替えを変更として出す", () => {
    const d = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, images: [{ image: { url: "https://example.com/b.jpg" } }] }],
      [{ id: 1, name: "A", price: 100, stock: 1, images: [{ image: { url: "https://example.com/a.jpg" } }] }],
    );
    expect(d.changed[0].fields.map((f: any) => f.field)).toContain("images");
    const same = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, images: [{ image: { url: "https://example.com/a.jpg" } }] }],
      [{ id: 1, name: "A", price: 100, stock: 1, images: ["https://example.com/a.jpg"] }],
    );
    expect(same.counts.changed).toBe(0);
  });
});

describe("判定77 集計 候補1613 proper_price と種類 barcode の変更検知", () => {
  it("定価変更・barcodeだけ違う種類行を落とさない", () => {
    const d = diffCatalog(
      [{ id: 1, name: "A", price: 100, proper_price: 200, stock: 1 }],
      [{ id: 1, name: "A", price: 100, proper_price: 150, stock: 1 }],
    );
    expect(d.changed[0].fields).toContainEqual({ field: "proper_price", before: 150, after: 200 });
    const vars = [
      { id: 11, name: "赤", stock: 1, price: 100, barcode: "4900000000001" },
      { id: 11, name: "赤", stock: 1, price: 100, barcode: "4900000000002" },
      { id: 11, name: "赤", stock: 1, price: 100, barcode: "4900000000001" },
    ];
    expect(dedupedVariations(vars)).toHaveLength(2);
    const dv = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, variations: [vars[1]] }],
      [{ id: 1, name: "A", price: 100, stock: 1, variations: [vars[0]] }],
    );
    expect(dv.changed[0].fields.map((f: any) => f.field)).toContain("variations");
  });
});

describe("判定77 集計 候補1614 名前・説明の不可視・前後空白だけの差は変更にしない", () => {
  it("表記ゆれだけでは changed にせず、実差は検知する", () => {
    const d = diffCatalog(
      [{ id: 1, name: ` A${INV} `, price: 100, stock: 1, detail: ` 説明${INV}` }],
      [{ id: 1, name: "A", price: 100, stock: 1, detail: "説明" }],
    );
    expect(d.counts.changed).toBe(0);
    const real = diffCatalog(
      [{ id: 1, name: "B", price: 100, stock: 1, detail: "別の説明" }],
      [{ id: 1, name: "A", price: 100, stock: 1, detail: "説明" }],
    );
    expect(real.changed[0].fields.map((f: any) => f.field)).toEqual(expect.arrayContaining(["name", "detail"]));
  });
});

describe("判定77 集計 候補1615 明細名・種類名の全角・不可視ゆれは不整合にしない", () => {
  it("items/lines と order_items の署名を nameKeyOf で比較する", () => {
    const o = normalizeOrder({
      unique_key: "k1", status: "ordered",
      items: [{ item_id: 1, name: `Ａ商品${INV}`, quantity: 1, price: 100, variation_name: `赤${INV}` }],
      lines: [{ item_id: 1, title: "A商品", amount: 1, price: 100, variation: "赤" }],
    });
    expect(o.items_lines_mismatch).toBe(false);
    const o2 = normalizeOrder({
      unique_key: "k2", status: "ordered",
      items: [{ item_id: 1, name: "Ａ商品", quantity: 1, price: 100, variation_name: "赤" }],
      order_items: [{ item_id: 1, name: `A商品${INV}`, quantity: 1, price: 100, variation_name: `赤${INV}` }],
    });
    expect(o2.items_lines_mismatch).toBe(false);
  });
});

describe("判定77 集計 候補1616 無効オブジェクトだけの配列が後行実値を隠さない", () => {
  it("variations/categories/images を後行の実要素で補完する", () => {
    const merged = dedupeItemsById([
      { id: 1, variations: [{ id: null, name: "", stock: "abc" }], categories: [{ id: null, name: INV }], images: [{ url: "" }] },
      { id: 1, variations: [{ id: 11, name: "赤", stock: 3 }], categories: [{ id: 2, name: "服" }], images: [{ url: "https://example.com/a.jpg" }] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].variations).toEqual([{ id: 11, name: "赤", stock: 3 }]);
    expect(merged[0].categories).toEqual([{ id: 2, name: "服" }]);
    expect(merged[0].images).toEqual([{ url: "https://example.com/a.jpg" }]);
  });
});

describe("判定77 集計 候補1617 深いネストのマージでスタック超過しない", () => {
  it("20000階層でも例外なく安全側に倒す", () => {
    const nest = (leaf: any) => { let o: any = leaf; for (let i = 0; i < 20000; i++) o = { a: o }; return o; };
    const merged = mergeOrderDetail(
      { unique_key: "k1", total: 100, nest: nest({ total: 1 }) },
      { unique_key: "k1", status: "ordered", nest: nest({ total: 2 }) },
    );
    expect(merged.total).toBe(100);
    expect(merged.status).toBe("ordered");
    const wrapped = normalizeOrder({ order: { unique_key: "k2", status: "ordered", nest: nest({ total: 1 }) }, nest: nest({ total: 2 }) });
    expect(wrapped.unique_key).toBe("k2");
  });
});

describe("判定77 集計 候補1618 customerHashKey の全角記号ゆれ統一", () => {
  it("＋／＝等の全角記号を半角へ寄せる", () => {
    // 末尾の =（base64パディング様）は除去して寄せる新仕様
    expect(customerHashKey({ customer_id_hash: "ＡＢ＋Ｃ／Ｄ＝" })).toBe("ab+c/d");
    expect(customerHashKey({ customer_id_hash: "ＡＢ＋Ｃ／Ｄ＝" }))
      .toBe(customerHashKey({ customer_id_hash: "ab+c/d=" }));
  });
});

describe("判定77 集計 候補1619 種類名別名 title の統一", () => {
  it("duplicateVariationNames / variationStockGaps / stockAllocationPlan が title を読む", () => {
    const dup = duplicateVariationNames([{ id: 1, name: "A", variations: [
      { id: 11, title: "赤" }, { id: 12, name: "赤" },
    ] }]);
    expect(dup.count).toBe(1);
    const gaps = variationStockGaps([{ id: 1, name: "A", visible: true, stock: 5, variations: [
      { id: 11, title: "赤", stock: 0 }, { id: 12, title: "青", stock: 5 },
    ] }]);
    expect(gaps.items[0].zero_stock_variations[0].name).toBe("赤");
    const plan = stockAllocationPlan(
      [{ id: 1, name: "A", stock: 10, variations: [{ id: 11, title: "赤", stock: 5 }] }],
      [{ unique_key: "k1", status: "ordered", items: [{ item_id: 1, quantity: 2, variation_name: "赤" }] }],
    );
    expect(plan.allocations[0]).toMatchObject({ allocated: 2, shortage: 0, variation_name: "赤" });
  });
});
