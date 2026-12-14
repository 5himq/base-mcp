import { describe, it, expect } from "vitest";
import { analyzeBestSellers, analyzeCategories, analyzeCampaign, analyzeSeasonality, analyzeShop, buildSalesReport, findLowStock, summarizeSales } from "../src/analysis.js";
import { isValidOrderLine, mergeOrderDetail, normalizeOrder, representedScale } from "../src/normalize.js";
import { catalogToCsv, diffCatalog, pickingList } from "../src/practical.js";
import { duplicateVariationNames } from "../src/practical2.js";
import { variationStockGaps } from "../src/practical3.js";
import { emptyCategories } from "../src/practical4.js";
import { itemCopyFixPreview, packingSlipsMasked, stockAllocationPlan } from "../src/practical5.js";
import { bundleCandidatePlan } from "../src/practical6.js";
import { assortmentGapPlan } from "../src/practical7.js";
import { imageCount } from "../src/images.js";
import { diffValues } from "../src/quality.js";
import { effectiveStock } from "../src/stock.js";
import { customerHashKey, normalizeMail } from "../src/values.js";

const order = (items: any[], extra: any = {}) => ({ status: "ordered", ordered_at: "2026-12-01", total: 1000, items, ...extra });

describe("判定67 集計 候補1209 別名IDフォールバック", () => {
  it("無効な item_id で id を隠さず明細を合算する", () => {
    const r: any = analyzeBestSellers([order([
      { item_id: {}, id: 1, name: "A", quantity: 2, price: 100 },
      { item_id: "", id: 1, name: "A", quantity: 3, price: 100 },
    ])] as any, [{ id: 1, name: "A", price: 100, stock: 5, visible: true }] as any);
    expect(r.ranking).toHaveLength(1);
    expect(r.ranking[0].item_id).toBe(1);
    expect(r.ranking[0].quantity).toBe(5);
    expect(r.missing_item_id_lines).toBe(0);
    expect(isValidOrderLine({ item_id: "", id: 1 })).toBe(true);
    expect(normalizeOrder(order([{ item_id: {}, id: 1, quantity: 1 }])).items[0].item_id).toBe(1);
  });
  it("空白 id のカテゴリは category_id で集計・表示する", () => {
    const item: any = { id: 1, name: "本", price: 100, stock: 1, visible: true, categories: [{ id: "", category_id: 9, name: "書籍" }] };
    const cats: any = analyzeCategories([item], []);
    expect(JSON.stringify(cats)).toContain('"category_id":9');
    const empty: any = emptyCategories([{ id: "", category_id: 9, name: "書籍" }], []);
    expect(empty.categories[0].category_id).toBe(9);
    expect(empty.missing_category_id_count).toBe(0);
    const gap: any = assortmentGapPlan([item]);
    expect(gap.missing_category_id_items).toBe(0);
    expect(catalogToCsv([{ id: 1, name: "本", price: 100, stock: 1, visible: true, categories: [{ id: "", category_id: 9, name: "" }] }])).toContain("9");
  });
  it("ピッキング・在庫僅少で無効IDを化けさせない", () => {
    const p: any = pickingList([order([{ item_id: "", id: 1, name: "A", quantity: 1, variation_id: "", variation: { id: 7, name: "赤" } }])]);
    expect(p.orders[0].items[0].item_id).toBe(1);
    expect(p.orders[0].items[0].variation_id).toBe(7);
    const low = findLowStock([{ id: 1, name: "A", variations: [{ id: {}, variation_id: 8, stock: 2 }] }] as any, 5);
    expect(low[0].variation_name).toBe("種類ID 8");
  });
});

describe("判定67 集計 候補1210 詳細マージのネスト不正値", () => {
  it("ネストした空・型不正・日時不正で一覧の有効値を消さない", () => {
    const base: any = order([], {
      customer: { mail_address: "a@example.com" },
      amounts: { total: 1000, coupon_discount: { amount: 50 } },
      payment: { method: "card" },
      delivery: { dispatched_at: "2026-12-02" },
      dispatched_at: "2026-12-02",
    });
    const merged: any = mergeOrderDetail(base, {
      customer: { mail_address: 123 },
      amounts: { coupon_discount: {} },
      payment: { method: 123 },
      delivery: { dispatched_at: "garbage" },
      dispatched_at: "garbage",
    });
    expect(merged.customer.mail_address).toBe("a@example.com");
    expect(merged.amounts.coupon_discount.amount).toBe(50);
    expect(merged.payment.method).toBe("card");
    expect(merged.delivery.dispatched_at).toBe("2026-12-02");
    expect(merged.dispatched_at).toBe("2026-12-02");
  });
});

describe("判定67 集計 候補1211 unique_key 前後空白", () => {
  it("梱包・割当の order_key を trim し、代表率の詳細照合を両方向吸収する", () => {
    const o: any = order([{ item_id: 1, name: "A", quantity: 1 }], { unique_key: " k " });
    expect((packingSlipsMasked([o]) as any).slips[0].order_key).toBe("k");
    const alloc: any = stockAllocationPlan([{ id: 1, name: "A", price: 100, stock: 5 }], [o]);
    expect(alloc.allocations[0].order_key).toBe("k");
    const detail = { items: [{ item_id: 1, quantity: 1 }] };
    expect(representedScale([{ unique_key: " k " }], { k: detail }).represented).toBe(1);
    expect(representedScale([{ unique_key: "k" }], { " k ": detail }).represented).toBe(1);
  });
});

describe("判定67 集計 候補1212 種類在庫ギャップの不明件数", () => {
  it("不正要素も在庫不明として数え、brief の別名へ倒す", () => {
    const r: any = variationStockGaps([{ id: 1, name: "A", visible: true, stock: 1, variations: [
      null, { id: "", variation_id: 7, name: "", variation_name: "赤", stock: 0 },
    ] }]);
    expect(r.items[0].unknown_stock_variations).toBe(1);
    expect(r.items[0].invalid_variation_elements).toBe(1);
    expect(r.items[0].variation_stock_unknown_partial).toBe(true);
    expect(r.items[0].zero_stock_variations[0]).toEqual({ variation_id: 7, name: "赤" });
  });
});

describe("判定67 集計 候補1213 メール・ハッシュ識別", () => {
  it("アドレスとして成立しない値を顧客識別子にしない", () => {
    for (const bad of ["a@b", "a@.com", ".a@example.com", "a..b@example.com", "a@example..com", "a@-example.com", "a@example.c"]) {
      expect(normalizeMail(bad), bad).toBeNull();
    }
    expect(normalizeMail(" A@Example.COM ")).toBe("a@example.com");
    expect(customerHashKey({ customer_id_hash: " a b " })).toBeNull();
    expect(customerHashKey({ customer_id_hash: " a b ", customer_hash: "abc123" })).toBe("abc123");
  });
});

describe("判定67 集計 候補1214 画像の同一URL二重計上", () => {
  it("ID付き要素と同一URLの裸URLは1枚として数え、差分にもしない", () => {
    expect(imageCount({ images: [{ id: 1, url: "https://x/a.png" }], img: "https://x/a.png" })).toBe(1);
    expect(imageCount({ images: [{ id: 1, url: "https://x/a.png" }], img: "https://x/b.png" })).toBe(2);
    const d: any = diffCatalog(
      [{ id: 1, name: "A", images: [{ id: 1, url: "https://x/a.png" }], img: "https://x/a.png" }],
      [{ id: 1, name: "A", images: [{ id: 1, url: "https://x/a.png" }] }],
    );
    expect(d.changed).toHaveLength(0);
  });
});

describe("判定67 集計 候補1215 種類名重複の表記ゆれ", () => {
  it("大小・空白の有無ゆれも重複として検出する", () => {
    const r: any = duplicateVariationNames([{ id: 1, name: "A", variations: [
      { name: "Red" }, { name: "red" }, { name: "赤 色" }, { name: "赤色" },
    ] }]);
    expect(r.count).toBe(1);
    expect(r.items[0].duplicates).toHaveLength(2);
  });
});

describe("判定67 集計 候補1216 集計オブジェクトの並び順", () => {
  it("日別は日付順、決済・状態別は件数降順で返す", () => {
    const s: any = summarizeSales([
      order([], { ordered_at: "2026-12-03", payment_method: "bank" }),
      order([], { ordered_at: "2026-12-01", payment_method: "card" }),
      order([], { ordered_at: "2026-12-02", payment_method: "card" }),
    ] as any);
    expect(Object.keys(s.by_date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(Object.keys(s.by_payment_method)).toEqual(["card", "bank"]);
  });
  it("月別は月順、曜日別は月曜始まりで返す", () => {
    const r: any = analyzeSeasonality([
      order([], { ordered_at: "2026-12-06" }), // 日曜
      order([], { ordered_at: "2026-11-30" }), // 月曜
    ] as any, { from: "2026-11-30", to: "2026-12-06" });
    expect(Object.keys(r.by_month)).toEqual(["2026-11", "2026-12"]);
    expect(Object.keys(r.by_weekday).slice(0, 2)).toEqual(["月", "火"]);
    expect(Object.keys(r.by_weekday).at(-1)).toBe("日");
  });
});

describe("判定67 集計 候補1217 流入元ドメイン正規化", () => {
  it("URL・末尾ドット・ポートゆれを同一ドメインへ寄せる", () => {
    const r: any = analyzeCampaign([
      order([], { referrer: { site_domain: "https://Example.com/path" } }),
      order([], { referrer: { site_domain: "example.com." } }),
      order([], { referrer: { site_domain: "example.com:443" } }),
      order([], { referrer: { site_domain: "www.example.com" } }),
    ] as any);
    expect(r.by_referrer_domain["example.com"].orders).toBe(3);
    expect(r.by_referrer_domain["www.example.com"].orders).toBe(1);
  });
});

describe("判定67 集計 候補1218 名前だけ照合の表記ゆれ", () => {
  it("全角・全角空白ゆれの明細名を一意な商品へ結び付ける", () => {
    const r: any = analyzeBestSellers([order([
      { name: "ＡＢＣ", quantity: 1, price: 100 },
      { name: "A　B", quantity: 1, price: 100 },
    ])] as any, [
      { id: 1, name: "ABC", price: 100, stock: 5, visible: true },
      { id: 2, name: "A B", price: 100, stock: 5, visible: true },
    ] as any);
    expect(r.name_matched_lines).toBe(2);
    expect(r.dead_stock_count).toBe(0);
  });
  it("種類名・共起・カテゴリ名のゆれも吸収する", () => {
    const alloc: any = stockAllocationPlan(
      [{ id: 1, name: "A", price: 100, stock: 0, variations: [{ id: 7, name: "Ａ", stock: 3 }] }],
      [order([{ item_id: 1, name: "A", quantity: 2, variation_name: "A" }], { unique_key: "k" })],
    );
    expect(alloc.allocations[0].allocated).toBe(2);
    expect(alloc.allocations[0].variation_not_found).toBeFalsy();
    const bundle: any = bundleCandidatePlan([
      order([{ name: "Ａ", quantity: 1 }, { name: "B", quantity: 1 }]),
      order([{ name: "A", quantity: 1 }, { name: "B", quantity: 1 }]),
    ], 2);
    expect(bundle.count).toBe(1);
    const empty: any = emptyCategories(
      [{ id: 9, name: "書籍Ａ" }],
      [{ id: 1, name: "本", category_name: "書籍A" }],
    );
    expect(empty.count).toBe(0);
  });
});

describe("判定67 集計 候補1219 大量配列の spread クラッシュ", () => {
  it("商品20万件でも価格統計を返す", () => {
    const items = Array.from({ length: 200_000 }, (_, i) => ({ id: i + 1, name: "A", price: 100 + (i % 10), stock: 1, visible: true }));
    const r: any = analyzeShop(items as any, []);
    expect(r.price_stats.min).toBe(100);
    expect(r.price_stats.max).toBe(109);
  });
});

describe("判定67 集計 候補1220 小数金額の開示", () => {
  it("売上サマリーとレポートに小数合計・小計の件数を出す", () => {
    const orders = [order([], { total: 100.5, subtotal: 90.25 })] as any;
    const s: any = summarizeSales(orders);
    expect(s.total_sales).toBe(100.5);
    expect(s.decimal_total_orders).toBe(1);
    expect(s.decimal_subtotal_orders).toBe(1);
    expect(buildSalesReport(orders)).toContain("小数（円未満）");
  });
});

describe("判定67 集計 候補1221 整形案の誇大表現リスト", () => {
  it("文案生成側と同じ誇大表現を整形案でも除去する", () => {
    const r: any = itemCopyFixPreview([{ id: 1, name: "必ず儲かる最高の商品", detail: "激安・最強・大人気" }]);
    expect(r.items[0].after_name).not.toContain("最高");
    expect(r.items[0].after_name).not.toContain("必ず");
    expect(r.items[0].after_detail_preview).not.toContain("激安");
    expect(r.items[0].after_detail_preview).not.toContain("最強");
    expect(r.items[0].after_detail_preview).not.toContain("大人気");
  });
});

describe("判定67 集計 候補1222 同一種類重複行の二重計上", () => {
  it("完全同一の種類行は在庫合計・割当・僅少一覧で1行として扱う", () => {
    const item: any = { id: 1, name: "A", price: 100, stock: 0, visible: true, variations: [
      { id: 7, name: "赤", stock: 3 }, { id: 7, name: "赤", stock: 3 },
    ] };
    expect(effectiveStock(item)).toBe(3);
    expect(findLowStock([item], 5)).toHaveLength(1);
    const alloc: any = stockAllocationPlan([item], [order([{ item_id: 1, name: "A", quantity: 5, variation_id: 7 }], { unique_key: "k" })]);
    expect(alloc.allocations[0].allocated).toBe(3);
    // 値が違う重複行は従来どおり両方数える（異常を隠さない）
    expect(effectiveStock({ ...item, variations: [{ id: 7, name: "赤", stock: 3 }, { id: 7, name: "赤", stock: 4 }] })).toBe(7);
  });
});

describe("判定67 集計 候補1223 diffValues の重複行", () => {
  it("同一IDの重複行の増減をマルチセットで検出する", () => {
    const d: any = diffValues([{ id: 1, v: 1 }, { id: 1, v: 2 }], [{ id: 1, v: 1 }]);
    expect(d.changed).toHaveLength(0);
    expect(d.removed_ids).toEqual(["1"]);
    const d2: any = diffValues([{ id: "", item_id: 1, v: 1 }], [{ id: "", item_id: 1, v: 9 }]);
    expect(d2.changed).toHaveLength(1);
    expect(d2.added).toHaveLength(0);
  });
});

describe("判定67 集計 候補1224 深いカテゴリ階層", () => {
  it("20階層のカテゴリでも祖先を黙って切らない", () => {
    let cat: any = { id: 1, name: "階層1" };
    for (let i = 2; i <= 20; i++) cat = { id: i, name: `階層${i}`, parent: cat };
    const item: any = { id: 1, name: "本", price: 100, stock: 1, visible: true, categories: [cat] };
    const r: any = analyzeCategories([item], []);
    const rows = r.categories ?? r.rows ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(20);
  });
});
