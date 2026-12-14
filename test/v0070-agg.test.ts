/** 限界ループ判定73 集計方向の回帰テスト（候補1428〜1444）。 */
import { describe, it, expect } from "vitest";
import { summarizeSales, findUndispatched, analyzeCategories, analyzeBestSellers, findLowStock } from "../src/analysis.js";
import { isCancelled, orderStatusKey, normalizeOrder } from "../src/normalize.js";
import { inventoryValuation } from "../src/insights2.js";
import { stockConcentration } from "../src/insights3.js";
import { titleKeywordFrequency, inventoryByVisibility } from "../src/insights5.js";
import { pickingList, diffCatalog } from "../src/practical.js";
import { reorderSuggestions, slowMovingItems } from "../src/practical2.js";
import { catalogBackupManifest, priceChangeSimulator } from "../src/practical5.js";
import { operationsCalendarPlan, markdownClearancePlan } from "../src/practical6.js";
import { assortmentGapPlan, inventoryTurnoverPlan } from "../src/practical7.js";
import { demandForecastPlan, seasonalItemPlan, revenueConcentrationPlan, fulfillmentSlaPlan } from "../src/practical8.js";
import { fetchItemsWith } from "../src/fetchers.js";
import { validNum, idKeyOf } from "../src/values.js";
import { parseTimestampMs, jstDateOf, addDaysToDateString } from "../src/dates.js";
import { dedupedVariations } from "../src/stock.js";
import { imageCount } from "../src/images.js";
import { suggestItemCopy, draftSnsPost } from "../src/suggest.js";

const INV = "\u200b\ufeff";
const today = new Date().toISOString();

describe("判定73 集計 候補1428 不可視のみ名前・説明のフォールバック横展開", () => {
  it("商品名が不可視のみなら title、説明が不可視のみなら description を使う", () => {
    const items: any[] = [{ id: 1, name: INV, title: "実名商品", price: 100, stock: 1, visible: true, detail: INV, description: "実説明文です" }];
    const kw = titleKeywordFrequency(items);
    expect(kw.top_keywords.map((k: any) => k.keyword)).toContain("実名商品");
    const slow = slowMovingItems(items, []);
    expect(slow.items[0].name).toBe("実名商品");
  });
  it("不可視のみの明細名は有効明細の根拠にせず、実名明細を隠さない", () => {
    const o: any = { unique_key: "a", status: "ordered", ordered_at: today,
      items: [{ name: INV, quantity: 1 }, { item_id: 2, name: "実明細", quantity: 3, price: 100 }] };
    const r = pickingList([o]);
    expect(r.item_totals.some((t: any) => t.name === "実明細")).toBe(true);
    expect(r.item_totals.every((t: any) => t.name !== INV)).toBe(true);
  });
});

describe("判定73 集計 候補1429 unique_key表示の正規化", () => {
  it("不可視のみキーは欠落として数え、混入キーは除去して表示する", () => {
    const orders: any[] = [
      { unique_key: INV, status: "ordered", ordered_at: today, total: 100 },
      { unique_key: "ab\u200bcd", status: "ordered", ordered_at: today, total: 100 },
    ];
    const s = summarizeSales(orders);
    expect(s.undispatched_keys).toEqual(["abcd"]);
    expect(s.undispatched_missing_key_orders).toBe(1);
    const f = findUndispatched(orders);
    expect(f.map((x: any) => x.unique_key).sort()).toEqual(["abcd", null].sort());
  });
});

describe("判定73 集計 候補1430 数値・IDの不可視文字と全角指数", () => {
  it("不可視混入の数値・ID、全角ｅのIDを同一視する", () => {
    expect(validNum("1\u200b000")).toBe(1000);
    expect(idKeyOf("1\u200b2")).toBe("12");
    expect(idKeyOf("\u200b12\u200b")).toBe("12");
    expect(idKeyOf("１ｅ２")).toBe("100");
    expect(idKeyOf(INV)).toBeNull();
  });
});

describe("判定73 集計 候補1431 日時解釈の不整合", () => {
  it("全角epoch・時だけオフセット・拡張年日付を読む", () => {
    expect(parseTimestampMs("１７６４５４７２０００００")).not.toBeNull();
    expect(parseTimestampMs("2026-12-01T10:00:00+09")).toBe(parseTimestampMs("2026-12-01T10:00:00+09:00"));
    expect(jstDateOf("10000-01-01")).toBe("10000-01-01");
    const next = addDaysToDateString("9999-12-31", 1);
    expect(jstDateOf(next)).toBe(next);
    expect(addDaysToDateString(next, 1)).toBe("10000-01-02");
    expect(parseTimestampMs("2026-02-30")).toBeNull();
  });
});

describe("判定73 集計 候補1432 detail配下のキャンセル・発送日時", () => {
  it("detail.cancelled_at / detail.dispatched_at を証拠にする", () => {
    expect(isCancelled({ status: "ordered", detail: { cancelled_at: today } })).toBe(true);
    expect(orderStatusKey({ status: "ordered", detail: { dispatched_at: today } })).toBe("dispatched");
    const n = normalizeOrder({ unique_key: "a", status: "ordered", ordered_at: today, detail: { shipped_at: today } } as any);
    expect(n.dispatched_at).not.toBeNull();
    const sla = fulfillmentSlaPlan([{ unique_key: "a", status: "dispatched", ordered_at: today, detail: { dispatched_at: today } }], 3);
    expect(sla.missing_shipped_at_orders).toBe(0);
  });
});

describe("判定73 集計 候補1433 深いカテゴリ階層の再帰超過", () => {
  it("階層20000でも例外なく集計する", () => {
    let c: any = { id: 20000, name: "C20000" };
    for (let i = 19999; i >= 1; i--) c = { id: i, name: "C" + i, parent: c };
    const items: any[] = [{ id: 1, name: "A", price: 100, stock: 1, visible: true, categories: [c] }];
    expect(analyzeCategories(items, []).categories.length).toBe(20000);
    expect(() => assortmentGapPlan(items)).not.toThrow();
  });
});

describe("判定73 集計 候補1434 運営カレンダーの曜日出現回数", () => {
  it("長い基準期間でも曜日平均が正しい", () => {
    const r = operationsCalendarPlan([], "2026-12-14", 100000);
    expect(r.days).toHaveLength(7);
    expect(r.days.every((d: any) => d.expected_orders === 0)).toBe(true);
  });
});

describe("判定73 集計 候補1435 同一商品ID重複行の二重計上", () => {
  const items: any[] = [
    { id: 1, name: "A", price: 1000, stock: 5, visible: true },
    { id: 1, name: "A", price: 1000, stock: 5, visible: true },
  ];
  const orders: any[] = [{ status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: 10, price: 1000 }] }];
  it("計画系は重複行を1件として数える", () => {
    expect(reorderSuggestions(items, orders, 10, 7).count).toBe(1);
    const slow = slowMovingItems(items, []);
    expect(slow.count).toBe(1);
    expect(slow.total_inventory_value).toBe(5000);
    expect(markdownClearancePlan(items, [], 90).count).toBe(1);
    expect(inventoryTurnoverPlan(items, [], 90, 60).count).toBe(1);
    expect(demandForecastPlan(items, orders, 10, 30).count).toBe(1);
    expect(priceChangeSimulator(items, orders, 10).items.length).toBeLessThanOrEqual(1);
  });
});

describe("判定73 集計 候補1436 空名の先行行が実名を隠す", () => {
  it("季節・売上集中で後行の実名を使う", () => {
    const items: any[] = [
      { id: 1, name: INV, price: 100, stock: 1, visible: true },
      { id: 1, name: "実名", price: 100, stock: 1, visible: true },
    ];
    const orders: any[] = [{ status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: 10, price: 100 }] }];
    expect(seasonalItemPlan(items, orders).items[0]?.name).toBe("実名");
    expect(revenueConcentrationPlan(items, orders).top_items[0]?.name).toBe("実名");
  });
});

describe("判定73 集計 候補1437 同点時タイブレーク", () => {
  it("入力順を入れ替えても同点の並びが同じ", () => {
    const mk = (id: number): any => ({ id, name: "商品" + id, price: 100, stock: 1, visible: true });
    const a = findLowStock([mk(3), mk(1), mk(2)], 5).map((x: any) => x.item_id ?? x.id);
    const b = findLowStock([mk(2), mk(3), mk(1)], 5).map((x: any) => x.item_id ?? x.id);
    expect(a).toEqual([1, 2, 3]);
    expect(b).toEqual(a);
    const details: any[] = [{ status: "ordered", ordered_at: today, items: [
      { item_id: 3, name: "C", quantity: 1, price: 100 },
      { item_id: 1, name: "A", quantity: 1, price: 100 },
      { item_id: 2, name: "B", quantity: 1, price: 100 }] }];
    const ranking = analyzeBestSellers(details, []).ranking.map((r: any) => r.item_id);
    expect(ranking).toEqual([1, 2, 3]);
  });
});

describe("判定73 集計 候補1438 種類重複署名の衝突・正規化漏れ", () => {
  it("不正オブジェクト在庫同士を内容で区別し、全角コードは同一視する", () => {
    const vars: any[] = [
      { id: 1, name: "赤", stock: { a: 1 }, price: 100 },
      { id: 1, name: "赤", stock: { b: 2 }, price: 100 },
      { id: 2, name: "青", stock: 1, price: 100, identifier: "ＡＢＣ" },
      { id: 2, name: "青", stock: 1, price: 100, identifier: "ABC" },
      { id: 3, name: INV, variation_name: "緑", stock: 1, price: 100 },
      { id: 3, name: "緑", stock: 1, price: 100 },
    ];
    expect(dedupedVariations(vars)).toHaveLength(4);
  });
});

describe("判定73 集計 候補1439 画像数の境界", () => {
  it("不可視のみURLを数えず、ネスト形状とクエリ順序ゆれを寄せる", () => {
    expect(imageCount({ img: INV })).toBe(0);
    expect(imageCount({ images: [{ url: INV }] })).toBe(0);
    expect(imageCount({ images: [{ image: { url: "https://e.invalid/a.png" } }] })).toBe(1);
    expect(imageCount({ images: ["https://e.invalid/a.png?b=2&a=1", "https://e.invalid/a.png?a=1&b=2"] })).toBe(1);
    const cyc: any = { url: "https://e.invalid/a.png" }; cyc.image = cyc;
    expect(imageCount({ images: [cyc] })).toBe(1);
  });
});

describe("判定73 集計 候補1440 目録ハッシュの完全性", () => {
  it("同一ID重複行の入力順でrootが変わらず、型と深部の差を検知する", () => {
    const a: any[] = [{ id: 1, name: "A", price: 100 }, { id: 1, name: "B", price: 200 }];
    const b: any[] = [...a].reverse();
    expect(catalogBackupManifest(a).root_sha256).toBe(catalogBackupManifest(b).root_sha256);
    const h = (x: any) => catalogBackupManifest([{ id: 1, name: "A", when: x }]).entries[0].sha256;
    expect(h(new Date(0))).not.toBe(h({}));
    expect(h(new Map([["a", 1]]))).not.toBe(h(new Set(["a"])));
    const deep = (v: number) => { const root: any = { id: 1, name: "A" }; let cur = root;
      for (let i = 0; i < 60; i++) { cur.next = {}; cur = cur.next; } cur.v = v; return root; };
    expect(catalogBackupManifest([deep(1)]).entries[0].sha256)
      .not.toBe(catalogBackupManifest([deep(2)]).entries[0].sha256);
  });
});

describe("判定73 集計 候補1441 商品取得ページ上限の部分取得", () => {
  it("重複行で50ページ上限に達したら明示エラーにする", async () => {
    let call = 0;
    const client: any = { get: async () => {
      call++;
      // 毎ページ新規1件＋重複99件（満杯のまま上限へ到達する）
      return [{ id: call }, ...Array.from({ length: 99 }, () => ({ id: 999999 }))];
    } };
    await expect(fetchItemsWith(client, 500)).rejects.toThrow(/ページ上限/);
  });
});

describe("判定73 集計 候補1442 差分の親カテゴリ名検出", () => {
  it("parent_nameフラット形状の変更を検出する", () => {
    const prev: any[] = [{ id: 1, name: "A", price: 100, category_id: 10, category_name: "子", parent_id: 5, parent_name: "旧親" }];
    const cur: any[] = [{ id: 1, name: "A", price: 100, category_id: 10, category_name: "子", parent_id: 5, parent_name: "新親" }];
    const d = diffCatalog(cur, prev);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].fields.some((f: any) => f.field === "categories")).toBe(true);
  });
});

describe("判定73 集計 候補1443 提案文系の不可視文字・ハッシュタグ", () => {
  it("不可視のみ特徴・説明・期間を未入力として扱う", () => {
    const copy = suggestItemCopy({ name: "商品", features: [INV, "綿100%"], currentDetail: INV });
    expect(copy.bullet_points).toEqual(["綿100%"]);
    expect(copy.issues.some((i) => i.includes("説明文が空"))).toBe(true);
    const sns = draftSnsPost({ name: "商品", announcementType: "sale", periodText: INV, eventName: INV,
      keywords: ["12345", "あ".repeat(40)] });
    expect(sns.missing_facts.some((m) => m.includes("期間"))).toBe(true);
    expect(sns.hashtag_candidates).not.toContain("#12345");
    expect(sns.hashtag_candidates.some((t) => t.length === 31)).toBe(true);
  });
});

describe("判定73 集計 候補1444 合計・積の溢れ有限化", () => {
  const big: any[] = [
    { id: 1, name: "A", price: 1e308, stock: 10, visible: true },
    { id: 2, name: "B", price: 1e308, stock: 10, visible: true },
  ];
  it("評価額・集中度がInfinity/NaNにならない", () => {
    const v = inventoryValuation(big);
    expect(Number.isFinite(v.total_value_yen)).toBe(true);
    const c = stockConcentration(big);
    expect(Number.isFinite(c.total_value_yen)).toBe(true);
    expect(c.top1_share).toBe(0.5);
    const vis = inventoryByVisibility(big);
    expect(Number.isFinite(vis.visible.value_yen)).toBe(true);
    expect(Number.isFinite(vis.hidden_value_share)).toBe(true);
  });
  it("売上合計・平均・集中度がInfinity/NaNにならない", () => {
    const orders: any[] = [
      { unique_key: "a", status: "ordered", ordered_at: today, total: 1e308 },
      { unique_key: "b", status: "ordered", ordered_at: today, total: 1e308 },
    ];
    const s = summarizeSales(orders);
    expect(Number.isFinite(s.total_sales)).toBe(true);
    expect(Number.isFinite(s.average_order_value)).toBe(true);
    const details: any[] = [{ status: "ordered", ordered_at: today, items: [
      { item_id: 1, name: "A", quantity: 10, price: 1e308 },
      { item_id: 2, name: "B", quantity: 10, price: 1e308 }] }];
    const rev = revenueConcentrationPlan(big, details);
    expect(Number.isFinite(rev.total_item_sales_yen)).toBe(true);
    expect(rev.top1_share_percent).toBe(50);
  });
});
