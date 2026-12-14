/** v0.0.52 判定55 候補681〜716 の回帰テスト（代表）。 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeCategories, summarizeSales, analyzeBestSellers } from "../src/analysis.js";
import { uncategorizedItems } from "../src/practical3.js";
import { hiddenWithStock } from "../src/practical4.js";
import { revenueConcentrationPlan, customerLtvPlan } from "../src/practical8.js";
import { fulfillmentAging } from "../src/insights2.js";
import { stockLevelDistribution } from "../src/insights5.js";
import { PreviewBindingStore } from "../src/quality.js";
import { scrubPiiText, maskPiiDeep } from "../src/pii.js";
import { maskPersonalInfo } from "../src/masking.js";
import { auditFileHealthy, defaultAuditLog } from "../src/dangerous.js";
import { WebhookEventCache, startWebhookReceiver } from "../src/webhook-receiver.js";
import { validateItemCsv } from "../src/practical.js";

describe("682 不正カテゴリ要素で商品が消えない", () => {
  it("categories:[null] はカテゴリ不明として残る", () => {
    const r: any = analyzeCategories([{ id: 1, name: "a", price: 100, stock: 1, visible: true, categories: [null] }] as any);
    expect(JSON.stringify(r)).toContain("カテゴリ不明");
    expect(r.invalid_category_items).toBe(1);
    const u: any = uncategorizedItems([{ id: 1, name: "a", visible: true, categories: [null] }] as any);
    expect(JSON.stringify(u)).toContain('"item_id":1');
  });
});
describe("684/688/689 集計の分離開示", () => {
  it("価格欠落で在庫ありは下限表示", () => {
    const r: any = hiddenWithStock([{ id: 1, name: "a", visible: false, stock: 3 }] as any);
    expect(r.price_missing_value_items).toBe(1);
    expect(r.total_is_lower_bound).toBe(true);
  });
  it("負の注文合計を分離", () => {
    const r: any = summarizeSales([
      { unique_key: "A", status: "ordered", ordered_at: "2026-12-01", total: 1000 },
      { unique_key: "B", status: "ordered", ordered_at: "2026-12-01", total: -500 },
    ] as any);
    expect(r.negative_total_orders).toBe(1);
    expect(r.negative_total_sales).toBe(-500);
  });
  it("小数在庫を区分へ混ぜない", () => {
    const r: any = stockLevelDistribution([{ id: 1, name: "a", stock: 1.5 }] as any);
    expect(r.decimal_stock_items).toBe(1);
    expect(r.total_units).toBe(0);
  });
  it("小数数量は数量不明として分離", () => {
    const r: any = analyzeBestSellers([{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      lines: [{ item_id: 1, title: "x", amount: 1.5, price: 100 }] }] as any);
    expect(JSON.stringify(r)).not.toContain('"quantity":1.5');
  });
});
describe("685/686 売上集中度", () => {
  it("明細合計totalを使い、名前だけの明細も一意一致で結ぶ", () => {
    const items = [{ id: 1, name: "りんご", price: 100, stock: 10, visible: true }] as any;
    const orders = [{ unique_key: "K", status: "ordered", ordered_at: "2026-12-01",
      items: [{ title: "りんご", amount: 2, total: 200 }] }] as any;
    const r: any = revenueConcentrationPlan(items, orders);
    expect(r.name_matched_lines).toBe(1);
    expect(JSON.stringify(r)).toContain("200");
  });
});
describe("690 未発送滞留の定義", () => {
  it("未知ステータスは未発送に入れない", () => {
    const r: any = fulfillmentAging([
      { unique_key: "A", status: "ordered", ordered_at: "2026-12-01" },
      { unique_key: "B", status: "mystery", ordered_at: "2026-12-01" },
    ] as any, new Date("2026-12-10T00:00:00+09:00"));
    expect(r.unknown_status_orders).toBe(1);
  });
});
describe("693 監査ログ中間行改変", () => {
  it("中間行を書き換えるとhealthyでなく追記も止まる", async () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-"));
    const path = join(dir, "audit.log");
    process.env.BASE_MCP_AUDIT_LOG = path;
    try {
      for (let i = 0; i < 3; i++)
        await defaultAuditLog({ ts: new Date().toISOString(), tool: "delete_item", group: "delete", target_id: String(i), result: "executed" } as any);
      expect(auditFileHealthy(path)).toBe(true);
      const lines = readFileSync(path, "utf8").trim().split("\n");
      const row = JSON.parse(lines[1]); row.target_id = "999"; lines[1] = JSON.stringify(row);
      writeFileSync(path, lines.join("\n") + "\n");
      expect(auditFileHealthy(path)).toBe(false);
      expect(() => defaultAuditLog({ ts: new Date().toISOString(), tool: "delete_item", group: "delete", target_id: "x", result: "executed" } as any)).toThrow();
    } finally { delete process.env.BASE_MCP_AUDIT_LOG; }
  });
});
describe("694 墓標が容量圧迫で消えない", () => {
  it("501件のdry-runでも墓標が残る", () => {
    const s = new PreviewBindingStore(500, 600_000, () => 1000);
    s.set("k", "h"); s.tombstone("k");
    for (let i = 0; i < 501; i++) s.set(`x${i}`, "h");
    expect(s.take("k").status).toBe("tombstone");
  });
});
describe("695/696 PII", () => {
  it("連続16/15桁・Amex形式を伏せる", () => {
    expect(scrubPiiText("4111111111111111")).not.toContain("4111");
    expect(scrubPiiText("378282246310005")).not.toContain("3782");
    expect(scrubPiiText("3782 822463 10005")).not.toContain("822463");
  });
  it("平坦化キー・日本語キー・緊急連絡先を伏せる", () => {
    const r: any = maskPiiDeep({ "shipping/name": "山田太郎", "お届け先": "山田太郎 東京都", "郵便": "100-0001", telephone_no: "09012345678", emergency_contact: "山田花子" });
    const s = JSON.stringify(r);
    expect(s).not.toContain("山田太郎");
    expect(s).not.toContain("100-0001");
    expect(s).not.toContain("09012345678");
    expect(s).not.toContain("山田花子");
    expect(JSON.stringify(maskPersonalInfo({ "shipping.name": "山田太郎" }))).not.toContain("山田太郎");
  });
});
describe("698/699 Webhook受信", () => {
  it("secretなしでは起動しない", () => {
    expect(() => startWebhookReceiver({ port: 0 })).toThrow();
  });
  it("キャッシュ容量は実バイト数", () => {
    const c = new WebhookEventCache(100, 200);
    c.add({ type: "x", id: "1", receivedAt: "2026-12-01", payload: { v: "あ".repeat(50) } });
    expect(c.size).toBe(0); // 50字=150バイト超で上限200を超える
  });
});
describe("702 CSV identifier検証", () => {
  it("記号入り商品コードはエラー", () => {
    const r: any = validateItemCsv("name,price,identifier\nりんご,100,abc/def\n");
    expect(r.ok).toBe(false);
  });
});
