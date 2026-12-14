import { describe, it, expect } from "vitest";
import { analyzeBestSellers, analyzeCampaign, analyzeCategories, summarizeSales } from "../src/analysis.js";
import { imageCount } from "../src/images.js";
import { variationImbalance } from "../src/insights3.js";
import { variationCoverage } from "../src/insights4.js";
import { titleKeywordFrequency, variationStockDistribution } from "../src/insights5.js";
import { diffCatalog, parseCsv, pickingList, validateItemCsv } from "../src/practical.js";
import { duplicateVariationNames } from "../src/practical2.js";
import { duplicateIdentifiers, variationStockGaps } from "../src/practical3.js";
import { variationPriceSpread } from "../src/practical4.js";
import { catalogBackupManifest, itemCopyFixPreview, packingSlipsMasked, stockAllocationPlan } from "../src/practical5.js";
import { freeShippingThresholdPlan } from "../src/practical7.js";
import { fulfillmentSlaPlan } from "../src/practical8.js";
import { diffValues } from "../src/quality.js";
import { draftSnsPost } from "../src/suggest.js";
import { charCount, nameKeyOf, validNum } from "../src/values.js";

const order = (items: any[], extra: any = {}) => ({ status: "ordered", ordered_at: "2026-12-01", total: 1000, items, ...extra });

describe("判定68 集計 候補1246 同一種重複行の横展開", () => {
  it("種類集計・重複名・在庫ギャップ・価格差で完全同一行を二重計上しない", () => {
    const item: any = { id: 1, name: "A", visible: true, stock: 3, variations: [
      { id: 7, name: "赤", stock: 3, price: 100 }, { id: 7, name: "赤", stock: 3, price: 100 },
    ] };
    const cov: any = variationCoverage([item]);
    expect(cov.total_variations).toBe(1);
    expect(cov.single_variation_items).toBe(1);
    const dist: any = variationStockDistribution([item]);
    expect(dist.total_variations).toBe(1);
    expect(dist.total_units).toBe(3);
    const imb: any = variationImbalance([{ ...item, variations: [...item.variations, { id: 8, name: "青", stock: 1, price: 100 }] }]);
    expect(imb.items[0].variations_total).toBe(2);
    expect(imb.items[0].total_stock).toBe(4);
    expect(duplicateVariationNames([item]).count).toBe(0);
    expect(variationStockGaps([item]).count).toBe(0);
    const spread: any = variationPriceSpread([{ ...item, variations: [...item.variations, { id: 8, name: "青", stock: 1, price: 400 }] }]);
    expect(spread.items[0].variation_count).toBe(2);
    expect(spread.items[0].priced_variation_count).toBe(2);
  });
});

describe("判定68 集計 候補1247 詳細キー前後空白の逆方向", () => {
  it("details側キーに前後空白があっても明細を引く", () => {
    const o: any = order([], { unique_key: "k" });
    const details = { " k ": { items: [{ item_id: 1, name: "A", quantity: 2 }] } };
    expect((pickingList([o], details) as any).orders[0].item_count).toBe(2);
    expect((packingSlipsMasked([o], details) as any).slips[0].total_quantity).toBe(2);
    const alloc: any = stockAllocationPlan([{ id: 1, name: "A", price: 100, stock: 5 }], [o], details);
    expect(alloc.allocations[0].allocated).toBe(2);
  });
});

describe("判定68 集計 候補1248 diffValues キー順・削除キー", () => {
  it("キー順だけの違いを変更にせず、削除キーをJSONでも見える形で出す", () => {
    expect(diffValues({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual({ unchanged: true });
    expect(diffValues([{ id: 1, a: 1, b: 2 }], [{ b: 2, a: 1, id: 1 }])).toEqual({ unchanged: true });
    const d: any = diffValues({ a: 1, b: 2 }, { a: 1 });
    expect(d.__removed_keys).toEqual(["b"]);
    expect(JSON.stringify(d)).toContain("b");
  });
});

describe("判定68 集計 候補1249 同一商品ID行の商品コード重複", () => {
  it("同一IDの重複行は別商品のコード重複にしない", () => {
    expect(duplicateIdentifiers([
      { id: 1, name: "A", identifier: "X" }, { id: "001", name: "A", identifier: "X" },
    ]).duplicate_count).toBe(0);
    expect(duplicateIdentifiers([
      { id: 1, name: "A", identifier: "X" }, { id: 2, name: "B", identifier: "X" },
    ]).duplicate_count).toBe(1);
  });
});

describe("判定68 集計 候補1250 不正カテゴリ要素と単独形状フォールバック", () => {
  it("IDも名前も無い要素だけなら category_id/category_name へ倒す", () => {
    const r: any = analyzeCategories([
      { id: 1, name: "本", price: 100, stock: 1, visible: true, categories: [{ name: "" }], category_id: 9, category_name: "書籍" },
    ] as any, []);
    expect(r.categories[0].category_id).toBe(9);
    expect(r.categories[0].category_name).toBe("書籍");
    expect(r.missing_category_id_items).toBe(0);
    expect(r.invalid_category_items).toBe(0);
  });
});

describe("判定68 集計 候補1251 数量0明細の負合計開示", () => {
  it("数量0でも負の明細合計を黙って落とさない", () => {
    const orders = [order([{ item_id: 1, name: "A", quantity: 0, price: 100, total: -500 }])] as any;
    const items = [{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 9, name: "書籍" }] }] as any;
    const best: any = analyzeBestSellers(orders, items);
    expect(best.negative_sales_lines).toBe(1);
    expect(best.negative_sales_yen).toBe(-500);
    const cats: any = analyzeCategories(items, orders);
    expect(cats.negative_sales_lines).toBe(1);
    expect(cats.categories[0].negative_sales).toBe(-500);
  });
});

describe("判定68 集計 候補1252 画像ID別名 image_id", () => {
  it("無効な id で image_id を隠さず同一画像を1枚に数える", () => {
    expect(imageCount({ images: [
      { id: "", image_id: 7, url: "https://x/a.png" }, { image_id: 7, url: "https://x/b.png" },
    ] })).toBe(1);
    const d: any = diffCatalog(
      [{ id: 1, name: "A", images: [{ image_id: 7, url: "https://x/a.png" }] }],
      [{ id: 1, name: "A", images: [{ id: 7, url: "https://x/a.png" }] }],
    );
    expect(d.changed).toHaveLength(0);
  });
});

describe("判定68 集計 候補1253 整形案の区切り挟み誇大表現", () => {
  it("空白・中黒を挟んだ誇大表現も除去する", () => {
    const r: any = itemCopyFixPreview([{ id: 1, name: "最 高の商品", detail: "最・強で激 安" }]);
    expect(r.count).toBe(1);
    expect(r.items[0].after_name).not.toContain("最");
    expect(r.items[0].after_detail_preview).not.toContain("強");
    expect(r.items[0].after_detail_preview).not.toContain("激");
  });
});

describe("判定68 集計 候補1254 送料無料ライン候補の切り下げ", () => {
  it("分位点を500円単位へ切り下げて候補にしない", () => {
    const r: any = freeShippingThresholdPlan(
      [600, 1249, 2000].map((subtotal) => ({ status: "ordered", subtotal })),
    );
    expect(r.candidates[0].threshold_yen).toBe(1500);
  });
});

describe("判定68 集計 候補1255 SLA空白発送日時", () => {
  it("空白のみの発送日時は不正でなく欠落として数える", () => {
    const r: any = fulfillmentSlaPlan([{ status: "dispatched", ordered_at: "2026-12-01", dispatched_at: " " }]);
    expect(r.missing_shipped_at_orders).toBe(1);
    expect(r.invalid_date_orders).toBe(0);
  });
});

describe("判定68 集計 候補1256 決済・流入元の文字列形状", () => {
  it("payment/referrer が文字列でも集計へ入れる", () => {
    const s: any = summarizeSales([order([], { payment: "Card" })] as any);
    expect(s.by_payment_method).toEqual({ card: 1 });
    const c: any = analyzeCampaign([order([], { referrer: "https://Example.com/path" })] as any);
    expect(c.by_referrer_domain["example.com"].orders).toBe(1);
  });
});

describe("判定68 集計 候補1257 名前照合キーのゼロ幅文字", () => {
  it("ゼロ幅文字の有無で名前照合を分裂させない", () => {
    expect(nameKeyOf("A\u200bB")).toBe("AB");
    expect(nameKeyOf("\ufeff商品\u2060名")).toBe("商品名");
  });
});

describe("判定68 集計 候補1258 全角数字の数値正規化", () => {
  it("全角数字・符号・小数点を数値として読む（丸数字は読まない）", () => {
    expect(validNum("１２３")).toBe(123);
    expect(validNum("＋１２．５")).toBe(12.5);
    expect(validNum("－３")).toBe(-3);
    expect(validNum("①")).toBeNull();
    expect(validNum("１，０００")).toBeNull();
  });
});

describe("判定68 集計 候補1259 CSV全角・引用符後空白", () => {
  it("全角価格・在庫と閉じ引用符後の空白を受理する", () => {
    const r: any = validateItemCsv("商品名,価格,在庫\n本,￥１，０００,３");
    expect(r.ok).toBe(true);
    expect(r.drafts[0]).toMatchObject({ price: 1000, stock: 3 });
    expect(parseCsv('"a" ,b')).toEqual([["a", "b"]]);
  });
});

describe("判定68 集計 候補1260 書記素での文字数", () => {
  it("SNS文字数とキーワード長を書記素で数える", () => {
    const draft = draftSnsPost({ name: "家族👨‍👩‍👧‍👦商品", features: ["素材"] });
    expect(draft.body_drafts[0].character_count).toBe(charCount(draft.body_drafts[0].text));
    const kw: any = titleKeywordFrequency([{ id: 1, name: "👨‍👩‍👧‍👦 商品名" }] as any);
    expect(kw.top_keywords.map((k: any) => k.keyword)).not.toContain("👨‍👩‍👧‍👦");
  });
});

describe("判定68 集計 候補1261 深いネストでのクラッシュ", () => {
  it("画像・目録ハッシュ・カタログ差分が深いネストで落ちない", () => {
    let arr: any[] = ["https://x/a.png"];
    for (let i = 0; i < 10000; i++) arr = [arr];
    expect(imageCount({ images: arr })).toBe(1);
    let deep: any = {};
    let cur = deep;
    for (let i = 0; i < 10000; i++) { cur.x = {}; cur = cur.x; }
    expect(catalogBackupManifest([{ id: 1, name: "A", extra: deep }]).item_count).toBe(1);
    const d: any = diffCatalog([{ id: 1, name: "A", images: arr }], [{ id: 1, name: "A", images: ["https://x/a.png"] }]);
    expect(d.changed).toHaveLength(0);
  });
});
