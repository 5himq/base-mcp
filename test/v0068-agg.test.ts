/** 限界ループ判定71 集計方向の回帰テスト（候補1349〜1366）。 */
import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { analyzeShop } from "../src/analysis.js";
import { variationImbalance } from "../src/insights3.js";
import { lookupOrderDetail, normalizeOrder, representedScale } from "../src/normalize.js";
import { diffCatalog } from "../src/practical.js";
import { slowMovingItems } from "../src/practical2.js";
import { priceOutliers } from "../src/practical3.js";
import { emptyCategories, variationPriceSpread } from "../src/practical4.js";
import { catalogBackupManifest, itemCopyFixPreview } from "../src/practical5.js";
import { bundleCandidatePlan } from "../src/practical6.js";
import { cohortRetentionPlan } from "../src/practical7.js";
import { dedupedVariations } from "../src/stock.js";
import { draftSnsPost, suggestPrice } from "../src/suggest.js";
import { idKeyOf, idValue, meanOf, medianSorted, normalizeMail } from "../src/values.js";

describe("判定71 集計 候補1349 異符号巨大値の中央値・平均", () => {
  it("中央値・平均・ショップ平均価格が Infinity にならない", () => {
    expect(medianSorted([-1e308, 1e308])).toBe(0);
    expect(meanOf([1e308, -1e308])).toBe(0);
    expect(meanOf([1e308, 1e308])).toBe(1e308);
    const shop: any = analyzeShop([
      { id: 1, name: "A", visible: true, price: 1e308, stock: 1 },
      { id: 2, name: "B", visible: true, price: 1e308, stock: 1 },
    ] as any, []);
    expect(shop.price_stats.average).toBe(1e308);
  });
});

describe("判定71 集計 候補1350 明細辞書の継承プロパティ", () => {
  it("toString/__proto__ キーで継承プロパティを詳細と誤認しない", () => {
    expect(lookupOrderDetail({}, "toString")).toBeUndefined();
    expect(lookupOrderDetail({}, "__proto__")).toBeUndefined();
    expect(lookupOrderDetail({}, "constructor")).toBeUndefined();
    const details: Record<string, any> = Object.create(null);
    details["__proto__"] = { items: [{ item_id: 1, quantity: 1 }] };
    expect(lookupOrderDetail(details, "__proto__")).toBe(details["__proto__"]);
    expect(representedScale([{ unique_key: "__proto__" }], {}).represented).toBe(0);
    expect(representedScale([{ unique_key: "__proto__" }], details).represented).toBe(1);
  });
});

describe("判定71 集計 候補1351 拡大率の丸め", () => {
  it("標本なのに拡大率1.00（全件扱い）にしない", () => {
    const eligible = Array.from({ length: 1000 }, (_, i) => ({ unique_key: `k${i}` }));
    const details: Record<string, any> = Object.create(null);
    for (let i = 0; i < 999; i++) details[`k${i}`] = { items: [{ item_id: 1, quantity: 1 }] };
    const r = representedScale(eligible, details);
    expect(r.represented).toBe(999);
    expect(r.estimate_scale).toBeGreaterThan(1);
    expect(r.estimate_scale).toBe(1.001);
  });
});

describe("判定71 集計 候補1352 コホート初回月の拡張年", () => {
  it("10000-01 を辞書順で最古にしない", () => {
    const r: any = cohortRetentionPlan([
      { status: "ordered", ordered_at: "9999-12-31", customer_id_hash: "h" },
      { status: "ordered", ordered_at: "9999-12-31T23:00:00Z", customer_id_hash: "h" },
    ]);
    expect(r.cohorts[0].cohort_month).toBe("9999-12");
    expect(r.earliest_cohort_month).toBe("9999-12");
  });
});

describe("判定71 集計 候補1353 末尾ドット付きドメインのメール", () => {
  it("FQDN表記を同一アドレスとして寄せる", () => {
    expect(normalizeMail("a@example.com.")).toBe("a@example.com");
    expect(normalizeMail("a@example.com..")).toBeNull();
  });
});

describe("判定71 集計 候補1354 小数・指数表記ID", () => {
  it("表記ゆれで同一IDが分裂しない", () => {
    expect(idKeyOf("1.50")).toBe(idKeyOf(1.5));
    expect(idKeyOf("0.00000010")).toBe(idKeyOf(0.0000001));
    expect(idKeyOf("1.0")).toBe(idKeyOf(1));
    expect(idKeyOf("100e-2")).toBe(idKeyOf(1));
    expect(idValue("1.50")).toBe(1.5);
    expect(idKeyOf("0.12345678901234567890")).not.toBe(idKeyOf("0.12345678901234567891"));
  });
});

describe("判定71 集計 候補1355 カタログ差分の見逃し", () => {
  it("種類コード・親カテゴリ名の変更を検出し、全角コードで分裂しない", () => {
    const varCode: any = diffCatalog(
      [{ id: 1, name: "A", price: 100, stock: 1, variations: [{ id: 1, name: "赤", stock: 1, price: 100, identifier: "B" }] }],
      [{ id: 1, name: "A", price: 100, stock: 1, variations: [{ id: 1, name: "赤", stock: 1, price: 100, identifier: "A" }] }],
    );
    expect(varCode.counts.changed).toBe(1);
    const parentName: any = diffCatalog(
      [{ id: 1, name: "A", categories: [{ id: 2, name: "子", parent: { id: 3, name: "新親" } }] }],
      [{ id: 1, name: "A", categories: [{ id: 2, name: "子", parent: { id: 3, name: "旧親" } }] }],
    );
    expect(parentName.counts.changed).toBe(1);
    const fullwidth: any = diffCatalog(
      [{ id: 1, name: "A", identifier: "ＡＢＣ" }],
      [{ id: 1, name: "A", identifier: "ABC" }],
    );
    expect(fullwidth.counts).toMatchObject({ added: 0, removed: 0, changed: 0 });
  });
});

describe("判定71 集計 候補1356 空カテゴリの親競合", () => {
  it("同一カテゴリの重複行で競合する親は全て使用中にする", () => {
    const r: any = emptyCategories(
      [{ id: 10, name: "P1" }, { id: 20, name: "P2" },
       { id: 1, name: "C", parent_id: 10 }, { id: 1, name: "C", parent_id: 20 }],
      [{ id: 9, categories: [{ id: 1, name: "C" }] }],
    );
    expect(r.count).toBe(0);
  });
});

describe("判定71 集計 候補1357 滞留在庫の下限判定", () => {
  it("最小在庫未満の異常在庫で下限扱いにしない", () => {
    const r: any = slowMovingItems(
      [{ id: 1, name: "A", price: 100, stock: 1, variations: [{ stock: 1.5 }, { stock: -0.5 }] }], [], 5);
    expect(r.count).toBe(0);
    expect(r.total_is_lower_bound).toBe(false);
    expect(r.stock_anomaly_items).toBe(1);
  });
});

describe("判定71 集計 候補1358 種類偏りの除外件数", () => {
  it("同一種の完全同一重複行だけで除外件数に入れない", () => {
    const r: any = variationImbalance([{ id: 1, name: "A", variations: [{ id: 1, name: "赤" }, { id: 1, name: "赤" }] }] as any);
    expect(r.excluded_unknown_stock_items).toBe(0);
  });
});

describe("判定71 集計 候補1359 価格比率の溢れ", () => {
  it("外れ値・種類価格差の比率が Infinity にならない", () => {
    const out: any = priceOutliers([{ id: 1, price: 5e-324 }, { id: 2, price: 5e-324 }, { id: 3, price: 1e308 }]);
    expect(Number.isFinite(out.items[0].ratio_to_median)).toBe(true);
    const spread: any = variationPriceSpread([{ id: 1, name: "A", variations: [{ price: 5e-324 }, { price: 1e308 }] }]);
    expect(Number.isFinite(spread.items[0].ratio)).toBe(true);
    expect(JSON.stringify(spread)).not.toContain("null,\"variation_count\"");
  });
});

describe("判定71 集計 候補1360 同時購入の打ち切り注文と lift", () => {
  it("ペア集計から外れた注文は lift の分母にも入れない", () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ item_id: i + 1, quantity: 1 }));
    const pair = [{ item_id: 1, quantity: 1 }, { item_id: 2, quantity: 1 }];
    const r: any = bundleCandidatePlan([
      { status: "ordered", items: many },
      { status: "ordered", items: pair },
      { status: "ordered", items: pair },
    ], 2);
    expect(r.pair_truncated_orders).toBe(1);
    expect(r.pairs[0].lift).toBe(1);
    expect(r.pairs[0].co_rate).toBe(1);
  });
});

describe("判定71 集計 候補1361 種類重複排除の不正値", () => {
  it("不正な在庫値と欠落在庫を同じ署名にして行を消さない", () => {
    expect(dedupedVariations([
      { id: 1, name: "赤", stock: "abc", price: 100 },
      { id: 1, name: "赤", price: 100 },
    ])).toHaveLength(2);
    expect(dedupedVariations([
      { id: 1, name: "赤", stock: 5, price: 100 },
      { id: 1, name: "赤", stock: "5", price: "100" },
    ])).toHaveLength(1);
  });
});

describe("判定71 集計 候補1362 明細形状間の不整合", () => {
  it("items と order_items/details の食い違いも開示する", () => {
    const n: any = normalizeOrder({
      status: "ordered",
      items: [{ item_id: 1, quantity: 1, price: 100 }],
      order_items: [{ item_id: 2, quantity: 9, price: 100 }],
    });
    expect(n.items_lines_mismatch).toBe(true);
    const same: any = normalizeOrder({
      status: "ordered",
      items: [{ item_id: 1, quantity: 1, price: 100 }],
      order_items: [{ item_id: 1, quantity: 1, price: 100 }],
    });
    expect(same.items_lines_mismatch).toBe(false);
  });
});

describe("判定71 集計 候補1363 価格提案の溢れ", () => {
  it("巨大な原価・送料では明示エラーにする", () => {
    expect(() => suggestPrice({ cost: 1e308, shippingCost: 1e308 })).toThrow("大きすぎて");
    const ok = suggestPrice({ cost: 1000, shippingCost: 500 });
    expect(ok.candidates.every((c) => Number.isFinite(c.price) && Number.isFinite(c.margin_yen))).toBe(true);
  });
});

describe("判定71 集計 候補1364 目録ハッシュの型衝突", () => {
  it("undefined/NaN/欠落を衝突させず、BigIntで落ちない", () => {
    const undef = catalogBackupManifest([{ id: 1, name: "A", detail: undefined }]);
    const missing = catalogBackupManifest([{ id: 1, name: "A" }]);
    const nan = catalogBackupManifest([{ id: 1, name: "A", price: NaN }]);
    const nul = catalogBackupManifest([{ id: 1, name: "A", price: null }]);
    expect(undef.entries[0].sha256).not.toBe(missing.entries[0].sha256);
    expect(nan.entries[0].sha256).not.toBe(nul.entries[0].sha256);
    expect(catalogBackupManifest([{ id: 1, name: "A", x: 10n }]).item_count).toBe(1);
  });
});

describe("判定71 集計 候補1365 整形案の不可視文字・プレビュー分断", () => {
  it("ソフトハイフン・タグ文字を挟んだ誇大表現も除去し、絵文字を分断しない", () => {
    const r: any = itemCopyFixPreview([{ id: 1, name: "最\u00ad高の品", detail: "説明" }]);
    expect(r.items[0].after_name).toBe("の品");
    const tag: any = itemCopyFixPreview([{ id: 1, name: "最\u{E0041}高の品", detail: "説明" }]);
    expect(tag.items[0].after_name).toBe("の品");
    const long: any = itemCopyFixPreview([{ id: 1, name: "最高", detail: "😀".repeat(200) }]);
    const preview: string = long.items[0].after_detail_preview;
    expect(preview.endsWith("😀")).toBe(true);
    expect([...preview]).toHaveLength(200);
  });
});

describe("判定71 集計 候補1366 ハッシュタグの句読点", () => {
  it("&・=・@・引用符で壊れたハッシュタグを作らない", () => {
    const r = draftSnsPost({ name: "商品テスト", keywords: ["a&b", "x=y", "p@q", "\"quoted\""] });
    for (const tag of r.hashtag_candidates) expect(tag).toMatch(/^#[\p{L}\p{N}_]+$/u);
  });
});

describe("判定71 集計 候補1350 サーバー配線（__proto__キー・通知期間）", () => {
  let mcp: Client;
  const searchBodies: any[] = [];
  beforeAll(async () => {
    const list = [{ unique_key: "__proto__", status: "ordered", ordered_at: "2026-12-01T10:00:00+09:00", item_count: 1, total: 100 }];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (path === "/api/orders/search") {
        searchBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return json({ orders: list, pagination: { has_next: false } });
      }
      if (path === "/api/items") return json([{ id: 1, name: "A", price: 100, stock: 10, visible: true }]);
      if (path.startsWith("/api/orders/")) return json({ unique_key: "__proto__", status: "ordered", lines: [{ item_id: 1, title: "A", price: 100, amount: 1, total: 100 }] });
      return json({});
    }) as typeof fetch;
    const baseClient = new BaseClient({ token: "test-token-1234567890", baseUrl: "https://mock.invalid", fetchFn, minIntervalMs: 0, sleepFn: async () => {} });
    const server = createServer(baseClient);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    mcp = new Client({ name: "test-client", version: "0.0.0" });
    await mcp.connect(clientTransport);
  });
  it("__proto__ キーの注文でも明細代表数を落とさない", async () => {
    const res = await mcp.callTool({ name: "best_sellers", arguments: { max_order_details: 10 } });
    const data = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    expect(data.details_represented).toBe(1);
    expect(data.details_fetched).toBe(1);
  });
  it("notify_daily_sales の開始日は終了日の6日前になる", async () => {
    searchBodies.length = 0;
    const res = await mcp.callTool({ name: "notify_daily_sales", arguments: { ordered_to_date: "2026-01-07" } });
    const data = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    expect(data.dry_run).toBe(true);
    expect(searchBodies[0].ordered_from_date).toBe("2026-01-01");
    expect(data.text).toContain("2026-01-01〜2026-01-07");
  });
});
