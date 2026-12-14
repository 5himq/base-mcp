import { describe, it, expect } from "vitest";
import { analyzeSeasonality, findDormantCustomers, findLowStock, findUndispatched, resolveSeasonalPeriod, summarizeSales } from "../src/analysis.js";
import { addDaysToDateString } from "../src/dates.js";
import { fetchItemsWith, fetchOrdersWith } from "../src/fetchers.js";
import { duplicateItems, fulfillmentAging, priceDistribution, searchItemsLocal } from "../src/insights2.js";
import { orderValueDistribution } from "../src/insights3.js";
import { priceEndingAnalysis, titleKeywordFrequency } from "../src/insights5.js";
import { hasUniqueKey, lookupOrderDetail, representedScale } from "../src/normalize.js";
import { adjustedStock, csvCell } from "../src/practical.js";
import { bulkPriceAdjustPreview, duplicateVariationNames, slowMovingItems } from "../src/practical2.js";
import { duplicateIdentifiers, priceOutliers } from "../src/practical3.js";
import { bundleCandidatePlan, operationsCalendarPlan, shippingCapacityPlan } from "../src/practical6.js";
import { cohortRetentionPlan, freeShippingThresholdPlan } from "../src/practical7.js";
import { demandForecastPlan, fulfillmentSlaPlan, seasonalItemPlan } from "../src/practical8.js";
import { dedupedVariations } from "../src/stock.js";
import { draftSnsPost, suggestItemCopy, suggestPrice } from "../src/suggest.js";
import { idKeyOf, nameKeyOf, normalizeMail, statusKeyOf } from "../src/values.js";

const futureOrder: any = { status: "ordered", ordered_at: "9999-12-31T23:00:00Z", total: 100, unique_key: "k" };

describe("判定70 集計 候補1312 日数加算の溢れ・負年", () => {
  it("巨大な日数で壊れた日付文字列を返さず、季節性期間の負年を壊さない", () => {
    expect(() => addDaysToDateString("2026-12-01", 1_000_000_000)).toThrow("大きすぎます");
    expect(addDaysToDateString("9999-12-31", 1)).toBe("10000-01-01");
    expect(resolveSeasonalPeriod({ to: "0000-02-15" }).from).toBe("-0001-11-15");
  });
});

describe("判定70 集計 候補1313 不正な基準日時", () => {
  it("未発送・休眠・滞留・運営カレンダーで Invalid time value にしない", () => {
    const bad = new Date(NaN);
    expect(() => findUndispatched([], bad)).toThrow("基準日時");
    expect(() => findDormantCustomers([], (x: string) => x, 30, bad)).toThrow("基準日時");
    expect(() => fulfillmentAging([], bad)).toThrow("基準日時");
    expect(() => operationsCalendarPlan([], "2026-12-01", 90, bad)).toThrow("基準日時");
  });
});

describe("判定70 集計 候補1314 拡張年の月・曜日・並び", () => {
  it("年10000の月キーを壊さず、曜日を undefined にせず、日別を時系列順にする", () => {
    const s: any = analyzeSeasonality([futureOrder], { from: "0001-01-01", to: "9999-12-31" });
    expect(Object.keys(s.by_month)).toEqual([]); // 期間終了9999-12-31より後の注文は期間外として開示する
    expect(s.out_of_period_orders).toBe(1);
    expect(Object.keys(s.by_weekday)).not.toContain("undefined");
    const sum: any = summarizeSales([
      { status: "ordered", ordered_at: "9999-12-31T23:00:00Z", total: 1 },
      { status: "ordered", ordered_at: "9999-12-30", total: 2 },
    ] as any);
    expect(Object.keys(sum.by_date)).toEqual(["9999-12-30", "10000-01-01"]);
    const cohort: any = cohortRetentionPlan([{ ...futureOrder, customer_id_hash: "h" }]);
    expect(cohort.cohorts[0].cohort_month).toBe("10000-01");
    const seasonal: any = seasonalItemPlan([{ id: 1, name: "A" }],
      Array(3).fill({ status: "ordered", ordered_at: "9999-12-31T23:00:00Z", items: [{ item_id: 1, quantity: 1 }] }));
    expect(seasonal.items[0].peak_month).toBe(1);
  });
});

describe("判定70 集計 候補1315 拡張年の経過日数・完了日", () => {
  it("未来注文・SLA・運営カレンダー・発送完了日を壊さない", () => {
    const aging: any = fulfillmentAging([futureOrder], new Date("9999-12-31T00:00:00Z"));
    expect(aging.future_orders).toBe(1);
    expect(aging.oldest[0].age_days).toBe(0);
    expect(findUndispatched([futureOrder], new Date("9999-12-31T00:00:00Z"))[0].age_days).toBe(0);
    const sla: any = fulfillmentSlaPlan([{ status: "ordered", ordered_at: "9999-12-30", dispatched_at: "9999-12-31T23:00:00Z" }]);
    expect(sla.median_days).toBe(2);
    const ops: any = operationsCalendarPlan([], "9999-12-31", 90);
    expect(ops.days.map((d: any) => d.date)).toContain("10000-01-01");
    const ship: any = shippingCapacityPlan([{ status: "ordered" }, { status: "ordered" }], 1, "9999-12-31");
    expect(ship.finish_date).toBe("10000-01-01");
  });
});

describe("判定70 集計 候補1316 取得上限パラメータ検証", () => {
  it("NaN・0以下・小数の上限で空結果を捏造しない", async () => {
    const c: any = { get: async () => [{ id: 1 }], post: async () => ({ orders: [], pagination: { has_next: false } }) };
    await expect(fetchItemsWith(c, NaN)).rejects.toThrow("max_items");
    await expect(fetchItemsWith(c, 0)).rejects.toThrow("max_items");
    await expect(fetchItemsWith(c, 1.5)).rejects.toThrow("max_items");
    await expect(fetchOrdersWith(c, undefined, undefined, 0)).rejects.toThrow("max_pages");
    await expect(fetchOrdersWith(c, undefined, undefined, NaN)).rejects.toThrow("max_pages");
  });
});

describe("判定70 集計 候補1317 計画パラメータの整数・範囲検証", () => {
  it("しきい値・最小在庫・丸め単位・日数・能力・最小件数の不正値を明示エラーにする", () => {
    expect(() => findLowStock([{ id: 1, name: "A", stock: 0 }] as any, NaN)).toThrow("threshold");
    expect(() => findLowStock([{ id: 1, name: "A", stock: 0 }] as any, -1)).toThrow("threshold");
    expect(() => slowMovingItems([], [], NaN)).toThrow("min_stock");
    expect(() => bulkPriceAdjustPreview([{ id: 1, price: 1000 }], 10, 3.7)).toThrow("round_to");
    expect(() => operationsCalendarPlan([], "2026-12-01", 1.5)).toThrow("period_days");
    expect(() => shippingCapacityPlan([], 1.5, "2026-12-01")).toThrow("capacity_per_day");
    expect(() => bundleCandidatePlan([], 1.5)).toThrow("min_count");
    expect(() => demandForecastPlan([], [], 2.5)).toThrow("days");
    expect(() => demandForecastPlan([], [], 90, 1.5)).toThrow("horizon_days");
  });
});

describe("判定70 集計 候補1318 中央値・平均の溢れ", () => {
  it("巨大値同士でも中央値・平均を Infinity（JSON null）にしない", () => {
    const p: any = priceDistribution([{ id: 1, price: 1e308 }, { id: 2, price: 1e308 }] as any);
    expect(p.median).toBe(1e308);
    expect(p.mean).toBe(1e308);
    const o: any = orderValueDistribution([{ status: "ordered", total: 1e308 }, { status: "ordered", total: 1e308 }] as any);
    expect(o.median).toBe(1e308);
    expect(o.mean).toBe(1e308);
    const f: any = freeShippingThresholdPlan([
      { status: "ordered", amounts: { subtotal: 1e308 } }, { status: "ordered", amounts: { subtotal: 1e308 } },
    ]);
    expect(f.median_yen).toBe(1e308);
    const out: any = priceOutliers([{ id: 1, price: 1e308 }, { id: 2, price: 1e308 }]);
    expect(out.median_price).toBe(1e308);
  });
});

describe("判定70 集計 候補1319 指数表記ID", () => {
  it("数値ID 1e21 を文字列IDと同一視する", () => {
    expect(idKeyOf(1e21)).toBe("1000000000000000000000");
    expect(idKeyOf(1e21)).toBe(idKeyOf("1000000000000000000000"));
    expect(idKeyOf(-0)).toBe("0");
  });
});

describe("判定70 集計 候補1320 異体字セレクタ・タグ文字", () => {
  it("名前・検索・重複・状態・種類名を不可視文字で分裂させない", () => {
    expect(nameKeyOf("葛\ufe0f")).toBe(nameKeyOf("葛"));
    expect(nameKeyOf("A\udb40\udc41B")).toBe("AB");
    expect(statusKeyOf("ordered\ufe0f")).toBe("ordered");
    expect((duplicateItems([{ id: 1, name: "葛\ufe0f" }, { id: 2, name: "葛" }] as any) as any).duplicate_groups).toBe(1);
    expect((searchItemsLocal([{ id: 1, name: "葛" }] as any, "葛\ufe0f") as any).hits).toBe(1);
    const dup: any = duplicateVariationNames([{ id: 1, name: "A", variations: [{ name: "赤\ufe0f" }, { name: "赤" }] }]);
    expect(dup.count).toBe(1);
  });
});

describe("判定70 集計 候補1321 メールの国際化ドメイン", () => {
  it("punycode表記と同一顧客にする", () => {
    expect(normalizeMail("a@例え.jp")).toBe("a@xn--r8jz45g.jp");
    expect(normalizeMail("a@例え.jp")).toBe(normalizeMail("a@xn--r8jz45g.jp"));
  });
});

describe("判定70 集計 候補1322 キーワード分割・価格末尾同点", () => {
  it("アンダースコア・&でも語を分け、同点の末尾を決定的に並べる", () => {
    const kw: any = titleKeywordFrequency([{ id: 1, name: "red_shoes & bag" }, { id: 2, name: "red shoes bag" }] as any);
    expect(kw.top_keywords.find((k: any) => k.keyword === "red").items_with_keyword).toBe(2);
    expect(kw.top_keywords.find((k: any) => k.keyword === "shoes").items_with_keyword).toBe(2);
    const e: any = priceEndingAnalysis([{ id: 1, price: 199 }, { id: 2, price: 100 }] as any);
    expect(e.top_endings.map((x: any) => x.ending)).toEqual(["00", "99"]);
  });
});

describe("判定70 集計 候補1323 価格提案の入力検証", () => {
  it("NaN・負の原価等を明示エラーにし、Infinity競合価格を除く", () => {
    expect(() => suggestPrice({ cost: NaN })).toThrow("原価");
    expect(() => suggestPrice({ cost: -1000 })).toThrow("原価");
    expect(() => suggestPrice({ cost: 100, shippingCost: -1 })).toThrow("送料");
    expect(() => suggestPrice({ cost: 100, desiredPrice: -1 })).toThrow("希望価格");
    const r = suggestPrice({ cost: 100, competitorPrices: [Infinity, 100, 300] });
    expect(r.competitor_stats).toEqual({ count: 2, min: 100, median: 200, max: 300 });
  });
});

describe("判定70 集計 候補1324 文案の不正な事実・非文字列要素", () => {
  it("NaN価格・負在庫を文案に入れず、非文字列要素で例外にしない", () => {
    const sns = draftSnsPost({ name: "A", price: NaN, stock: -2, features: [123 as any, "軽い"], keywords: [123 as any, "新作"] });
    const text = sns.body_drafts.map((d) => d.text).join("\n");
    expect(text).not.toContain("NaN");
    expect(sns.facts_used.join(" ")).not.toContain("-2");
    expect(sns.cautions.some((c) => c.includes("価格の入力が不正"))).toBe(true);
    expect(sns.cautions.some((c) => c.includes("在庫数の入力が不正"))).toBe(true);
    const copy = suggestItemCopy({ name: "A", features: [123 as any], currentDetail: "😀".repeat(40), price: -1, imageCount: -1 });
    expect(copy.issues.some((i) => i.includes("80字未満"))).toBe(true);
    expect(copy.description_draft).not.toContain("-1円");
  });
});

describe("判定70 集計 候補1325 誇大表現の区切り迂回・ハッシュタグ", () => {
  it("最・高 / No-1 / ソフトハイフン挟みを検出し、内部#で壊れたタグを作らない", () => {
    expect(draftSnsPost({ name: "最・高の品" }).cautions.length).toBeGreaterThan(0);
    expect(draftSnsPost({ name: "No-1の品" }).cautions.length).toBeGreaterThan(0);
    expect(draftSnsPost({ name: "最\u00ad高の品" }).cautions.length).toBeGreaterThan(0);
    const tags = draftSnsPost({ name: "商品テスト", keywords: ["a#b", "a+b"] }).hashtag_candidates;
    expect(tags).toContain("#ab");
    expect(tags.some((t) => t.slice(1).includes("#"))).toBe(false);
  });
});

describe("判定70 集計 候補1326 在庫調整の整数検証", () => {
  it("NaN・小数の増減で NaN・小数在庫を返さない", () => {
    expect(() => adjustedStock(5, 5, NaN)).toThrow("整数");
    expect(() => adjustedStock(5, 5, 1.5)).toThrow("整数");
    expect(adjustedStock(5, 5, -2)).toBe(3);
  });
});

describe("判定70 集計 候補1327 CSV文字列の型保持", () => {
  it("先行ゼロ・指数表記・日付様の商品コードを表計算で変換させない", () => {
    expect(csvCell("00123")).toContain("'00123");
    expect(csvCell("1E5")).toContain("'1E5");
    expect(csvCell("2026-12-01")).toContain("'2026-12-01");
    expect(csvCell(123)).toBe('"123"');
    expect(csvCell("通常の商品名")).not.toContain("'");
  });
});

describe("判定70 集計 候補1328 商品コード違いの種類・コード重複", () => {
  it("コードだけ違う種類行を消さず、全角コードの重複を検出する", () => {
    expect(dedupedVariations([
      { id: 1, name: "赤", stock: 5, price: 100, identifier: "A" },
      { id: 1, name: "赤", stock: 5, price: 100, identifier: "B" },
    ])).toHaveLength(2);
    const dup: any = duplicateIdentifiers([
      { id: 1, name: "A", identifier: "ＡＢＣ１２３" },
      { id: 2, name: "B", identifier: "ABC123" },
    ]);
    expect(dup.duplicate_count).toBe(1);
  });
});

describe("判定70 集計 候補1329 unique_key の不可視文字", () => {
  it("詳細照合・代表率・有効判定を不可視文字ゆれで外さない", () => {
    expect(hasUniqueKey({ unique_key: "\u200b" })).toBe(false);
    expect(lookupOrderDetail({ k: { items: [{ item_id: 1 }] } }, "k\u200b")).toEqual({ items: [{ item_id: 1 }] });
    expect(lookupOrderDetail({ "k\u200b": { items: [{ item_id: 1 }] } }, "k")).toEqual({ items: [{ item_id: 1 }] });
    const r = representedScale([{ unique_key: "k\u200b" }], { k: { items: [{ item_id: 1, quantity: 1 }] } });
    expect(r.represented).toBe(1);
  });
});

describe("判定70 集計 候補1330 同時購入ペアの爆発上限", () => {
  it("相異なる商品が100件を超える注文はペア集計から外して開示する", () => {
    const lines = Array.from({ length: 101 }, (_, i) => ({ item_id: i + 1, quantity: 1 }));
    const r: any = bundleCandidatePlan([{ status: "ordered", items: lines }], 1);
    expect(r.pair_truncated_orders).toBe(1);
    expect(r.count).toBe(0);
    const ok: any = bundleCandidatePlan([
      { status: "ordered", items: [{ item_id: 1, quantity: 1 }, { item_id: 2, quantity: 1 }] },
      { status: "ordered", items: [{ item_id: 1, quantity: 1 }, { item_id: 2, quantity: 1 }] },
    ], 2);
    expect(ok.pair_truncated_orders).toBe(0);
    expect(ok.count).toBe(1);
  });
});
