import { describe, it, expect } from "vitest";
import { normalizeOrder, mergeOrderDetail } from "../src/normalize.js";
import { fetchItemsWith, fetchOrdersWith } from "../src/fetchers.js";
import { summarizeSales, findUndispatched, findDormantCustomers, analyzeCustomers, analyzeSeasonality, analyzeBestSellers, analyzeCategories } from "../src/analysis.js";
import { catalogToCsv, pickingList } from "../src/practical.js";
import { reorderSuggestions, slowMovingItems, exportOrdersMasked, itemHealthCheck, duplicateVariationNames } from "../src/practical2.js";
import { emptyCategories, dispatchChecklist } from "../src/practical4.js";
import { packingSlipsMasked, priceChangeSimulator, stockAllocationPlan, itemCopyFixPreview } from "../src/practical5.js";
import { operationsCalendarPlan, bundleCandidatePlan, markdownClearancePlan } from "../src/practical6.js";
import { campaignRoiPlan, assortmentGapPlan, workQueuePlan } from "../src/practical7.js";
import { priceLadderPlan } from "../src/practical8.js";
import { variationImbalance } from "../src/insights3.js";
import { draftSnsPost } from "../src/suggest.js";

const hash = (m: string) => `h:${m}`;

describe("判定65 集計 明細形状の無効要素で正常明細を隠さない", () => {
  const junkFirst: any = { status: "ordered", ordered_at: "2026-12-01", unique_key: "k1",
    items: [null], lines: [{ item_id: 1, title: "A", amount: 2, price: 100 }] };
  it("bestSellers / reorder / slowMoving / priceChange が lines を読む", () => {
    const bs: any = analyzeBestSellers([junkFirst], [{ id: 1, name: "A", stock: 5, visible: true } as any]);
    expect(bs.ranking[0].quantity).toBe(2);
    const ro: any = reorderSuggestions([{ id: 1, name: "A", stock: 0 }], [junkFirst], 30, 7);
    expect(ro.items[0].sold_in_period).toBe(2);
    const slow: any = slowMovingItems([{ id: 1, name: "A", price: 100, stock: 5 }], [junkFirst]);
    expect(slow.count).toBe(0);
    const sim: any = priceChangeSimulator([{ id: 1, name: "A", price: 100 }], [junkFirst], 10, -1);
    expect(sim.items[0].sold_quantity).toBe(2);
  });
  it("bundle / markdown が lines を読み、null 明細で例外にならない", () => {
    const order: any = { status: "ordered", ordered_at: "2026-12-01", items: [null],
      lines: [{ item_id: 1, title: "A", amount: 1 }, { item_id: 2, title: "B", amount: 1 }] };
    const b: any = bundleCandidatePlan([order, order], 2);
    expect(b.count).toBe(1);
    const md: any = markdownClearancePlan([{ id: 1, name: "A", price: 1000, stock: 100 }], [junkFirst], 90);
    expect(md.items[0]?.sold_quantity ?? 0).toBe(2);
    expect(() => slowMovingItems([{ id: 1, name: "A", price: 100, stock: 5 }],
      [{ status: "ordered", items: [null] }])).not.toThrow();
    expect(() => bundleCandidatePlan([{ status: "ordered", items: [null] }], 1)).not.toThrow();
  });
  it("picking は詳細 [null] で一覧明細を隠さず、null 明細でも例外にならない", () => {
    const list: any = { unique_key: "k", status: "ordered", ordered_at: "2026-12-01",
      items: [{ item_id: 1, name: "A", quantity: 2 }] };
    const r: any = pickingList([list], { k: { items: [null] } });
    expect(r.orders[0].items).toHaveLength(1);
    expect(r.item_totals[0].quantity).toBe(2);
    const r2: any = pickingList([{ unique_key: "k2", status: "ordered", ordered_at: "2026-12-01", items: [null, { item_id: 1, name: "A", quantity: 1 }] }]);
    expect(r2.quantity_unknown_lines).toBe(1);
    expect(r2.item_totals.some((t: any) => t.quantity === 1)).toBe(true);
  });
  it("dispatch / export が lines を読む", () => {
    const d: any = dispatchChecklist([junkFirst]);
    expect(d.orders[0].item_count).toBe(2);
    const e: any = exportOrdersMasked([junkFirst]);
    expect(e.orders[0].item_count).toBe(2);
  });
});

describe("判定65 集計 正規化・詳細マージ・取得", () => {
  it("items/lines の商品名不一致を検知し lines を優先する", () => {
    const o: any = normalizeOrder({ status: "ordered",
      items: [{ item_id: 1, name: "旧名", quantity: 1, price: 100 }],
      lines: [{ item_id: 1, title: "新名", amount: 1, price: 100 }] });
    expect(o.items_lines_mismatch).toBe(true);
    expect(o.items[0].name).toBe("新名");
  });
  it("同一ID・別種類の再生成で名前補完を取り違えない", () => {
    const o: any = normalizeOrder({ status: "ordered",
      items: [
        { item_id: 1, name: "赤用", quantity: 1, price: 100, variation_id: 7, variation_name: "赤" },
        { item_id: 1, name: "青用", quantity: 1, price: 100, variation_id: 8, variation_name: "青" },
      ],
      lines: [
        { item_id: 1, amount: 2, price: 100, variation_id: 8 },
        { item_id: 1, amount: 2, price: 100, variation_id: 7 },
      ] });
    expect(o.items[0].name).toBe("青用");
    expect(o.items[1].name).toBe("赤用");
  });
  it("詳細の欠落フィールドで一覧の status/total/ordered_at を消さない", () => {
    const merged: any = mergeOrderDetail(
      { unique_key: "k", status: "ordered", total: 1000, ordered_at: "2026-12-01", items: [{ item_id: 1, quantity: 1 }] },
      { unique_key: "k", items: [{ item_id: 1, quantity: 2 }] });
    expect(merged.status).toBe("ordered");
    expect(merged.total).toBe(1000);
    expect(merged.ordered_at).toBe("2026-12-01");
    expect(merged.items[0].quantity).toBe(2);
  });
  it("fetchItems/fetchOrders は非配列応答を空扱いせず、has_next の非真偽値で余分に取得しない", async () => {
    await expect(fetchItemsWith({ get: async () => ({ items: [] }) } as any, 10)).rejects.toThrow(/配列/);
    await expect(fetchOrdersWith({ post: async () => ({ orders: {} }) } as any)).rejects.toThrow(/配列/);
    let calls = 0;
    const r = await fetchOrdersWith({ post: async () => { calls++;
      return { orders: [{ unique_key: "a", status: "ordered", ordered_at: "2026-12-01" }], pagination: { has_next: "false" } }; } } as any);
    expect(calls).toBe(1);
    expect(r.orders).toHaveLength(1);
    expect(r.truncated).toBe(false);
  });
});

describe("判定65 集計 注文キー・顧客・負合計", () => {
  it("unique_key 欠落・非文字列の未発送をキー一覧へ入れず件数と欠落を開示する", () => {
    const s: any = summarizeSales([
      { status: "ordered", ordered_at: "2026-12-01", total: 100 },
      { status: "ordered", ordered_at: "2026-12-01", total: 100, unique_key: { x: 1 } },
      { status: "ordered", ordered_at: "2026-12-01", total: 100, unique_key: " ok " },
    ] as any);
    expect(s.undispatched_count).toBe(3);
    expect(s.undispatched_keys).toEqual(["ok"]);
    expect(s.undispatched_missing_key_orders).toBe(2);
    const u: any[] = findUndispatched([{ status: "ordered", ordered_at: "2026-12-01", total: 100 }] as any);
    expect(u[0].unique_key).toBeNull();
  });
  it("休眠判定でも期間外・日時不正のキャンセル注文が同一顧客の橋渡しになる", () => {
    const orders: any[] = [
      { status: "ordered", ordered_at: "2026-01-01", total: 100, customer_id_hash: "pre1" },
      { status: "ordered", ordered_at: "2026-01-02", total: 100, customer: { mail_address: "a@example.com" } },
      { status: "cancelled", ordered_at: "garbage", customer_id_hash: "pre1", customer: { mail_address: "a@example.com" } },
    ];
    const r: any = findDormantCustomers(orders, hash, 30, new Date("2026-06-01T00:00:00+09:00"));
    expect(r.unique_customers).toBe(1);
    expect(r.dormant_count).toBe(1);
    expect(r.customers[0].orders).toBe(2);
  });
  it("顧客集計の負合計を分離開示する", () => {
    const orders: any[] = [
      { status: "ordered", ordered_at: "2026-12-01", total: 1000, customer_id_hash: "h1" },
      { status: "ordered", ordered_at: "2026-12-02", total: -300, customer_id_hash: "h1" },
    ];
    const r: any = analyzeCustomers(orders, hash);
    expect(r.negative_total_orders).toBe(1);
    expect(r.negative_total_sales).toBe(-300);
    expect(r.top_repeat[0].negative_total_orders).toBe(1);
    expect(r.top_repeat[0].negative_total_sales).toBe(-300);
  });
});

describe("判定65 集計 季節性・運営カレンダー・損益分岐", () => {
  it("未来期間が当月内でも部分月の売上を見込みにしない", () => {
    const jst = new Date(Date.now() + 9 * 3600000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const tomorrow = fmt(new Date(jst.getTime() + 86400000));
    const monthEnd = fmt(new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() + 1, 0)));
    // 月末日が今日の場合は翌月1日〜月末で検証する
    const from = tomorrow <= monthEnd ? tomorrow : fmt(new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() + 1, 1)));
    const to = tomorrow <= monthEnd ? monthEnd : fmt(new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() + 2, 0)));
    const r: any = analyzeSeasonality([{ status: "ordered", ordered_at: from, total: 5000 }] as any, { from, to });
    expect(r.estimate_period_in_future).toBe(true);
    expect(r.next_month_simple_estimate).toBe(0);
  });
  it("季節性・運営カレンダーの負合計を開示する", () => {
    const orders: any[] = [
      { status: "ordered", ordered_at: "2026-11-10", total: 1000 },
      { status: "ordered", ordered_at: "2026-11-11", total: -400 },
    ];
    const s: any = analyzeSeasonality(orders, { from: "2026-11-01", to: "2026-11-30" });
    expect(s.negative_total_orders).toBe(1);
    expect(s.negative_total_sales).toBe(-400);
    const c: any = operationsCalendarPlan(orders, "2026-11-12", 30);
    expect(c.negative_total_orders).toBe(1);
    expect(c.negative_total_sales).toBe(-400);
  });
  it("粗利率1%未満を1%へ切り上げて計算しない", () => {
    const r: any = campaignRoiPlan([{ status: "ordered", total: 10000 }], 100, 0.5);
    // 1注文粗利 = 10000*0.5% = 50円 → 必要2注文。売上増率は 100/0.005/10000*100=200%
    expect(r.break_even_additional_orders).toBe(2);
    expect(r.break_even_sales_lift_percent).toBe(200);
  });
});

describe("判定65 集計 カテゴリ形状の統一", () => {
  it("assortment は不正 categories だけでも category_name へ倒す", () => {
    const items = [100, 200, 300].map((price, i) => ({ id: i + 1, name: "A", price, visible: true,
      categories: [null], category_name: "書籍" }));
    const r: any = assortmentGapPlan(items as any);
    expect(r.invalid_category_items).toBe(0);
    expect(r.gaps.length).toBeGreaterThan(0);
    expect(r.gaps[0].category).toBe("書籍");
  });
  it("category_id が一致する category_name で合成カテゴリ名を補完する", () => {
    const items: any[] = [{ id: 1, name: "A", price: 100, stock: 1, visible: true,
      categories: [{ id: 9 }], category_id: 9, category_name: "書籍" }];
    const r: any = analyzeCategories(items, []);
    expect(r.categories[0].category_name).toBe("書籍");
    expect(catalogToCsv(items)).toContain("書籍");
    const gapItems = [100, 200, 300].map((price, i) => ({ id: i + 1, name: "A", price, visible: true,
      categories: [{ id: 9 }], category_id: 9, category_name: "書籍" }));
    const g: any = assortmentGapPlan(gapItems as any);
    expect(g.gaps[0].category).toBe("書籍");
  });
  it("emptyCategories は重複カテゴリ行の出現順で親関係を失わない", () => {
    const cats: any[] = [
      { id: 1, name: "親" },
      { id: 2, name: "子", parent_id: 1 },
      { id: 2, name: "子" },
    ];
    const items: any[] = [{ id: 1, name: "A", categories: [{ id: 2, name: "子" }] }];
    const r: any = emptyCategories(cats, items);
    expect(r.count).toBe(0);
  });
});

describe("判定65 集計 割当・共起・価格階段・値下げ", () => {
  it("割当は商品未取得・種類未取得・種類名曖昧を不足理由として開示する", () => {
    const items: any[] = [{ id: 1, name: "A", stock: 10, variations: [
      { id: 7, name: "赤", stock: 5 }, { id: 8, name: "赤", stock: 5 }] }];
    const orders: any[] = [{ unique_key: "k", status: "ordered", ordered_at: "2026-12-01", items: [
      { item_id: 999, name: "無い商品", quantity: 1 },
      { item_id: 1, name: "A", quantity: 1, variation_id: 42 },
      { item_id: 1, name: "A", quantity: 1, variation_name: "赤" },
    ] }];
    const r: any = stockAllocationPlan(items, orders);
    expect(r.allocations[0].item_not_found).toBe(true);
    expect(r.allocations[1].variation_not_found).toBe(true);
    expect(r.allocations[2].variation_ambiguous).toBe(true);
    expect(r.item_not_found_allocations).toBe(1);
    expect(r.variation_not_found_allocations).toBe(1);
    expect(r.variation_ambiguous_allocations).toBe(1);
  });
  it("同一注文内のID付き明細と名前だけ明細を別商品ペアにしない", () => {
    const order: any = { status: "ordered", items: [
      { item_id: 1, name: "A", quantity: 1 }, { name: "A", quantity: 1 }, { item_id: 2, name: "B", quantity: 1 }] };
    const r: any = bundleCandidatePlan([order, order], 2);
    expect(r.count).toBe(1);
    expect(r.pairs[0].items.map((x: any) => x.item_id)).toEqual([1, 2]);
  });
  it("価格階段の境界丸めで単独価格が上位段へ飛ばない", () => {
    const r: any = priceLadderPlan([{ id: 1, name: "A", price: 600, visible: true }]);
    expect(r.tiers).toHaveLength(1);
    expect(r.tiers[0].tier).toBe("入門");
    expect(r.tiers[0].up_to_yen).toBeGreaterThanOrEqual(600);
  });
  it("値下げ案は低価格で率と新価格が一致しない丸め影響を開示する", () => {
    const r: any = markdownClearancePlan([{ id: 1, name: "A", price: 2, stock: 100 }], [], 90);
    const step = r.items[0].schedule[0];
    expect(step.percent).toBe(-10);
    expect(step.new_price).toBe(2);
    expect(step.effective_percent).toBe(0);
    expect(step.rounding_affected).toBe(true);
    expect(r.rounding_affected_items).toBe(1);
  });
});

describe("判定65 集計 打ち切り・表示正規化・その他品質", () => {
  it("一覧の打ち切り総数を開示する（health / assortment gaps / copy fix）", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: "", price: null }));
    const h: any = itemHealthCheck(many as any);
    expect(h.items_needing_attention).toHaveLength(50);
    expect(h.items_needing_attention_count).toBe(60);
    expect(h.items_needing_attention_shown).toBe(50);
    const gapItems: any[] = [];
    for (let c = 0; c < 20; c++) for (const price of [100, 200, 300])
      gapItems.push({ id: gapItems.length + 1, name: "A", price, visible: true, categories: [{ id: c + 1, name: `C${c}` }] });
    const g: any = assortmentGapPlan(gapItems);
    expect(g.gaps).toHaveLength(30);
    expect(g.gaps_count).toBe(60);
    expect(g.gaps_shown).toBe(30);
    const copy: any = itemCopyFixPreview(Array.from({ length: 60 }, (_, i) =>
      ({ id: i + 1, name: `商品${i}　絶対`, detail: "説明" })));
    expect(copy.count).toBe(60);
    expect(copy.shown).toBe(50);
  });
  it("種類名の空白 name は variation_name へ倒して重複検出する", () => {
    const r: any = duplicateVariationNames([{ id: 1, name: "A", variations: [
      { name: " ", variation_name: "赤" }, { name: "赤" }] }]);
    expect(r.count).toBe(1);
    expect(r.items[0].duplicates[0]).toEqual({ name: "赤", count: 2 });
  });
  it("export/dispatch/packing の表示を正規化する", () => {
    const order: any = { unique_key: "  ", id: 77, status: "ordered", ordered_at: "garbage",
      created_at: "2026-12-01", dispatched_at: "2026-12-02", total: 100,
      items: [{ item_id: 1, name: "A", quantity: 1, variation_name: " ", variation: { name: "赤" } }] };
    const e: any = exportOrdersMasked([order]);
    expect(e.orders[0].unique_key).toBeNull();
    expect(e.orders[0].ordered_at).toBe("2026-12-01");
    expect(e.orders[0].status).toBe("dispatched");
    const pending: any = { ...order, dispatched_at: undefined };
    const d: any = dispatchChecklist([pending]);
    expect(d.orders[0].order_key).toBe(77);
    expect(d.orders[0].ordered_at).toBe("2026-12-01");
    const p: any = packingSlipsMasked([pending]);
    expect(p.slips[0].lines[0].variation).toBe("赤");
    expect(p.slips[0].text).toContain("注文日時: 2026-12-01");
  });
  it("variationImbalance は種類総数と既知在庫種類数を分けて開示する", () => {
    const r: any = variationImbalance([{ id: 1, name: "A", variations: [{ stock: 0 }, { stock: 10 }, {}] }] as any);
    expect(r.items[0].variations_total).toBe(3);
    expect(r.items[0].known_stock_variations).toBe(2);
    expect(r.items[0].unknown_stock_variations).toBe(1);
  });
  it("workQueue は公開中小数在庫を作業として出す", () => {
    const r: any = workQueuePlan([{ id: 1, name: "A", price: 100, stock: 1.5, visible: true }], []);
    expect(r.queue.some((q: any) => q.task.includes("小数在庫") && q.count === 1)).toBe(true);
  });
  it("SNS文案は商品名・イベント名の誇大表現も注意書きで知らせる", () => {
    const r = draftSnsPost({ name: "絶対売れる商品", eventName: "日本一セール", price: 1000 });
    expect(r.cautions.some((c) => c.includes("商品名") && c.includes("絶対"))).toBe(true);
    expect(r.cautions.some((c) => c.includes("イベント名") && c.includes("日本一"))).toBe(true);
  });
});
