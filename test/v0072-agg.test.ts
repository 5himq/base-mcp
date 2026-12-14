/** 限界ループ判定75 集計方向の回帰テスト（候補1528〜1540）。 */
import { describe, it, expect } from "vitest";
import { inventoryByVisibility } from "../src/insights5.js";
import { orderItemCountDistribution } from "../src/insights3.js";
import { tieCmp, customerHashKey, validNum, charCount, truncateGraphemes } from "../src/values.js";
import { imageCount } from "../src/images.js";
import { parseTimestampMs, dateStringMs, isValidDateString, addDaysToDateString, jstDateOf } from "../src/dates.js";
import { orderStateKey } from "../src/order-state.js";
import { dedupedVariations, effectiveStock } from "../src/stock.js";
import { summarizeSales, analyzeCampaign } from "../src/analysis.js";
import { itemHealthCheck, duplicateVariationNames } from "../src/practical2.js";
import { duplicateIdentifiers } from "../src/practical3.js";
import { orderStatusKey, undispatchedOrderState, normalizeOrder, mergeOrderDetail } from "../src/normalize.js";
import { workQueuePlan } from "../src/practical7.js";

const INV = "\u200b\ufeff";
const B = 1e308;
const today = new Date().toISOString();

describe("判定75 集計 候補1528 inventoryByVisibility飽和比率", () => {
  it("公開・非公開とも飽和域でも非公開比率は0.5", () => {
    const r = inventoryByVisibility([
      { id: 1, visible: true, price: B, stock: 10 },
      { id: 2, visible: false, price: B, stock: 10 },
    ] as any);
    expect(r.hidden_value_share).toBe(0.5);
    expect(Number.isFinite(r.hidden.value_yen)).toBe(true);
  });
});

describe("判定75 集計 候補1529 tieCmp無効item_idフォールバック", () => {
  it("不可視のみ item_id の後ろの id で並べ、item_name でも決定的に並べる", () => {
    expect(tieCmp({ item_id: INV, id: 2, name: "B" }, { item_id: 1, name: "A" })).toBeGreaterThan(0);
    expect(tieCmp({ item_name: "あ" }, { item_name: "い" })).toBeLessThan(0);
    expect(tieCmp({ title: "あ" }, { title: "い" })).toBeLessThan(0);
  });
});

describe("判定75 集計 候補1530 画像ネスト文字列", () => {
  it("{image:URL} / {img:URL} / {url:{url:URL}} を数える", () => {
    expect(imageCount({ images: [{ image: "https://example.com/a.jpg" }] })).toBe(1);
    expect(imageCount({ images: [{ img: "https://example.com/a.jpg" }] })).toBe(1);
    expect(imageCount({ images: [{ url: { url: "https://example.com/a.jpg" } }] })).toBe(1);
    expect(imageCount({ image: { image: "https://example.com/a.jpg" } })).toBe(1);
  });
});

describe("判定75 集計 候補1531 日時不可視混入・範囲端", () => {
  it("不可視文字混入の日時・日付を読み、Date範囲端で壊れた文字列を返さない", () => {
    expect(parseTimestampMs("2026-\u200b12-01T10:00:00+09:00")).not.toBeNull();
    expect(dateStringMs("2026-\u200b12-01")).not.toBeNull();
    expect(isValidDateString("2026-\u200b12-01")).toBe(true);
    expect(addDaysToDateString("2026-\u200b12-01", 1)).toBe("2026-12-02");
    expect(jstDateOf(new Date(8640000000000000))).toBeNull();
  });
});

describe("判定75 集計 候補1532 orderStateKey正規形", () => {
  it("同一ID明細の並び替えで変化扱いせず、空値で実値を隠さず、BigIntでも落ちない", () => {
    const o1 = { unique_key: "k", status: "ordered", items: [
      { id: null, item_id: 1, quantity: 1 }, { id: null, item_id: 2, quantity: 1 }] };
    const o2 = { unique_key: "k", status: "ordered", items: [
      { id: null, item_id: 2, quantity: 1 }, { id: null, item_id: 1, quantity: 1 }] };
    expect(orderStateKey(o1 as any)).toBe(orderStateKey(o2 as any));
    expect(orderStateKey({ status: "ordered", ordered_at: "", created_at: "2026-01-01" } as any))
      .not.toBe(orderStateKey({ status: "ordered", ordered_at: "", created_at: "2026-02-01" } as any));
    expect(orderStateKey({ status: "ordered", total: 10n } as any)).toMatch(/^sha256:/);
    expect(orderStateKey({ status: "ordered", total: Number.NaN } as any))
      .not.toBe(orderStateKey({ status: "ordered", total: null } as any));
  });
});

describe("判定75 集計 候補1533 種類数値コード重複排除", () => {
  it("数値コードだけ違う種類行を同一重複として消さない", () => {
    const vars = [
      { id: 1, name: "赤", stock: 5, price: 100, identifier: 111 },
      { id: 1, name: "赤", stock: 5, price: 100, identifier: 222 },
    ];
    expect(dedupedVariations(vars)).toHaveLength(2);
    expect(effectiveStock({ stock: 0, variations: vars })).toBe(10);
    const vars2 = [
      { id: 1, name: "赤", stock: 5, price: 100, identifier: INV, code: "A1" },
      { id: 1, name: "赤", stock: 5, price: 100, identifier: INV, code: "A2" },
    ];
    expect(dedupedVariations(vars2)).toHaveLength(2);
  });
});

describe("判定75 集計 候補1534 values文字・数値・ハッシュ", () => {
  it("全角ハッシュ・末尾ドット数値・単独不可視文字・切り詰め上限を正しく扱う", () => {
    expect(customerHashKey({ customer_id_hash: "ＡＢＣ１２３" })).toBe("abc123");
    expect(validNum("1000.")).toBe(1000);
    expect(validNum("１２．")).toBe(12);
    expect(charCount("\u200c")).toBe(0);
    expect(charCount("\ufe0f")).toBe(0);
    expect(charCount("✈️")).toBe(1);
    expect(truncateGraphemes("abcd", Number.NaN)).toBe("");
    expect(truncateGraphemes("abcd", 1.5)).toBe("a");
  });
});

describe("判定75 集計 候補1535 数量不明明細数の不正値開示", () => {
  it("小数・非数値の item_count_unknown_lines でも下限として開示する", () => {
    const s = summarizeSales([{ unique_key: "a", status: "ordered", ordered_at: today,
      total: 100, item_count: 2, item_count_unknown_lines: 1.5 }] as any);
    expect(s.total_items).toBe(2);
    expect(s.total_items_is_lower_bound).toBe(true);
    expect(s.item_count_unknown_line_orders).toBe(1);
    const d = orderItemCountDistribution([{ status: "ordered", item_count: 2,
      item_count_unknown_lines: "abc" }] as any);
    expect(d.total_items_is_lower_bound).toBe(true);
    expect(d.mean_items_is_lower_bound).toBe(true);
    expect(d.item_count_unknown_line_orders).toBe(1);
    expect(d.note).toContain("下限");
  });
});

describe("判定75 集計 候補1536 商品コード・種類同一視", () => {
  it("code別名を健康診断・重複判定で読み、同一種類ID行を名前重複にしない", () => {
    const health = itemHealthCheck([{ id: 1, name: "商品名です", price: 100, stock: 1,
      visible: true, code: "ABC", detail: "x".repeat(40),
      images: ["https://example.com/a.jpg"] }]);
    expect(health.items_needing_attention).toHaveLength(0);
    const dup = duplicateIdentifiers([
      { id: 1, name: "A", identifier: 123, code: "REAL" },
      { id: 2, name: "B", identifier: "REAL" },
    ] as any);
    expect(dup.duplicate_count).toBe(1);
    expect(dup.invalid_identifier_count).toBe(0);
    expect(duplicateVariationNames([{ id: 1, name: "A", variations: [
      { id: 10, name: "赤", stock: 1 }, { id: 10, name: "赤", stock: 2 }] }]).count).toBe(0);
    expect(duplicateVariationNames([{ id: 1, name: "A", variations: [
      { id: 10, name: "赤", stock: 1 }, { id: 11, name: "赤", stock: 2 }] }]).count).toBe(1);
  });
});

describe("判定75 集計 候補1537 shipped系発送証拠", () => {
  it("shipped状態・dispatch_status・delivery_status・shipped:trueを発送済みにする", () => {
    expect(orderStatusKey({ status: "shipped" })).toBe("dispatched");
    expect(undispatchedOrderState({ status: "ordered", dispatch_status: "dispatched" })).toBe("dispatched");
    expect(orderStatusKey({ status: "ordered", delivery_status: "shipped" })).toBe("dispatched");
    expect(orderStatusKey({ status: "ordered", shipped: true })).toBe("dispatched");
    const n = normalizeOrder({ unique_key: "a", status: "ordered", ordered_at: today, shipped: true } as any);
    expect(n.status).toBe("dispatched");
    expect(n.dispatched).toBe(true);
  });
});

describe("判定75 集計 候補1538 流入元フォールバック", () => {
  it("空白・不可視のみ site_domain の後ろの domain/url を読む", () => {
    const r = analyzeCampaign([
      { status: "ordered", ordered_at: today, total: 100, referrer: { site_domain: INV, domain: "example.com" } },
      { status: "ordered", ordered_at: today, total: 100, referrer: { site_domain: "", url: "https://example.org/x" } },
    ] as any);
    expect(r.by_referrer_domain["example.com"]?.orders).toBe(1);
    expect(r.by_referrer_domain["example.org"]?.orders).toBe(1);
  });
});

describe("判定75 集計 候補1539 normalizeマージガード", () => {
  it("wrapper外側・詳細側の不正値/false/空配列で実値を消さない", () => {
    const n = normalizeOrder({ order: { unique_key: "k", status: "ordered",
      ordered_at: today, total: 5000 }, total: "garbage" } as any);
    expect(n.total).toBe(5000);
    const m = mergeOrderDetail(
      { unique_key: "k", status: "ordered", cancelled: true, dispatched: true, categories: [{ id: 1 }] },
      { cancelled: false, dispatched: false, categories: [] });
    expect(m.cancelled).toBe(true);
    expect(m.dispatched).toBe(true);
    expect(m.categories).toHaveLength(1);
  });
});

describe("判定75 集計 候補1540 workQueue商品ID正規化・重複行", () => {
  it("同一商品の重複行で件数を水増しせず、IDを正規化して出す", () => {
    const r = workQueuePlan([
      { id: "0012", name: "商品A", price: 100, stock: 0, visible: true, images: ["https://example.com/a.jpg"] },
      { id: 12, name: "商品A", price: 100, stock: 0, visible: true, images: ["https://example.com/a.jpg"] },
      { id: INV, name: "商品B", price: 100, stock: 0, visible: true, images: ["https://example.com/a.jpg"] },
    ] as any, []);
    const soldOut = r.queue.find((q: any) => q.task.includes("在庫0"));
    expect(soldOut.count).toBe(2);
    expect(soldOut.item_ids).toEqual([12, null]);
  });
});
