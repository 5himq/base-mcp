import { describe, it, expect } from "vitest";
import { analyzeBestSellers, analyzeCampaign, findDormantCustomers, resolveSeasonalPeriod, summarizeSales } from "../src/analysis.js";
import { compactValue } from "../src/compact.js";
import { addDaysToDateString, jstDateOf, jstToday, parseTimestampMs } from "../src/dates.js";
import { imageCount } from "../src/images.js";
import { duplicateItems, searchItemsLocal } from "../src/insights2.js";
import { titleLengthDistribution } from "../src/insights4.js";
import { titleKeywordFrequency } from "../src/insights5.js";
import { isCancelled } from "../src/normalize.js";
import { catalogToCsv, cloneDraftPayload, diffCatalog, parseCsv, parseCsvWithLines, validateItemCsv } from "../src/practical.js";
import { reorderSuggestions } from "../src/practical2.js";
import { bundleCandidatePlan } from "../src/practical6.js";
import { diffValues } from "../src/quality.js";
import { charCount, customerHashKey, idKeyOf, idValue, nameKeyOf, normalizeMail, statusKeyOf, validNum } from "../src/values.js";

const order = (extra: any = {}) => ({ status: "ordered", ordered_at: "2026-12-01", total: 1000, items: [{ item_id: 1, name: "商品A", quantity: 1, price: 1000 }], ...extra });

describe("判定69 集計 候補1279 全角ID", () => {
  it("全角数字・符号のIDを数値IDと同一視する", () => {
    expect(idKeyOf("１２３")).toBe("123");
    expect(idKeyOf("＋００７")).toBe("7");
    expect(idKeyOf("－０")).toBe("0");
    expect(idValue("１２３")).toBe(123);
  });
});

describe("判定69 集計 候補1280 状態キーの全角・ゼロ幅", () => {
  it("全角・ゼロ幅ゆれで状態・決済分類を分裂させない", () => {
    expect(statusKeyOf("ＯＲＤＥＲＥＤ")).toBe("ordered");
    expect(isCancelled({ status: "cancel\u200bled" })).toBe(true);
    const s: any = summarizeSales([order({ payment: "Ｃａｒｄ" })] as any);
    expect(s.by_payment_method).toEqual({ card: 1 });
  });
});

describe("判定69 集計 候補1281 メール・ハッシュのゼロ幅", () => {
  it("メールはゼロ幅を除いて同一顧客化し、ハッシュは識別不能へ倒す", () => {
    expect(normalizeMail("a\u200b@example.com")).toBe("a@example.com");
    expect(normalizeMail("a@exam\u200bple.com")).toBe("a@example.com");
    expect(customerHashKey({ customer_id_hash: "abc\u200bdef" })).toBeNull();
    expect(customerHashKey({ customer_id_hash: "abc\u200bdef", customer_hash: "abcdef" })).toBe("abcdef");
  });
});

describe("判定69 集計 候補1282 名前・文字数の不可視文字", () => {
  it("ソフトハイフン等で名前照合・検索・キーワード・文字数を分裂させない", () => {
    expect(nameKeyOf("A\u00adB")).toBe("AB");
    expect(charCount("商\u200b品")).toBe(2);
    expect((searchItemsLocal([{ id: 1, name: "商品A" }] as any, "商\u200b品") as any).hits).toBe(1);
    expect((duplicateItems([{ id: 1, name: "商\u200b品" }, { id: 2, name: "商品" }] as any) as any).duplicate_groups).toBe(1);
    const kw: any = titleKeywordFrequency([{ id: 1, name: "商\u200b品 テスト" }, { id: 2, name: "商品 テスト" }] as any);
    expect(kw.top_keywords.find((k: any) => k.keyword === "商品").items_with_keyword).toBe(2);
    expect((titleLengthDistribution([{ id: 1, name: "商\u200b品" }] as any) as any).median_chars).toBe(2);
  });
});

describe("判定69 集計 候補1283 U+2212マイナス", () => {
  it("数学用マイナス記号の数値を読む", () => {
    expect(validNum("−3")).toBe(-3);
    expect(validNum("−１２．５")).toBe(-12.5);
  });
});

describe("判定69 集計 候補1284 日時の全角・年境界・日数検証", () => {
  it("全角日時を読み、年10000のJST日付を壊さず、不正日数を明示エラーにする", () => {
    expect(jstDateOf("２０２６-１２-０１")).toBe("2026-12-01");
    expect(parseTimestampMs("2026-12-01T10:00:00+09：00")).toBe(parseTimestampMs("2026-12-01T10:00:00+09:00"));
    expect(jstDateOf("9999-12-31T23:00:00Z")).toBe("10000-01-01");
    expect(() => addDaysToDateString("2026-12-01", 1.5)).toThrow("整数");
    expect(() => addDaysToDateString("2026-12-01", NaN)).toThrow("整数");
    expect(() => jstToday(new Date(NaN))).toThrow("基準日時");
  });
});

describe("判定69 集計 候補1285 画像URL正規化・別名", () => {
  it("大小・既定ポート・%エンコードゆれと image_url/imageId 別名を同一画像に数える", () => {
    expect(imageCount({ images: ["HTTPS://Example.COM:443/a.png", "https://example.com/a.png"] })).toBe(1);
    expect(imageCount({ images: ["https://x/%61.png", "https://x/a.png"] })).toBe(1);
    expect(imageCount({ images: [{ image_url: "https://x/a.png" }] })).toBe(1);
    expect(imageCount({ images: [{ imageId: 7, url: "https://x/a.png" }, { id: 7, url: "https://x/b.png" }] })).toBe(1);
    const d: any = diffCatalog(
      [{ id: 1, name: "A", images: ["HTTPS://Example.COM:443/a.png"] }],
      [{ id: 1, name: "A", images: ["https://example.com/a.png"] }],
    );
    expect(d.changed).toHaveLength(0);
  });
});

describe("判定69 集計 候補1286 CSV引用符前空白・CR行数", () => {
  it("開き引用符前の空白を許容し、引用符内CR単独改行を行数に数える", () => {
    expect(parseCsv(' "a" ,b')).toEqual([["a", "b"]]);
    const rows = parseCsvWithLines('a,b\n"x\ry",2\nc,3');
    expect(rows[2].line).toBe(4);
  });
});

describe("判定69 集計 候補1287 CSV検証の表記ゆれと厳密化", () => {
  it("全角コード・絵文字名・在庫桁区切りを受理し、不正な価格表記を別金額にしない", () => {
    const ok: any = validateItemCsv("商品名,価格,在庫,商品コード\n本,100,\"1,000\",ＡＢＣ１２３");
    expect(ok.ok).toBe(true);
    expect(ok.drafts[0]).toMatchObject({ stock: 1000, identifier: "ABC123" });
    expect(validateItemCsv("商品名,価格\n" + "😀".repeat(200) + ",100").ok).toBe(true);
    expect(validateItemCsv('商品名,価格\n本,"1 0 0"').ok).toBe(false);
    expect(validateItemCsv('商品名,価格\n本,",100,"').ok).toBe(false);
    expect(validateItemCsv("商品名,価格\n本,￥1,000円").ok).toBe(false); // 引用符なしカンマは列ずれとして検出
    expect(validateItemCsv('商品名,価格\n本,"￥1,000円"').drafts[0].price).toBe(1000);
  });
});

describe("判定69 集計 候補1288 目録CSVのカテゴリ重複表示", () => {
  it("同一カテゴリの重複要素を二重表示しない", () => {
    const csv = catalogToCsv([{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ id: 9, name: "書籍" }, { id: 9, name: "書籍" }] }]);
    expect(csv).toContain('"書籍"');
    expect(csv).not.toContain("書籍 / 書籍");
  });
});

describe("判定69 集計 候補1289 複製名の書記素切り詰め", () => {
  it("255書記素で切り詰めサロゲートペアを分断しない", () => {
    const draft: any = cloneDraftPayload({ name: "😀".repeat(300), price: 100, stock: 1 });
    expect(charCount(draft.name)).toBe(255);
    expect(draft.name).not.toMatch(/[\ud800-\udbff]$/);
  });
});

describe("判定69 集計 候補1290 流入元ドメイン正規化", () => {
  it("プロトコル相対URLと国際化ドメインを同一流入元に寄せる", () => {
    const a: any = analyzeCampaign([order({ referrer: "//Example.com/path" })] as any);
    expect(a.by_referrer_domain["example.com"].orders).toBe(1);
    const b: any = analyzeCampaign([order({ referrer: "https://例え.jp/x" }), order({ referrer: "https://xn--r8jz45g.jp/y" })] as any);
    expect(Object.keys(b.by_referrer_domain)).toHaveLength(1);
    expect(Object.values(b.by_referrer_domain)[0]).toMatchObject({ orders: 2 });
  });
});

describe("判定69 集計 候補1291 標本拡大率の非有限値", () => {
  it("Infinity scaleで集計値をnull化せず1に倒す", () => {
    const best: any = analyzeBestSellers([order()] as any, [{ id: 1, name: "商品A", price: 1000, stock: 1, visible: true }] as any, false, Infinity);
    expect(best.ranking[0].sales).toBe(1000);
    expect(best.ranking[0].sample_scale).toBe(1);
    const bundle: any = bundleCandidatePlan([order()], 1, Infinity);
    expect(bundle.sample_scale).toBe(1);
    const reorder: any = reorderSuggestions([{ id: 1, name: "商品A", price: 1000, stock: 5, visible: true }], [order()], 30, 7, Infinity);
    expect(reorder.sample_scale).toBe(1);
  });
});

describe("判定69 集計 候補1292 休眠顧客パラメータ検証", () => {
  it("NaN閾値・負limit・不正minOrdersを明示エラーにする", () => {
    const hash = (m: string) => m;
    expect(() => findDormantCustomers([], hash, NaN)).toThrow("threshold_days");
    expect(() => findDormantCustomers([], hash, 30, new Date(), -1)).toThrow("limit");
    expect(() => findDormantCustomers([], hash, 30, new Date(), 50, 0)).toThrow("min_orders");
  });
});

describe("判定69 集計 候補1293 季節性期間の逆転・不正基準日", () => {
  it("逆転指定を入替で解釈し、不正な基準日でNaN期間にしない", () => {
    expect(resolveSeasonalPeriod({ from: "2026-12-10", to: "2026-12-01" })).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    const r = resolveSeasonalPeriod({}, "garbage");
    expect(r.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.from <= r.to).toBe(true);
  });
});

describe("判定69 集計 候補1294 計画パラメータ検証", () => {
  it("負・NaNの日数やmin_countで推奨・0件を捏造しない", () => {
    expect(() => reorderSuggestions([], [], NaN)).toThrow("days");
    expect(() => reorderSuggestions([], [], -30)).toThrow("days");
    expect(() => reorderSuggestions([], [], 30, -1)).toThrow("lead_days");
    expect(() => bundleCandidatePlan([], NaN)).toThrow("min_count");
  });
});

describe("判定69 集計 候補1295 非JSON値のcompact・diff", () => {
  it("BigInt/Date/Map/Set/undefined/NaNで例外・消失・同一視をしない", () => {
    const compact: any = compactValue({ b: 10n, d: new Date(0), m: new Map([["a", 1]]), s: new Set([1]) });
    expect(compact).toEqual({ b: "10", d: "1970-01-01T00:00:00.000Z", m: [["a", 1]], s: [1] });
    expect(() => JSON.stringify(compact)).not.toThrow();
    expect(diffValues({ a: undefined }, {})).not.toEqual({ unchanged: true });
    expect(diffValues({ a: NaN }, { a: NaN })).toEqual({ unchanged: true });
    expect(diffValues({ a: 10n }, { a: 10n })).toEqual({ unchanged: true });
    expect(diffValues({ a: -0 }, { a: 0 })).not.toEqual({ unchanged: true });
  });
});
