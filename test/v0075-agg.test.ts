/** 限界ループ判定78 集計方向の回帰テスト（0.0.75 集計18件）。 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sumFinite, dedupeItemsById, customerHashKey } from "../src/values.js";
import { summarizeSales, analyzeCampaign, analyzeCategories, resolveSeasonalPeriod } from "../src/analysis.js";
import { fetchItemsWith } from "../src/fetchers.js";
import { imageCount } from "../src/images.js";
import { diffCatalog, csvCell, catalogToCsv, validateItemCsv, buildDoctor } from "../src/practical.js";
import { mergeOrderDetail } from "../src/normalize.js";
import { emptyCategories } from "../src/practical4.js";
import { salesGoalGap, stockAllocationPlan } from "../src/practical5.js";
import { shippingCapacityPlan } from "../src/practical6.js";
import { priceOutliers } from "../src/practical3.js";
import { draftSnsPost } from "../src/suggest.js";

const ord = (total: number, extra: any = {}) => ({ status: "ordered", total, ...extra });

describe("判定78-1 補償付き加算で巨大値相殺時に小さい実値を消さない", () => {
  it("sumFinite / summarizeSales / analyzeCampaign / salesGoalGap", () => {
    expect(sumFinite([1e308, 100, -1e308])).toBe(100);
    expect(sumFinite([100, -1e308, 1e308])).toBe(100);
    const orders = [ord(1e308), ord(100), ord(-1e308)] as any;
    const s = summarizeSales(orders);
    expect(s.total_sales).toBe(100);
    const dated = summarizeSales([
      ord(1e308, { ordered_at: "2026-12-01T10:00:00+09:00" }),
      ord(100, { ordered_at: "2026-12-01T11:00:00+09:00" }),
      ord(-1e308, { ordered_at: "2026-12-01T12:00:00+09:00" }),
    ] as any);
    expect(dated.by_date["2026-12-01"].sales).toBe(100);
    const c = analyzeCampaign(orders);
    expect(c.total_sales).toBe(100);
    expect(Object.values(c.by_via)[0].sales).toBe(100);
    expect(Object.values(c.by_referrer_domain)[0].sales).toBe(100);
    const g = salesGoalGap(orders, 1000, 10);
    expect(g.current_yen).toBe(100);
    expect(g.gap_yen).toBe(900);
  });
});

describe("判定78-2 fetchItemsWith は item_id 別名を重複排除し後行実値をマージする", () => {
  it("id/item_id 混在の重複行を1件にし、欠落項目を後行で補う", async () => {
    const batch = [
      { id: 1, name: "", price: null, stock: 1, categories: [{ id: 10, name: "A" }] },
      { item_id: "001", name: "商品", price: 500, stock: 1, categories: [{ id: 11, name: "B" }] },
      { id: 2, name: "別商品", price: 100, stock: 2 },
    ];
    const client: any = { get: async () => batch };
    const items: any[] = await fetchItemsWith(client, 100);
    expect(items).toHaveLength(2);
    expect(items[0].name).toBe("商品");
    expect(items[0].price).toBe(500);
    expect(items[0].categories.map((c: any) => c.id)).toEqual([10, 11]);
  });
});

describe("判定78-3 dedupeItemsById は variations/categories/images を和集合にする", () => {
  it("後行だけの要素を残し、同一ID要素は後行実値優先・欠落は先行保持", () => {
    const out = dedupeItemsById([
      { id: 1, name: "A",
        variations: [{ id: 11, name: "赤", stock: 1, price: 100 }, { id: 12, name: "青", stock: 2 }],
        categories: [{ id: 21, name: "親" }],
        images: [{ id: 31, url: "https://example.com/a.jpg" }] },
      { item_id: 1,
        variations: [{ id: 11, name: "", stock: 5 }, { id: 13, name: "緑", stock: 3 }],
        categories: [{ id: 21, name: "親・改" }, { name: "名前だけ" }],
        images: [{ id: 31, url: "https://example.com/a2.jpg" }, { url: "https://example.com/b.jpg" }] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].variations.map((v: any) => v.id)).toEqual([11, 12, 13]);
    expect(out[0].variations[0]).toMatchObject({ name: "赤", stock: 5, price: 100 });
    expect(out[0].categories).toHaveLength(2);
    expect(out[0].categories[0].name).toBe("親・改");
    expect(out[0].images).toHaveLength(2);
    expect(out[0].images[0].url).toBe("https://example.com/a2.jpg");
  });
});

describe("判定78-4 images ネスト形状の枚数", () => {
  it("{id,image:{url}} は1枚、{image_url:{url}} も1枚", () => {
    expect(imageCount({ images: [{ id: 1, image: { url: "https://example.com/a.jpg" } }] })).toBe(1);
    expect(imageCount({ images: [{ image_url: { url: "https://example.com/a.jpg" } }] })).toBe(1);
    expect(imageCount({ image_url: { url: "https://example.com/a.jpg" } })).toBe(1);
    expect(imageCount({ image: { image_url: { url: "https://example.com/a.jpg" } } })).toBe(1);
    expect(imageCount({ images: [
      { id: 1, image: { url: "https://example.com/a.jpg" } },
      { id: 2, image: { url: "https://example.com/b.jpg" } },
    ] })).toBe(2);
  });
});

describe("判定78-5 diffCatalog 第2別名コードの変更検知", () => {
  it("identifier 同値でも code/sku/barcode の変更を出す", () => {
    const base = { id: 1, name: "A", price: 100, stock: 1, identifier: "MAIN" };
    for (const key of ["code", "sku", "barcode"]) {
      const d = diffCatalog([{ ...base, [key]: "SUB-2" }], [{ ...base, [key]: "SUB-1" }]);
      expect(d.counts.changed, key).toBe(1);
      expect(d.changed[0].fields.some((f: any) => f.field === "identifier"), key).toBe(true);
    }
    // 別名の入替・主コードと同値の別名追加は変更にしない
    const same = diffCatalog(
      [{ ...base, sku: "SUB" }],
      [{ ...base, code: "SUB" }],
    );
    expect(same.counts.changed).toBe(0);
    // 種類の第2別名も検知する
    const v = diffCatalog(
      [{ ...base, variations: [{ id: 11, name: "赤", stock: 1, identifier: "V1", sku: "S2" }] }],
      [{ ...base, variations: [{ id: 11, name: "赤", stock: 1, identifier: "V1", sku: "S1" }] }],
    );
    expect(v.changed[0].fields.some((f: any) => f.field === "variations")).toBe(true);
  });
});

describe("判定78-6 diffCatalog 親stock変更を種類合計で隠さない", () => {
  it("種類合計が同じでも親stockが変われば stock 変更を出す", () => {
    const vars = [{ id: 11, name: "赤", stock: 10 }];
    const d = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 5, variations: vars }],
      [{ id: 1, name: "A", price: 100, stock: 10, variations: vars }],
    );
    expect(d.counts.changed).toBe(1);
    const f = d.changed[0].fields.find((x: any) => x.field === "stock");
    expect(f).toMatchObject({ before: 10, after: 10, before_parent_stock: 10, after_parent_stock: 5 });
  });
});

describe("判定78-7 mergeOrderDetail 無効配列・item_count で一覧実値を上書きしない", () => {
  it("categories/images の無効要素だけの配列と item_count:'abc' を退ける", () => {
    const list = { unique_key: "k1", status: "ordered", item_count: 3,
      categories: [{ id: 1, name: "カテゴリ" }],
      images: [{ id: 2, url: "https://example.com/a.jpg" }],
      variations: [{ id: 3, name: "赤", stock: 1 }] };
    const merged = mergeOrderDetail(list, { unique_key: "k1", item_count: "abc",
      categories: [{ id: null, name: "" }],
      images: [{ url: "" }],
      variations: [null, {}] });
    expect(merged.item_count).toBe(3);
    expect(merged.categories).toEqual(list.categories);
    expect(merged.images).toEqual(list.images);
    expect(merged.variations).toEqual(list.variations);
    // 有効な詳細値は従来どおり上書きする
    const merged2 = mergeOrderDetail(list, { unique_key: "k1", item_count: 5,
      categories: [{ id: 9, name: "新カテゴリ" }] });
    expect(merged2.item_count).toBe(5);
    expect(merged2.categories).toEqual([{ id: 9, name: "新カテゴリ" }]);
  });
});

describe("判定78-8 analyzeCategories 名前だけカテゴリの形状分裂を合算する", () => {
  it("categories:[{name:C}] と category_name:C を同じカテゴリに数える", () => {
    const r: any = analyzeCategories([
      { id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [{ name: "共通" }] },
      { id: 2, name: "B", price: 100, stock: 2, visible: true, category_name: "共通" },
      { id: 3, name: "C", price: 100, stock: 3, visible: true, categories: [{ category_name: "共通" }] },
    ] as any, []);
    const rows = r.categories.filter((c: any) => c.category_name === "共通");
    expect(rows).toHaveLength(1);
    expect(rows[0].item_count).toBe(3);
    expect(rows[0].stock_units).toBe(6);
  });
});

describe("判定78-9 emptyCategories parent_name のみの親を使用中と数える", () => {
  it("parent_id が無く parent_name だけでも親を空に数えない", () => {
    const cats = [
      { id: 1, name: "親" }, { id: 2, name: "子" }, { id: 3, name: "未使用" },
    ];
    const byItem = emptyCategories(cats, [
      { id: 10, categories: [{ id: 2, name: "子", parent_name: "親" }] },
    ]);
    expect(byItem.categories.map((c: any) => c.name)).toEqual(["未使用"]);
    const byFlat = emptyCategories(cats, [
      { id: 10, category_name: "子", parent_name: "親" },
    ]);
    expect(byFlat.categories.map((c: any) => c.name)).toEqual(["未使用"]);
    const byDef = emptyCategories(
      [{ id: 1, name: "親" }, { id: 2, name: "子", parent_name: "親" }, { id: 3, name: "未使用" }],
      [{ id: 10, categories: [{ id: 2, name: "子" }] }],
    );
    expect(byDef.categories.map((c: any) => c.name)).toEqual(["未使用"]);
  });
});

describe("判定78-10 csvCell 数値・年月様文字列の保護", () => {
  it('"100.0" "1000.00" "12/2026" "Jan-26" を文字列として保護する', () => {
    for (const v of ["100.0", "1000.00", "12/2026", "Jan-26", "-100.50", "12-2026", "26-Jan"]) {
      expect(csvCell(v), v).toContain(`'${v}`);
    }
    expect(csvCell(100)).toBe('"100"');
    expect(csvCell("通常の商品名")).not.toContain("'");
  });
});

describe("判定78-11 catalogToCsv → validateItemCsv 往復", () => {
  it("id/visible/categories/stock_unknown を許容し ignored_headers で明示する", () => {
    const csv = catalogToCsv([
      { id: 1, name: "商品A", price: 1000, stock: 3, visible: true, identifier: "A-001",
        categories: [{ id: 10, name: "カテゴリ" }] },
      { id: 2, name: "2026-12", price: 500, stock: 0, visible: false, identifier: "00123",
        categories: [] },
    ]);
    const v: any = validateItemCsv(csv);
    expect(v.ok).toBe(true);
    expect(v.errors).toEqual([]);
    expect(v.drafts).toHaveLength(2);
    expect(v.drafts[0]).toMatchObject({ name: "商品A", price: 1000, stock: 3, identifier: "A-001" });
    expect(v.drafts[1]).toMatchObject({ name: "2026-12", identifier: "00123" });
    expect(v.ignored_headers).toEqual(expect.arrayContaining(["id", "visible", "categories", "stock_unknown"]));
    expect(v.note).toContain("取り込みません");
    // 未知ヘッダーは従来どおりエラー
    const bad: any = validateItemCsv("name,price,unknown_col\nA,100,x");
    expect(bad.ok).toBe(false);
  });
});

describe("判定78-12 customerHashKey base64/base64url・パディングゆれ統一", () => {
  it("+/ と -_、末尾 = の有無・個数で分裂させない", () => {
    const a = customerHashKey({ customer_id_hash: "ab+cd/ef==" });
    expect(customerHashKey({ customer_id_hash: "ab-cd_ef" })).toBe(a);
    expect(customerHashKey({ customer_id_hash: "ab-cd_ef=" })).toBe(a);
    expect(customerHashKey({ customer_hash: "AB+CD/EF" })).toBe(a);
    expect(customerHashKey({ customer_id_hash: "ab+cd/eg==" })).not.toBe(a);
  });
});

describe("判定78-13 shippingCapacityPlan 不正な item_count_unknown_lines の下限開示", () => {
  it('"abc" でも pending_units を下限として開示する', () => {
    const r: any = shippingCapacityPlan([
      { status: "ordered", item_count: 2, item_count_unknown_lines: "abc" },
    ], 10, "2026-12-14");
    expect(r.pending_units).toBe(2);
    expect(r.pending_units_is_lower_bound).toBe(true);
    expect(r.item_count_unknown_lines_invalid_orders).toBe(1);
    expect(r.note).toContain("下限");
    const ok: any = shippingCapacityPlan([
      { status: "ordered", item_count: 2, item_count_unknown_lines: 0 },
    ], 10, "2026-12-14");
    expect(ok.pending_units_is_lower_bound).toBe(false);
    expect(ok.item_count_unknown_lines_invalid_orders).toBe(0);
  });
});

describe("判定78-14 priceOutliers ratio_to_median を0に丸めない", () => {
  it("小さい比率は有効数字で出す", () => {
    const items = [
      { id: 1, name: "安い", price: 1 },
      { id: 2, name: "A", price: 1_000_000 },
      { id: 3, name: "B", price: 1_000_000 },
      { id: 4, name: "C", price: 1_000_000 },
    ];
    const r: any = priceOutliers(items, 5);
    const row = r.items.find((x: any) => x.item_id === 1);
    expect(row).toBeTruthy();
    expect(row.ratio_to_median).toBeGreaterThan(0);
    expect(row.ratio_to_median).toBeCloseTo(1e-6, 12);
  });
});

describe("判定78-15 draftSnsPost 割引率を100%OFFにしない", () => {
  it("originalPrice:1e308 salePrice:1 は99.9%OFF上限", () => {
    const r = draftSnsPost({ name: "商品", announcementType: "sale",
      originalPrice: 1e308, salePrice: 1 } as any);
    const text = r.body_drafts.map((d) => d.text).join("\n") + r.facts_used.join("\n");
    expect(text).not.toContain("100%OFF");
    expect(text).toContain("99.9%OFF");
    // 割引後0円は従来どおり100%OFF
    const free = draftSnsPost({ name: "商品", announcementType: "sale",
      originalPrice: 1000, salePrice: 0 } as any);
    expect(free.body_drafts.map((d) => d.text).join("\n")).toContain("100%OFF");
  });
});

describe("判定78-16 stockAllocationPlan 同一商品重複行で在庫プールを二重化しない", () => {
  it("重複行の在庫を合算せず1行分だけ割り当てる", () => {
    const items = [
      { id: 1, name: "A", stock: 3 },
      { item_id: 1, name: "A", stock: 3 },
    ];
    const orders = [{ unique_key: "k1", status: "ordered",
      items: [{ item_id: 1, name: "A", quantity: 5 }] }];
    const r: any = stockAllocationPlan(items, orders);
    expect(r.allocations[0]).toMatchObject({ needed: 5, allocated: 3, shortage: 2 });
    expect(r.duplicate_item_ids).toEqual(["1"]);
  });
});

describe("判定78-17 resolveSeasonalPeriod 実在しない日付は明示エラー", () => {
  it('from:"2026-02-30" を黙って置換しない', () => {
    expect(() => resolveSeasonalPeriod({ from: "2026-02-30" })).toThrow(/開始日が実在しない日付/);
    expect(() => resolveSeasonalPeriod({ to: "2026-02-30" })).toThrow(/終了日が実在しない日付/);
    expect(() => resolveSeasonalPeriod({ from: "garbage" })).toThrow(/開始日/);
    // 省略・片側指定の補完は従来どおり
    expect(resolveSeasonalPeriod({ from: "2026-10-01" }, "2026-12-13"))
      .toEqual({ from: "2026-10-01", to: "2026-12-13" });
    expect(resolveSeasonalPeriod({}, "2026-12-13"))
      .toEqual({ from: "2026-09-13", to: "2026-12-13" });
    expect(resolveSeasonalPeriod({ from: "" }, "2026-12-13"))
      .toEqual({ from: "2026-09-13", to: "2026-12-13" });
  });
});

describe("判定78-18 buildDoctor スケジュールファイル優先順位と通常ファイル・サイズ上限", () => {
  it("CLI優先で判定し、ディレクトリ・巨大ファイルをエラーにする", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-doctor-"));
    const good = join(dir, "good.json");
    const bad = join(dir, "bad.json");
    writeFileSync(good, JSON.stringify([{ name: "daily", schedule: "daily:09:00", task: "low_stock_check" }]));
    writeFileSync(bad, "{not json");
    // env が不正でも CLI の正常ファイルが優先される（実起動と同順）
    const cliWins = buildDoctor(
      { BASE_MCP_MOCK: "1", BASE_MCP_SCHEDULE_FILE: bad }, "22.0.0", [`--scheduler=${good}`]);
    expect(cliWins.findings.some((f: any) => f.code.startsWith("schedule_file"))).toBe(false);
    // CLI が不正なら env が正常でもエラー（CLI優先）
    const cliBad = buildDoctor(
      { BASE_MCP_MOCK: "1", BASE_MCP_SCHEDULE_FILE: good }, "22.0.0", ["--scheduler", bad]);
    expect(cliBad.findings.some((f: any) => f.code === "schedule_file_invalid")).toBe(true);
    // ディレクトリは通常ファイルでない
    const sub = join(dir, "subdir"); mkdirSync(sub);
    const notFile = buildDoctor({ BASE_MCP_MOCK: "1", BASE_MCP_SCHEDULE_FILE: sub }, "22.0.0", []);
    expect(notFile.findings.some((f: any) => f.code === "schedule_file_not_file")).toBe(true);
    expect(notFile.ok).toBe(false);
    // サイズ上限（100万文字）超は読まずにエラー
    const huge = join(dir, "huge.json");
    writeFileSync(huge, " ".repeat(1_000_001));
    const tooLarge = buildDoctor({ BASE_MCP_MOCK: "1", BASE_MCP_SCHEDULE_FILE: huge }, "22.0.0", []);
    expect(tooLarge.findings.some((f: any) => f.code === "schedule_file_too_large")).toBe(true);
    expect(tooLarge.ok).toBe(false);
  });
});
