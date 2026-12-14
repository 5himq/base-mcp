import { describe, it, expect } from "vitest";
import { normalizeOrder, mergeOrderDetail } from "../src/normalize.js";
import { fetchItemsWith, fetchOrdersWith } from "../src/fetchers.js";
import { analyzeBestSellers, analyzeCustomers } from "../src/analysis.js";
import { catalogToCsv, diffCatalog, pickingList } from "../src/practical.js";
import { emptyCategories } from "../src/practical4.js";
import { packingSlipsMasked, stockAllocationPlan, itemCopyFixPreview } from "../src/practical5.js";
import { bundleCandidatePlan } from "../src/practical6.js";
import { inventoryTurnoverPlan } from "../src/practical7.js";
import { duplicateItems, fulfillmentAging } from "../src/insights2.js";
import { stockAnomalies } from "../src/stock.js";
import { draftSnsPost, suggestItemCopy } from "../src/suggest.js";

const hash = (m: string) => `h:${m}`;

describe("判定66 集計 取得・在庫異常・顧客識別", () => {
  it("商品・注文一覧の非オブジェクト要素を明示エラーにする（集計全体の例外消失防止）", async () => {
    await expect(fetchItemsWith({ get: async () => [null, { id: 1 }] } as any, 10)).rejects.toThrow(/オブジェクトでない要素/);
    await expect(fetchItemsWith({ get: async () => ["x"] } as any, 10)).rejects.toThrow(/オブジェクトでない要素/);
    await expect(fetchOrdersWith({ post: async () => ({ orders: [null], pagination: { has_next: false } }) } as any))
      .rejects.toThrow(/オブジェクトでない要素/);
  });
  it("種類一部欠落で親フォールバックしても小数・負の種類在庫を異常として出す", () => {
    expect(stockAnomalies({ stock: 10, variations: [{ stock: 1.5 }, { stock: null }] }).decimal).toBe(true);
    const neg = stockAnomalies({ stock: 10, variations: [{ stock: -1 }, { stock: null }] });
    expect(neg.negative).toBe(true);
    expect(neg.negative_units).toBe(-1);
  });
  it("種類合計を使う場合でも小数・負の親在庫を隠さず、負単位を二重計上しない", () => {
    expect(stockAnomalies({ stock: 10.5, variations: [{ stock: 5 }, { stock: 5 }] }).decimal).toBe(true);
    expect(stockAnomalies({ stock: -5, variations: [{ stock: -5 }] }).negative_units).toBe(-5);
  });
  it("@の無いプレースホルダや内部空白メールを顧客識別子にしない", () => {
    const r: any = analyzeCustomers([
      { status: "ordered", ordered_at: "2026-12-01", total: 100, customer: { mail_address: "unknown" } },
      { status: "ordered", ordered_at: "2026-12-02", total: 100, customer: { mail_address: "a b@example.com" } },
      { status: "ordered", ordered_at: "2026-12-03", total: 100, customer: { mail_address: "ab@example.com" } },
      { status: "ordered", ordered_at: "2026-12-04", total: 100, customer: { mail_address: " AB @Example.com " } },
    ] as any, hash);
    expect(r.unique_customers).toBe(1);
    expect(r.identified_orders).toBe(2);
    expect(r.unidentified_orders).toBe(2);
    expect(r.repeat_customers).toBe(1);
  });
});

describe("判定66 集計 正規化・詳細マージ", () => {
  it("詳細の空・部分オブジェクトで一覧の顧客・金額・決済情報を消さない", () => {
    const merged: any = mergeOrderDetail(
      { unique_key: "k", status: "ordered", customer: { mail_address: "a@example.com" },
        amounts: { total: 100, subtotal: 90, shipping_fee: 10 }, payment: { method: "card" } },
      { unique_key: "k", customer: {}, amounts: { total: "bad" }, payment: {} });
    expect(merged.customer.mail_address).toBe("a@example.com");
    expect(merged.amounts).toEqual({ total: 100, subtotal: 90, shipping_fee: 10 });
    expect(merged.payment.method).toBe("card");
  });
  it("詳細の不正な日時・金額・状態・キーで一覧の有効値を消さない", () => {
    const merged: any = mergeOrderDetail(
      { unique_key: "k", status: "ordered", ordered_at: "2026-12-01", total: 100 },
      { unique_key: 123, status: 123, ordered_at: "garbage", total: "bad" });
    expect(merged.unique_key).toBe("k");
    expect(merged.status).toBe("ordered");
    expect(merged.ordered_at).toBe("2026-12-01");
    expect(merged.total).toBe(100);
  });
  it("wrapper外側の無効明細で内側の有効明細を消さない", () => {
    const o: any = normalizeOrder({ status: "ordered", items: [null],
      order: { status: "ordered", items: [{ item_id: 1, name: "A", quantity: 2, price: 100 }] } });
    expect(o.items).toHaveLength(1);
    expect(o.items[0].name).toBe("A");
    expect(o.item_count).toBe(2);
  });
});

describe("判定66 集計 ピッキング・梱包・割当のキーと表示", () => {
  it("前後空白付き unique_key でも詳細を引く（picking / packing / allocation）", () => {
    const order: any = { unique_key: " k ", status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: 1, name: "A", quantity: 1 }] };
    const detail = { k: { items: [{ item_id: 2, name: "B", quantity: 3 }] } };
    const p: any = pickingList([order], detail);
    expect(p.orders[0].unique_key).toBe("k");
    expect(p.item_totals[0]).toMatchObject({ item_id: 2, quantity: 3 });
    const pack: any = packingSlipsMasked([order], detail);
    expect(pack.slips[0].lines[0]).toMatchObject({ name: "B", quantity: 3 });
    const alloc: any = stockAllocationPlan([{ id: 2, name: "B", stock: 10 }], [order], detail);
    expect(alloc.allocations[0]).toMatchObject({ item_id: 2, needed: 3, allocated: 3 });
  });
  it("picking の表示を正規化し、明細名・種類名の空白ゆれで合計を分裂させない", () => {
    const r: any = pickingList([
      { unique_key: "  ", status: "ordered", ordered_at: "garbage", created_at: "2026-12-01",
        items: [{ item_id: 1, name: " A ", quantity: 1, variation_name: " 赤 " }] },
      { unique_key: "k2", detail: { status: "ordered" }, ordered_at: "2026-12-02",
        items: [{ item_id: 1, name: "A", quantity: 2, variation_name: "赤" }] },
    ]);
    expect(r.orders[0].unique_key).toBeNull();
    expect(r.orders[0].ordered_at).toBe("2026-12-01");
    expect(r.orders[1].status).toBe("ordered");
    expect(r.item_totals).toHaveLength(1);
    expect(r.item_totals[0].quantity).toBe(3);
  });
  it("梱包明細は種類オブジェクトの空白名を種類として表示しない", () => {
    const r: any = packingSlipsMasked([{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: 1, name: "A", quantity: 1, variation: { name: " " } }] }]);
    expect(r.slips[0].lines[0].variation).toBe("");
    expect(r.slips[0].text).not.toContain("（ ）");
  });
});

describe("判定66 集計 カテゴリ・重複・差分・表示名", () => {
  it("emptyCategories は重複カテゴリ行の後行の正式名を出す", () => {
    const r: any = emptyCategories([{ id: 1, name: "" }, { id: 1, name: "書籍" }], []);
    expect(r.categories[0].name).toBe("書籍");
  });
  it("duplicateItems は同一IDの重複行を別商品の重複に数えない", () => {
    const r: any = duplicateItems([
      { id: 1, name: "A", price: 100, stock: 1 },
      { id: 1, name: "A", price: 100, stock: 1 },
    ] as any);
    expect(r.duplicate_groups).toBe(0);
    const r2: any = duplicateItems([
      { id: 1, name: "A", price: 100, stock: 1 },
      { id: 1, name: "A", price: 100, stock: 1 },
      { id: 2, name: "A", price: 100, stock: 1 },
    ] as any);
    expect(r2.duplicate_groups).toBe(1);
    expect(r2.groups[0].items).toHaveLength(2);
  });
  it("diffCatalog は identifier 一致でも商品ID変化を検出する", () => {
    const r: any = diffCatalog(
      [{ id: 2, identifier: "X", name: "A", price: 100, stock: 1, visible: true }],
      [{ id: 1, identifier: "X", name: "A", price: 100, stock: 1, visible: true }]);
    expect(r.changed[0].fields).toContainEqual({ field: "id", before: 1, after: 2 });
  });
  it("diffCatalog は同一画像IDでもURL差し替えを検出する", () => {
    const r: any = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, images: [{ id: 9, url: "https://x/new.png" }] }],
      [{ id: 1, name: "A", price: 100, stock: 1, images: [{ id: 9, url: "https://x/old.png" }] }]);
    expect(r.changed[0].fields.some((f: any) => f.field === "images")).toBe(true);
  });
  it("空白のみの商品名を表示名にせず次候補へ倒す（売れ筋・カタログCSV）", () => {
    const bs: any = analyzeBestSellers(
      [{ status: "ordered", items: [{ item_id: 1, title: " ", name: "A", quantity: 1, price: 100 }] }] as any, []);
    expect(bs.ranking[0].title).toBe("A");
    expect(catalogToCsv([{ id: 1, name: " ", title: "A", price: 100, stock: 1, visible: true }])).toContain('"A"');
  });
});

describe("判定66 集計 共起・回転・ID型・死に筋・滞留", () => {
  it("同名別ID商品と同注文の名前だけ明細を両商品との同時購入にしない", () => {
    const order: any = { status: "ordered", items: [
      { item_id: 1, name: "A", quantity: 1 },
      { item_id: 2, name: "A", quantity: 1 },
      { name: "A", quantity: 1 },
    ] };
    const r: any = bundleCandidatePlan([order, order], 2);
    expect(r.count).toBe(1);
    expect(r.pairs[0].items.map((x: any) => x.item_id)).toEqual([1, 2]);
    expect(r.name_ambiguous_lines).toBe(2);
  });
  it("在庫回転は異常在庫で除外した余剰額を合計の下限として開示する", () => {
    const r: any = inventoryTurnoverPlan(
      [{ id: 1, name: "A", price: 1000, stock: 100, variations: [{ stock: 50.5 }, { stock: 49.5 }] }], [], 90, 60);
    expect(r.count).toBe(0);
    expect(r.stock_anomaly_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("死に筋の価格欠落・負価格を在庫金額0の確定値と区別する", () => {
    const r: any = analyzeBestSellers([], [
      { id: 1, name: "A", price: null, stock: 10, visible: true },
      { id: 2, name: "B", price: -100, stock: 10, visible: true },
      { id: 3, name: "C", price: 0, stock: 10, visible: true },
    ] as any);
    expect(r.dead_stock_price_missing_items).toBe(2);
    expect(r.dead_stock_value_is_lower_bound).toBe(true);
    expect(r.dead_stock_candidates.find((x: any) => x.item_id === 1).price_missing).toBe(true);
    expect(r.dead_stock_candidates.find((x: any) => x.item_id === 3).price_missing).toBe(false);
  });
  it("未発送滞留は日時不正注文を正規化キーの一覧でも開示する", () => {
    const r: any = fulfillmentAging([
      { unique_key: "  ", status: "ordered", ordered_at: "garbage" },
      { unique_key: " k ", status: "ordered", ordered_at: "2020-01-01" },
    ] as any, new Date("2026-12-14T00:00:00+09:00"));
    expect(r.undispatched).toBe(2);
    expect(r.oldest[0].unique_key).toBe("k");
    expect(r.invalid_date_orders).toEqual([{ unique_key: null, status: "ordered" }]);
  });
});

describe("判定66 集計 誇大表現の表記ゆれ", () => {
  it("SNS文案は全角・小文字・ゼロ幅挟みの誇大表現も採用しない", () => {
    const r = draftSnsPost({ name: "商品", price: 1000, url: "https://example.com",
      features: ["Ｎｏ．１の品質", "no.1 quality", "絶\u200b対に売れる"] });
    expect(r.cautions.some((c) => c.includes("No.1"))).toBe(true);
    expect(r.cautions.some((c) => c.includes("絶対"))).toBe(true);
    expect(r.body_drafts[0].text).not.toContain("Ｎｏ．１");
    expect(r.body_drafts[0].text).not.toContain("no.1");
  });
  it("整形案は全角・小文字の誇大表現を除去し、空名化を警告する", () => {
    const r: any = itemCopyFixPreview([
      { id: 1, name: "Ｎｏ．１商品", detail: "説明" },
      { id: 2, name: "絶対", detail: "説明" },
    ]);
    expect(r.items[0].after_name).toBe("商品");
    expect(r.items[1].after_name).toBe("");
    expect(r.items[1].after_name_empty).toBe(true);
    expect(r.empty_after_name_items).toBe(1);
  });
  it("商品説明補助も商品名・特徴の誇大表現を issues で知らせる", () => {
    const r = suggestItemCopy({ name: "絶対売れる商品", features: ["日本一の品質"], price: 1000 });
    expect(r.issues.some((i) => i.includes("商品名") && i.includes("絶対"))).toBe(true);
    expect(r.issues.some((i) => i.includes("特徴") && i.includes("日本一"))).toBe(true);
  });
});
