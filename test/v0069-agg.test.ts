/** 限界ループ判定72 集計方向の回帰テスト（候補1392〜1404）。 */
import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { summarizeSales, findUndispatched, analyzeCategories } from "../src/analysis.js";
import { normalizeOrder, orderStatusKey, orderStatusConflict, undispatchedOrderState } from "../src/normalize.js";
import { orderStatusBreakdown } from "../src/insights4.js";
import { itemDataQuality } from "../src/insights2.js";
import { validateItemCsv, diffCatalog } from "../src/practical.js";
import { reorderSuggestions } from "../src/practical2.js";
import { duplicateIdentifiers, uncategorizedItems } from "../src/practical3.js";
import { emptyCategories } from "../src/practical4.js";
import { catalogBackupManifest } from "../src/practical5.js";
import { markdownClearancePlan } from "../src/practical6.js";
import { assortmentGapPlan, inventoryTurnoverPlan } from "../src/practical7.js";
import { demandForecastPlan, seasonalItemPlan, revenueConcentrationPlan } from "../src/practical8.js";
import { fetchOrdersWith } from "../src/fetchers.js";
import { runScheduledJob } from "../src/scheduler.js";
import { idKeyOf, idValue } from "../src/values.js";
import { jstToday } from "../src/dates.js";

const INV = "\u200b\ufeff";

describe("判定72 集計 候補1392 detail.statusと直下statusの競合統一", () => {
  it("completed + detail:ordered は未発送に数えず、競合を開示する", () => {
    const o: any = { unique_key: "a", status: "completed", detail: { status: "ordered" }, ordered_at: "2026-12-01", total: 1000 };
    expect(orderStatusKey(o)).toBe("completed");
    expect(undispatchedOrderState(o)).toBe("unknown");
    expect(orderStatusConflict(o)).toBe(true);
    const s: any = summarizeSales([o]);
    expect(s.by_status).toEqual({ completed: 1 });
    expect(s.undispatched_count).toBe(0);
    expect(s.unknown_status_orders).toBe(1);
    expect(s.status_conflict_orders).toBe(1);
    expect(findUndispatched([o])).toHaveLength(0);
    const b: any = orderStatusBreakdown([o]);
    expect(b.by_status[0].status).toBe("completed");
    expect(b.status_conflict_orders).toBe(1);
  });
  it("ordered + detail:completed は未発送で、一覧表示も正規キーになる", () => {
    const o: any = { unique_key: "b", status: "ordered", detail: { status: "completed" }, ordered_at: "2026-12-01", total: 1000 };
    expect(undispatchedOrderState(o)).toBe("pending");
    const list = findUndispatched([o]);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe("ordered");
    expect(list[0].status_conflict).toBe(true);
    const s: any = summarizeSales([o]);
    expect(s.by_status).toEqual({ ordered: 1 });
    expect(s.undispatched_count).toBe(1);
  });
  it("normalizeOrder の status も正規キーへ寄せ、再正規化で競合開示を消さない", () => {
    const n: any = normalizeOrder({ unique_key: "c", status: "completed", detail: { status: "ordered" } });
    expect(n.status).toBe("completed");
    expect(n.status_conflict).toBe(true);
    const d: any = normalizeOrder({ unique_key: "d", status: "ordered", detail: { status: "dispatched" } });
    expect(d.status).toBe("dispatched");
    expect(d.status_conflict).toBe(true);
    expect(normalizeOrder(d).status_conflict).toBe(true);
    // canceled/cancelled 綴り違いは競合にしない
    expect(orderStatusConflict({ status: "canceled", detail: { status: "cancelled" } })).toBe(false);
  });
});

describe("判定72 集計 候補1393 詳細wrapper外側フィールド", () => {
  it("normalizeOrder は wrapper 外側の cancelled:true を拾う", () => {
    const n: any = normalizeOrder({ order: { unique_key: "K", status: "ordered", lines: [{ item_id: 1, amount: 1, price: 100 }] }, cancelled: true });
    expect(n.cancelled).toBe(true);
    expect(n.status).toBe("cancelled");
  });
  describe("サーバー配線（reorder / best_sellers）", () => {
    let mcp: Client;
    beforeAll(async () => {
      const now = new Date().toISOString();
      const fetchFn = (async (input: string | URL | Request) => {
        const path = new URL(String(input)).pathname;
        const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
        if (path === "/api/orders/search") return json({ orders: [{ unique_key: "K", status: "ordered", ordered_at: now, item_count: 10, total: 1000 }], pagination: { has_next: false } });
        if (path === "/api/items") return json([{ id: 1, name: "A", price: 100, stock: 1, visible: true }]);
        if (path.startsWith("/api/orders/")) return json({
          order: { unique_key: "K", status: "ordered", ordered_at: now, lines: [{ item_id: 1, title: "A", price: 100, amount: 10, total: 1000 }] },
          cancelled: true, // wrapper 外側
        });
        return json({});
      }) as typeof fetch;
      const baseClient = new BaseClient({ token: "test-token-1234567890", baseUrl: "https://mock.invalid", fetchFn, minIntervalMs: 0, sleepFn: async () => {} });
      const server = createServer(baseClient);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      mcp = new Client({ name: "test-client", version: "0.0.0" });
      await mcp.connect(clientTransport);
    });
    it("外側 cancelled:true の詳細は販売実績に数えない", async () => {
      const res = await mcp.callTool({ name: "reorder_suggestions", arguments: { days: 30, lead_days: 7 } });
      const data = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      expect(data.data.count).toBe(0);
      const res2 = await mcp.callTool({ name: "best_sellers", arguments: { max_order_details: 10 } });
      const data2 = JSON.parse((res2.content as Array<{ text: string }>)[0].text);
      expect(data2.ranking_count).toBe(0);
    });
  });
});

describe("判定72 集計 候補1394 標本拡大率の未丸め計算", () => {
  it("reorderSuggestions: 残日数・発注候補は未丸め推定から", () => {
    const r: any = reorderSuggestions(
      [{ id: 1, name: "A", price: 100, stock: 2, visible: true }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 2 }] }],
      10, 7, 1.3);
    expect(r.count).toBe(1);
    expect(r.items[0].sold_in_period).toBe(3); // 表示用整数
    expect(r.items[0].sold_in_period_sampled).toBe(2);
    expect(r.items[0].estimated_days_left).toBe(7.7); // 2/(2.6/10)=7.69（丸め先行だと6.7）
    expect(r.items[0].suggested_reorder_qty).toBe(2); // ceil(0.26*14-2)=2（丸め先行だと3）
  });
  it("demandForecastPlan: 予測は未丸め推定から", () => {
    const today = jstToday();
    const r: any = demandForecastPlan(
      [{ id: 1, name: "A", price: 100, stock: 0, visible: true }],
      [{ status: "ordered", ordered_at: today, items: [{ item_id: 1, quantity: 2 }] }],
      10, 30, 1.3);
    expect(r.items[0].sold_recent_half).toBe(3);
    expect(r.items[0].sold_recent_half_sampled).toBe(2);
    expect(r.items[0].forecast_units_next_period).toBe(10); // ((2.6/5)*2/3)*30=10.4（丸め先行だと12）
    expect(r.items[0].shortfall_units).toBe(10);
  });
  it("markdownClearancePlan: cover_days と値下げ判定は未丸め推定から", () => {
    const r: any = markdownClearancePlan(
      [{ id: 1, name: "A", price: 1000, stock: 50, visible: true }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 2 }] }],
      10, 1.3);
    expect(r.count).toBe(1); // cover 192日>180（丸め先行だと167日で対象外）
    expect(r.items[0].sold_quantity).toBe(3);
    expect(r.items[0].sold_quantity_sampled).toBe(2);
    expect(r.items[0].cover_days).toBe(192);
    expect(r.items[0].schedule).toHaveLength(3);
  });
  it("inventoryTurnoverPlan: 回転日数・余剰は未丸め推定から", () => {
    const r: any = inventoryTurnoverPlan(
      [{ id: 1, name: "A", price: 1000, stock: 50, visible: true }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 2 }] }],
      10, 60, 1.3);
    expect(r.items[0].sold_quantity).toBe(3);
    expect(r.items[0].turnover_days).toBe(192); // 50/0.26（丸め先行だと167）
    expect(r.items[0].excess_units_over_target).toBe(34); // round(50-0.26*60)（丸め先行だと32）
    expect(r.items[0].excess_value_yen).toBe(34000);
  });
  it("revenueConcentrationPlan: 合計・集中度は未丸め推定から", () => {
    const r: any = revenueConcentrationPlan(
      [{ id: 1, name: "A" }, { id: 2, name: "B" }],
      [{ status: "ordered", items: [{ item_id: 1, quantity: 1, price: 100 }, { item_id: 2, quantity: 1, price: 100 }] }],
      1.004);
    expect(r.total_item_sales_yen).toBe(201); // 100.4*2=200.8（表示整数の合計だと200）
    expect(r.top_items[0].sales_yen).toBe(100);
    expect(r.top1_share_percent).toBe(50);
  });
});

describe("判定72 集計 候補1395 不可視文字だけの名前・コード・カテゴリ名", () => {
  it("itemDataQuality: 不可視のみの名前は欠落として title へ倒す", () => {
    const r: any = itemDataQuality([
      { id: 1, name: INV, title: "実名", price: 100, detail: "説明", visible: false, stock: 1, images: ["https://example.invalid/a.png"] },
      { id: 2, name: INV, title: INV, price: 100, detail: INV, visible: false, stock: 1, images: ["https://example.invalid/a.png"] },
    ] as any);
    expect(r.by_problem.name_missing).toBe(1);
    expect(r.by_problem.description_missing).toBe(1);
    expect(r.issues.map((x: any) => x.item_id)).toEqual([2]);
  });
  it("duplicateIdentifiers: 空コードは欠落として重複判定に入れない", () => {
    const r: any = duplicateIdentifiers([
      { id: 1, name: "A", identifier: INV },
      { id: 2, name: "B", identifier: ` ${INV}` },
      { id: 3, name: "C", identifier: "ABC" },
      { id: 4, name: "D", identifier: "A\u200bBC" },
    ]);
    expect(r.missing_count).toBe(2);
    expect(r.duplicate_count).toBe(1);
    expect(r.duplicates[0].identifier).toBe("ABC");
  });
  it("uncategorizedItems: 不可視のみのカテゴリ名は未設定・不正要素", () => {
    const r: any = uncategorizedItems([
      { id: 1, name: "A", price: 100, stock: 1, visible: true, category_name: INV },
      { id: 2, name: "B", price: 100, stock: 1, visible: true, categories: [{ name: INV }] },
      { id: 3, name: "C", price: 100, stock: 1, visible: true, category_name: "書籍" },
    ]);
    expect(r.count).toBe(1);
    expect(r.items[0].item_id).toBe(1);
    expect(r.invalid_category_count).toBe(1);
  });
  it("validateItemCsv: 不可視のみの名前は空、コードは欠落として重複にしない", () => {
    const r: any = validateItemCsv(`name,price,identifier\n${INV},100,DEF\n実名,100,${INV}\n別名,200,${INV}\n第三,300,A\u200bBC\n`);
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].message).toContain("商品名が空");
    expect(r.drafts).toHaveLength(3);
    expect(r.drafts[0].identifier).toBeUndefined();
    expect(r.drafts[1].identifier).toBeUndefined();
    expect(r.drafts[2].identifier).toBe("ABC");
  });
});

describe("判定72 集計 候補1396 フラット parent_id/parent_name", () => {
  const items: any[] = [
    { id: 1, name: "A", price: 500, stock: 1, visible: true, category_id: 2, category_name: "子", parent_id: 1, parent_name: "親" },
    { id: 2, name: "B", price: 500, stock: 1, visible: true, category_id: 2, category_name: "子", parent_id: 1, parent_name: "親" },
    { id: 3, name: "C", price: 500, stock: 1, visible: true, category_id: 3, parent_id: 2, parent_name: "子" },
  ];
  it("analyzeCategories: category_id単独形状でも親・祖先へ集計する", () => {
    const r: any = analyzeCategories(items, []);
    const byId = new Map(r.categories.map((c: any) => [c.category_id, c]));
    expect(byId.get(1).category_name).toBe("親");
    expect(byId.get(1).item_count).toBe(3);
    expect(byId.get(2).item_count).toBe(3);
    expect(byId.get(2).parent_category_id).toBe(1);
    expect(byId.get(3).item_count).toBe(1);
    expect(byId.get(3).parent_category_id).toBe(2);
    expect(byId.has(null)).toBe(false);
  });
  it("assortmentGapPlan: 親カテゴリも集計対象になる", () => {
    const r: any = assortmentGapPlan(items);
    expect(r.categories).toBe(3);
    expect(r.gaps.some((g: any) => g.category === "親" && g.category_items === 3)).toBe(true);
    expect(r.gaps.some((g: any) => g.category === "子" && g.category_items === 3)).toBe(true);
  });
  it("名前だけ形状 + フラット親でも祖先展開する", () => {
    const named = [1, 2, 3].map((id) => ({ id, name: `P${id}`, price: 500, stock: 1, visible: true, category_name: "子", parent_id: 1, parent_name: "親" }));
    const r: any = analyzeCategories(named as any, []);
    const parent = r.categories.find((c: any) => c.category_id === 1);
    expect(parent.category_name).toBe("親");
    expect(parent.item_count).toBe(3);
    const g: any = assortmentGapPlan(named);
    expect(g.categories).toBe(2);
    expect(g.gaps.some((x: any) => x.category === "親" && x.category_items === 3)).toBe(true);
  });
});

describe("判定72 集計 候補1397 カテゴリ階層51超", () => {
  const chainItems = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1, name: `P${i + 1}`, price: 500, stock: 1, visible: true,
    category_id: i + 1, category_name: `C${i + 1}`, ...(i > 0 ? { parent_id: i, parent_name: `C${i}` } : {}),
  }));
  it("analyzeCategories / assortmentGapPlan: 祖先を黙って切らない", () => {
    const r: any = analyzeCategories(chainItems as any, []);
    const byId = new Map(r.categories.map((c: any) => [c.category_id, c]));
    expect(byId.get(1).item_count).toBe(60);
    expect(byId.get(30).item_count).toBe(31);
    expect(byId.get(60).item_count).toBe(1);
    const g: any = assortmentGapPlan(chainItems);
    expect(g.categories).toBe(60);
    expect(g.gaps.some((x: any) => x.category === "C1" && x.category_items === 60)).toBe(true);
  });
  it("emptyCategories: 60階層の祖先を空カテゴリにしない（フラット・ネスト両形状）", () => {
    const cats = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `C${i + 1}`, ...(i > 0 ? { parent_id: i } : {}) }));
    const flat: any = emptyCategories(cats, [{ id: 1, categories: [{ id: 60, name: "C60", parent_id: 59 }] }]);
    expect(flat.count).toBe(0);
    let nested: any = { id: 1, name: "C1" };
    for (let i = 2; i <= 60; i++) nested = { id: i, name: `C${i}`, parent: nested };
    const bareCats = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `C${i + 1}` }));
    const deep: any = emptyCategories(bareCats, [{ id: 1, categories: [nested] }]);
    expect(deep.count).toBe(0);
  });
  it("emptyCategories: 循環があっても終了する", () => {
    const r: any = emptyCategories(
      [{ id: 1, name: "A", parent_id: 2 }, { id: 2, name: "B", parent_id: 1 }, { id: 3, name: "C" }],
      [{ id: 1, categories: [{ id: 1, name: "A", parent_id: 2 }] }]);
    expect(r.count).toBe(1);
    expect(r.categories[0].category_id).toBe(3);
  });
});

describe("判定72 集計 候補1398/1399 diffCatalog", () => {
  const base = { id: 1, name: "A", price: 100, stock: 10, visible: true };
  it("1398 種類の不正在庫・価格と欠落を区別する", () => {
    const cur = [{ ...base, variations: [{ id: 11, name: "S", stock: "abc", price: 100 }] }];
    const prevMissing = [{ ...base, variations: [{ id: 11, name: "S", price: 100 }] }];
    const r: any = diffCatalog(cur, prevMissing);
    expect(r.counts.changed).toBe(1);
    expect(r.changed[0].fields.some((f: any) => f.field === "variations")).toBe(true);
    const prevInvalidPrice = [{ ...base, variations: [{ id: 11, name: "S", stock: 5, price: true }] }];
    const curMissingPrice = [{ ...base, variations: [{ id: 11, name: "S", stock: 5 }] }];
    expect(diffCatalog(curMissingPrice, prevInvalidPrice).counts.changed).toBe(1);
    // 欠落と空白は同じ（変更にしない）、数値文字列と数値も同じ
    const blank = [{ ...base, variations: [{ id: 11, name: "S", stock: "", price: "100" }] }];
    const missing = [{ ...base, variations: [{ id: 11, name: "S", price: 100 }] }];
    expect(diffCatalog(blank, missing).counts.changed).toBe(0);
  });
  it("1399 空identifierはcodeへフォールバックする", () => {
    const cur = [{ ...base, id: 1, identifier: "", code: "ABC" }];
    const prev = [{ ...base, id: 2, identifier: "ABC" }];
    const r: any = diffCatalog(cur, prev);
    expect(r.counts.added).toBe(0);
    expect(r.counts.removed).toBe(0);
    expect(r.changed[0].key).toBe("code:ABC");
    const curInv = [{ ...base, id: 1, identifier: INV, code: "XYZ" }];
    const prevXyz = [{ ...base, id: 1, identifier: "XYZ" }];
    expect(diffCatalog(curInv, prevXyz).counts).toMatchObject({ added: 0, removed: 0, changed: 0 });
  });
});

describe("判定72 集計 候補1400 目録ハッシュのセンチネル衝突", () => {
  it("型タグ付きエンコードで文字列と非文字列を衝突させない", () => {
    const h = (x: any) => catalogBackupManifest([{ id: 1, name: "A", x }]).entries[0].sha256;
    expect(h("\u0000undefined")).not.toBe(h(undefined));
    expect(h("\u0000NaN")).not.toBe(h(NaN));
    expect(h("\u0000Infinity")).not.toBe(h(Infinity));
    expect(h("\u0000bigint:10")).not.toBe(h(10n));
    expect(h(["undefined"])).not.toBe(h(undefined));
    expect(h("1")).not.toBe(h(1));
    expect(h(0)).not.toBe(h(-0));
    expect(h(null)).not.toBe(h(undefined));
    expect(h({ a: 1 })).not.toBe(h([["a", 1]]));
  });
});

describe("判定72 集計 候補1401 全角小数点ID", () => {
  it("１．５ を 1.5 と同一視する", () => {
    expect(idKeyOf("１．５")).toBe(idKeyOf(1.5));
    expect(idValue("１．５")).toBe(1.5);
    expect(idKeyOf("．５")).toBe(idKeyOf(0.5));
    expect(idKeyOf("－１．５０")).toBe(idKeyOf(-1.5));
  });
});

describe("判定72 集計 候補1402 確認ページの has_next", () => {
  const page1 = Array.from({ length: 200 }, (_, i) => ({ unique_key: `k${i}`, status: "ordered", ordered_at: "2026-12-01", total: 100 }));
  const clientWith = (probe: any) => ({
    post: async (_path: string, body: any) => body.page === 1 ? { orders: page1 } : probe,
  });
  it("確認ページが空でも has_next:true なら打ち切りとして開示する", async () => {
    const r = await fetchOrdersWith(clientWith({ orders: [], pagination: { has_next: true } }) as any, undefined, undefined, 1);
    expect(r.orders).toHaveLength(200);
    expect(r.truncated).toBe(true);
  });
  it("確認ページが全重複でも has_next:true なら打ち切りとして開示する", async () => {
    const r = await fetchOrdersWith(clientWith({ orders: page1.slice(0, 10), pagination: { has_next: true } }) as any, undefined, undefined, 1);
    expect(r.truncated).toBe(true);
  });
  it("確認ページが空で has_next:false なら打ち切りにしない", async () => {
    const r = await fetchOrdersWith(clientWith({ orders: [], pagination: { has_next: false } }) as any, undefined, undefined, 1);
    expect(r.truncated).toBe(false);
  });
});

describe("判定72 集計 候補1403 scheduler低在庫", () => {
  it("種類単位の売り切れを見逃さない", async () => {
    const client: any = { get: async () => [
      { id: 1, name: "A", stock: 20, visible: true, variations: [{ id: 11, name: "S", stock: 0 }, { id: 12, name: "M", stock: 20 }] },
      { id: 2, name: "B", stock: 3, visible: true },
      { id: 3, name: "C", stock: 20, visible: true },
    ] };
    const r = await runScheduledJob(client, { name: "j", task: "low_stock_check", schedule: "interval:30m", threshold: 5 });
    expect(r.detail.low_stock).toBe(2);
    expect(r.summary).toContain("商品・種類が2件");
  });
  it("非配列応答を0件化せず明示エラーにする", async () => {
    const client: any = { get: async () => ({ items: [] }) };
    await expect(runScheduledJob(client, { name: "j", task: "low_stock_check", schedule: "interval:30m" }))
      .rejects.toThrow(/配列ではありません/);
    const badElement: any = { get: async () => [null] };
    await expect(runScheduledJob(badElement, { name: "j", task: "low_stock_check", schedule: "interval:30m" }))
      .rejects.toThrow(/オブジェクトでない要素/);
  });
});

describe("判定72 集計 候補1404 item_id の数値化", () => {
  it("seasonalItemPlan / revenueConcentrationPlan の item_id は数値で返す", () => {
    const seasonal: any = seasonalItemPlan(
      [{ id: 12, name: "A" }],
      [{ status: "ordered", ordered_at: "2026-01-10", items: [{ item_id: "0012", quantity: 3 }] }]);
    expect(seasonal.items[0].item_id).toBe(12);
    const revenue: any = revenueConcentrationPlan(
      [{ id: 12, name: "A" }],
      [{ status: "ordered", items: [{ item_id: "0012", quantity: 1, price: 100 }] }]);
    expect(revenue.top_items[0].item_id).toBe(12);
  });
});
