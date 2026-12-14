/** 限界ループ判定76 集計方向の回帰テスト（候補1562〜1577）。 */
import { describe, it, expect } from "vitest";
import { hasVisibleText, charCount, codeTextOf, compareIdKeys, dedupeItemsById, customerHashKey } from "../src/values.js";
import { assertDateRange, jstToday, isValidDateString, normalizeDateString } from "../src/dates.js";
import { resolveSeasonalPeriod, analyzeSeasonality, analyzeBestSellers, analyzeCampaign } from "../src/analysis.js";
import { isCancelled, orderStatusKey, mergeOrderDetail } from "../src/normalize.js";
import { orderStateKey } from "../src/order-state.js";
import { fetchOrdersWith } from "../src/fetchers.js";
import { dedupedVariations, effectiveStock } from "../src/stock.js";
import { diffCatalog, currentStock } from "../src/practical.js";
import { reorderSuggestions } from "../src/practical2.js";
import { packingSlipsMasked } from "../src/practical5.js";
import { launchReadinessChecklist, shippingCapacityPlan, operationsCalendarPlan } from "../src/practical6.js";
import { fulfillmentSlaPlan } from "../src/practical8.js";
import { diffValues } from "../src/quality.js";

const INV = "\u200b";
const today = new Date().toISOString();

describe("判定76 集計 候補1562 不可視書式文字の追加", () => {
  it("不可視演算子・注釈アンカー・フィラーのみの名前を実名にしない", () => {
    expect(hasVisibleText("\u2062")).toBe(false); // INVISIBLE TIMES
    expect(hasVisibleText("\u2061")).toBe(false); // FUNCTION APPLICATION
    expect(hasVisibleText("\ufff9")).toBe(false); // interlinear annotation anchor
    expect(hasVisibleText("\u3164")).toBe(false); // Hangul filler
    expect(charCount("\u2062")).toBe(0);
    expect(charCount("あ\u2062い")).toBe(2);
    expect(customerHashKey({ customer_id_hash: "ab\u2062cd" })).toBeNull();
  });
});

describe("判定76 集計 候補1563 数値コード・巨大指数ID", () => {
  it("1e21 の数値コードを指数表記にせず、巨大指数IDの大小を決める", () => {
    expect(codeTextOf(1e21)).toBe("1000000000000000000000");
    expect(codeTextOf("1000000000000000000000")).toBe(codeTextOf(1e21));
    const big = "1.5e" + "9".repeat(400);
    const smaller = "1.5e" + "8".repeat(400);
    expect(compareIdKeys(big, smaller)).toBeGreaterThan(0);
    expect(compareIdKeys(smaller, big)).toBeLessThan(0);
    expect(compareIdKeys("-" + big, "-" + smaller)).toBeLessThan(0);
  });
});

describe("判定76 集計 候補1564 dedupeItemsById別名・無効配列", () => {
  it("item_id別名の重複行を二重計上せず、[null]画像で実画像を隠さない", () => {
    expect(dedupeItemsById([
      { item_id: 12, name: "A" }, { item_id: "0012", name: "A" },
    ])).toHaveLength(1);
    const merged = dedupeItemsById([
      { id: 1, images: [null], categories: [""] },
      { id: 1, images: ["https://example.com/a.jpg"], categories: [{ id: 2 }] },
    ]);
    expect(merged[0].images).toEqual(["https://example.com/a.jpg"]);
    expect(merged[0].categories).toEqual([{ id: 2 }]);
  });
});

describe("判定76 集計 候補1565 日付正規形と期間比較", () => {
  it("不可視混入の逆転期間を検知し、正規形を返す", () => {
    expect(() => assertDateRange("2026-12-01", `2026-${INV}11-30`)).toThrow(/開始日/);
    expect(normalizeDateString(` 2026-${INV}12-01 `)).toBe("2026-12-01");
    expect(isValidDateString(20261201 as any)).toBe(false);
    expect(() => jstToday(new Date(8640000000000000))).toThrow(/基準日時/);
  });
  it("注文検索APIへは正規形の日付を送る", async () => {
    let sent: any = null;
    const client = { post: async (_p: string, body: any) => { sent = body; return { orders: [], pagination: { has_next: false } }; } };
    await fetchOrdersWith(client as any, `2026-${INV}12-01`, "2026-12-31", 1);
    expect(sent.ordered_from_date).toBe("2026-12-01");
  });
});

describe("判定76 集計 候補1566 季節性期間の不可視混入", () => {
  it("不可視混入の期間でも NaN 期間にならず正規形で補完する", () => {
    expect(resolveSeasonalPeriod({ to: `2026-${INV}12-15` }))
      .toEqual({ from: "2026-09-15", to: "2026-12-15" });
    expect(resolveSeasonalPeriod({ from: `2026-${INV}01-01`, to: "2026-12-31" }))
      .toEqual({ from: "2026-01-01", to: "2026-12-31" });
    const r: any = analyzeSeasonality(
      [{ status: "ordered", ordered_at: today, total: 100 }] as any,
      { from: `2026-${INV}01-01`, to: "2999-12-31" });
    expect(r.period.from).toBe("2026-01-01");
  });
});

describe("判定76 集計 候補1567 売れ筋タイトル補完・流入元タグ文字", () => {
  it("先行明細が無名でも後続明細の実名を出し、タグ文字入りドメインを寄せる", () => {
    const bs = analyzeBestSellers([
      { status: "ordered", items: [{ item_id: 1, quantity: 1, price: 100 }] },
      { status: "ordered", items: [{ item_id: 1, title: "実名商品", quantity: 1, price: 100 }] },
    ] as any, []);
    expect(bs.ranking[0].title).toBe("実名商品");
    expect((bs.ranking[0] as any).title_placeholder).toBeUndefined();
    const c = analyzeCampaign([
      { status: "ordered", total: 100, referrer: "exa\u{E0041}mple.com" },
      { status: "ordered", total: 100, referrer: "example.com" },
    ] as any);
    expect(c.by_referrer_domain["example.com"]?.orders).toBe(2);
  });
});

describe("判定76 集計 候補1568 キャンセル別名・delivery.fulfilled", () => {
  it("cancellation_status と delivery.fulfilled を状態判定に使う", () => {
    expect(isCancelled({ status: "ordered", cancellation_status: "cancelled" })).toBe(true);
    expect(isCancelled({ status: "ordered", cancel_status: "canceled" })).toBe(true);
    expect(isCancelled({ status: "ordered", cancellation_status: "none" })).toBe(false);
    expect(orderStatusKey({ status: "ordered", delivery: { fulfilled: true } })).toBe("dispatched");
  });
  it("無効要素だけの詳細配列で一覧の実要素を消さない", () => {
    const m = mergeOrderDetail(
      { unique_key: "k", categories: [{ id: 1 }], images: ["https://example.com/a.jpg"] },
      { categories: [null], images: [""] });
    expect(m.categories).toEqual([{ id: 1 }]);
    expect(m.images).toEqual(["https://example.com/a.jpg"]);
  });
});

describe("判定76 集計 候補1569 orderStateKey状態フラグ・数量分離", () => {
  it("status据え置きの取消・発送フラグと数量だけの変化を検知する", () => {
    expect(orderStateKey({ status: "ordered" } as any))
      .not.toBe(orderStateKey({ status: "ordered", cancelled: true } as any));
    expect(orderStateKey({ status: "ordered" } as any))
      .not.toBe(orderStateKey({ status: "ordered", shipped: true } as any));
    expect(orderStateKey({ status: "ordered", cancelled: false, canceled: true } as any))
      .toBe(orderStateKey({ status: "ordered", cancelled: true } as any));
    expect(orderStateKey({ status: "ordered", lines: [{ amount: 1000, quantity: 1 }] } as any))
      .not.toBe(orderStateKey({ status: "ordered", lines: [{ amount: 1000, quantity: 2 }] } as any));
  });
  it("不正な ordered_at で有効な created_at の変化を隠さない", () => {
    expect(orderStateKey({ status: "ordered", ordered_at: "garbage", created_at: "2026-01-01" } as any))
      .not.toBe(orderStateKey({ status: "ordered", ordered_at: "garbage", created_at: "2026-02-01" } as any));
  });
});

describe("判定76 集計 候補1570 種類署名 sku/title", () => {
  it("sku・titleだけ違う種類行を同一重複として消さない", () => {
    const vars = [
      { id: 1, name: "赤", stock: 5, price: 100, sku: "A" },
      { id: 1, name: "赤", stock: 5, price: 100, sku: "B" },
    ];
    expect(dedupedVariations(vars)).toHaveLength(2);
    expect(effectiveStock({ stock: 0, variations: vars })).toBe(10);
    expect(dedupedVariations([
      { id: 1, title: "赤", stock: 5, price: 100 },
      { id: 1, title: "青", stock: 5, price: 100 },
    ])).toHaveLength(2);
  });
});

describe("判定76 集計 候補1571 diffCatalog数値identifier・currentStock", () => {
  it("数値identifierと文字列identifierを同一視し変更にしない", () => {
    const d = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, visible: true, identifier: 123 }],
      [{ id: 1, name: "A", price: 100, stock: 1, visible: true, identifier: "123" }]);
    expect(d.changed).toHaveLength(0);
  });
  it("小数・巨大な種類IDでも在庫を引き、重複行の欠落で不明にしない", () => {
    expect(currentStock({ variations: [{ id: 1.5, stock: 7 }] }, 1.5)).toBe(7);
    expect(currentStock({ variations: [{ id: 1e21, stock: 7 }] }, 1e21)).toBe(7);
    expect(currentStock({ variations: [{ id: 2, stock: null }, { id: 2, stock: 9 }] }, 2)).toBe(9);
  });
});

describe("判定76 集計 候補1572 reorder内部フィールド漏出・残日数飽和", () => {
  it("_daysLeftを出さず、残日数をInfinityにしない", () => {
    const r = reorderSuggestions(
      [{ id: 1, name: "A", price: 100, stock: Number.MAX_VALUE, visible: true }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 1 }] }], 30, 1e308);
    expect(r.items).toHaveLength(1);
    expect((r.items[0] as any)._daysLeft).toBeUndefined();
    expect(Number.isFinite(r.items[0].estimated_days_left)).toBe(true);
  });
});

describe("判定76 集計 候補1573 梱包明細の無効明細", () => {
  it("null明細を数量不明として数える", () => {
    const r = packingSlipsMasked([
      { unique_key: "a", status: "ordered", ordered_at: today, items: [null, { name: "A", quantity: 1 }] },
    ]);
    expect(r.quantity_unknown_lines).toBe(1);
    expect(r.slips[0].quantity_unknown_lines).toBe(1);
    expect(r.slips[0].total_quantity).toBe(1);
  });
});

describe("判定76 集計 候補1574 発売準備コード別名・発送能力飽和・開始日正規化", () => {
  it("code別名・数値コードを商品コードありとする", () => {
    const base = { id: 1, name: "商品名です", price: 100, stock: 1, visible: false,
      detail: "x".repeat(60), images: ["https://example.com/a.jpg"] };
    expect(launchReadinessChecklist([{ ...base, code: "ABC" }]).items[0].missing).not.toContain("商品コード");
    expect(launchReadinessChecklist([{ ...base, identifier: 123 }]).items[0].missing).not.toContain("商品コード");
  });
  it("巨大item_countの合計をInfinityにしない", () => {
    const r = shippingCapacityPlan([
      { status: "ordered", item_count: 1e308 }, { status: "ordered", item_count: 1e308 },
    ], 1, "2026-12-14");
    expect(Number.isFinite(r.pending_units)).toBe(true);
  });
  it("不可視混入の開始日を正規形で扱う", () => {
    expect(shippingCapacityPlan([], 1, `2026-${INV}12-14`).finish_date).toBe("2026-12-14");
    expect(operationsCalendarPlan([], `2026-${INV}12-14`, 90).baseline_period.to).toBe("2026-12-14");
  });
});

describe("判定76 集計 候補1575 SLA不可視発送日時", () => {
  it("不可視のみの dispatched_at は欠落として数える", () => {
    const r = fulfillmentSlaPlan([
      { status: "ordered", ordered_at: "2026-12-01", dispatched_at: INV },
    ]);
    expect(r.missing_shipped_at_orders).toBe(1);
    expect(r.invalid_date_orders).toBe(0);
  });
});

describe("判定76 集計 候補1576 diffValues型タグ衝突", () => {
  it("Infinity・symbol・RegExpを null/欠落/{} と同一視しない", () => {
    expect(diffValues({ a: Infinity }, { a: null })).not.toEqual({ unchanged: true });
    expect(diffValues({ a: -Infinity }, { a: Infinity })).not.toEqual({ unchanged: true });
    expect(diffValues({ a: Symbol("x") }, {})).not.toEqual({ unchanged: true });
    expect(diffValues({ a: /x/ }, { a: {} })).not.toEqual({ unchanged: true });
    expect(diffValues({ a: Infinity }, { a: Infinity })).toEqual({ unchanged: true });
  });
});
