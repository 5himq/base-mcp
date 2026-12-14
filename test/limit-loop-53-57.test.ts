/**
 * 限界ループ候補 #53〜#57 のモックテスト。実APIには一切接続しない。
 * #53 ツールプロファイル／Read-Only、#54 PIIマスキング、#56 Webhook受信。
 * #55・#57 はドキュメント設計のためテスト対象外。
 */
import { describe, it, expect, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { resolveToolProfile, isToolAllowed } from "../src/tool-profiles.js";
import { maskPiiDeep, scrubPiiText } from "../src/pii.js";
import { startWebhookReceiver, WebhookEventCache, summarizeEvent } from "../src/webhook-receiver.js";
import { createMockFetch, type MockCall } from "./mock.js";

function mockBaseClient(calls: MockCall[] = []) {
  return new BaseClient({
    token: "test-token", baseUrl: "https://mock.invalid",
    fetchFn: createMockFetch(calls), minIntervalMs: 0, sleepFn: async () => {},
  });
}

async function toolNames(server: ReturnType<typeof createServer>): Promise<string[]> {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const mcp = new Client({ name: "test-client", version: "0.0.0" });
  await mcp.connect(ct);
  const { tools } = await mcp.listTools();
  return tools.map((t) => t.name);
}

describe("#53 ツールプロファイル解決", () => {
  it("CLI > 環境変数 > 既定の優先順位で解決する", () => {
    expect(resolveToolProfile([], {})).toEqual({ profile: "all", readonly: false });
    expect(resolveToolProfile([], { BASE_MCP_TOOL_PROFILE: "orders" }).profile).toBe("orders");
    expect(resolveToolProfile(["--profile=catalog"], { BASE_MCP_TOOL_PROFILE: "orders" }).profile).toBe("catalog");
    expect(resolveToolProfile(["--profile", "analytics"], {}).profile).toBe("analytics");
    expect(resolveToolProfile(["--readonly"], {}).readonly).toBe(true);
    expect(resolveToolProfile([], { BASE_MCP_READONLY: "1" }).readonly).toBe(true);
    expect(resolveToolProfile(["--profile=readonly"], {})).toEqual({ profile: "readonly", readonly: true });
  });
  it("未知のプロファイルは起動エラーにする", () => {
    expect(() => resolveToolProfile(["--profile=nope"], {})).toThrow(/未知のツールプロファイル/);
  });
  it("readonlyではreadOnlyHint以外を許可しない", () => {
    const sel = { profile: "all" as const, readonly: true };
    expect(isToolAllowed("list_items", sel, { readOnlyHint: true })).toBe(true);
    expect(isToolAllowed("update_stock", sel, {})).toBe(false);
    expect(isToolAllowed("notify_low_stock", sel, {})).toBe(false);
  });
});

describe("#53 プロファイル別のツール登録", () => {
  it("既定（all）は全ツールを登録する", async () => {
    const names = await toolNames(createServer(mockBaseClient()));
    expect(names.length).toBeGreaterThanOrEqual(61);
    expect(names).toContain("delete_item");
  });
  it("readonlyは書き込み・通知・店舗切替を登録しない", async () => {
    const names = await toolNames(createServer(mockBaseClient(), {
      toolProfile: { profile: "readonly", readonly: true },
    }));
    expect(names).toContain("list_items");
    expect(names).toContain("search_orders");
    for (const excluded of ["update_stock", "delete_item", "dispatch_order", "notify_low_stock", "switch_shop_profile", "create_item_draft"]) {
      expect(names).not.toContain(excluded);
    }
  });
  it("ordersプロファイルは注文系＋共通だけを登録する", async () => {
    const names = await toolNames(createServer(mockBaseClient(), {
      toolProfile: { profile: "orders", readonly: false },
    }));
    expect(names).toContain("search_orders");
    expect(names).toContain("dispatch_order");
    expect(names).toContain("setup_diagnosis");
    expect(names).not.toContain("delete_item");
    expect(names).not.toContain("best_sellers");
  });
  it("catalog＋readonlyの併用は商品系の読み取りだけになる", async () => {
    const names = await toolNames(createServer(mockBaseClient(), {
      toolProfile: { profile: "catalog", readonly: true },
    }));
    expect(names).toContain("list_items");
    expect(names).not.toContain("update_stock");
    expect(names).not.toContain("search_orders");
  });
});

describe("#54 PII自動マスキング", () => {
  it("キー拡張と自由文パターンを伏せ、商品名は伏せない", () => {
    const masked = maskPiiDeep({
      item: { name: "アクリルスタンド", price: 1000 },
      customer: { customer_name: "山田太郎", email: "taro@example.jp", phone: "090-1234-5678" },
      remark: "連絡先は taro@example.jp / 09012345678 / 〒231-0862 です",
    }) as Record<string, Record<string, unknown>>;
    expect(masked.item.name).toBe("アクリルスタンド");
    expect(masked.customer.customer_name).toBe("***");
    expect(masked.customer.email).toBe("***");
    expect(masked.customer.phone).toBe("***");
    expect(String(masked.remark)).not.toContain("taro@example.jp");
    expect(String(masked.remark)).not.toContain("09012345678");
    expect(String(masked.remark)).not.toContain("231-0862");
  });
  it("日付や価格らしい文字列は伏せない", () => {
    expect(scrubPiiText("2026-12-13 に 1000円")).toBe("2026-12-13 に 1000円");
  });
  it("maskPii有効時はツール出力全体が伏せられる", async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await createServer(mockBaseClient(), { maskPii: true }).connect(st);
    const mcp = new Client({ name: "test-client", version: "0.0.0" });
    await mcp.connect(ct);
    const res = await mcp.callTool({ name: "get_shop", arguments: {} });
    const text = (res.content as Array<{ text: string }>)[0].text;
    expect(text).not.toContain("@example");
  });
});

describe("#56 Webhook受信基盤", () => {
  let receiver: Awaited<ReturnType<typeof startWebhookReceiver>> | undefined;
  afterEach(async () => { await receiver?.close(); receiver = undefined; });

  it("受信・重複排除・状態キャッシュ・PII要約が働く", async () => {
    const seen: string[] = [];
    receiver = await startWebhookReceiver({ port: 0, allowUnauthenticated: true, onEvent: (e) => seen.push(e.type) });
    const base = `http://127.0.0.1:${receiver.port()}`;
    const payload = { type: "order.created", id: "evt-1", customer: { email: "a@example.jp", customer_name: "山田" } };
    const r1 = await fetch(`${base}/webhook`, { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } });
    expect((await r1.json()).duplicate).toBe(false);
    const r2 = await fetch(`${base}/webhook`, { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } });
    expect((await r2.json()).duplicate).toBe(true);
    expect(seen).toEqual(["order.created"]);
    const events = (await (await fetch(`${base}/events`)).json()).events;
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("a@example.jp");
    expect(JSON.stringify(events)).not.toContain("山田");
    const health = await (await fetch(`${base}/health`)).json();
    expect(health).toEqual({ ok: true }); // 判定74 healthは件数を返さない
  });

  it("署名必須時は不正署名を401で拒否する", async () => {
    receiver = await startWebhookReceiver({ port: 0, secret: "test-secret" });
    const base = `http://127.0.0.1:${receiver.port()}`;
    const body = JSON.stringify({ type: "item.updated", id: 7 });
    const bad = await fetch(`${base}/webhook`, { method: "POST", body, headers: { "content-type": "application/json", "x-signature": "deadbeef" } });
    expect(bad.status).toBe(401);
    const sig = createHmac("sha256", "test-secret").update(body).digest("hex");
    const good = await fetch(`${base}/webhook`, { method: "POST", body, headers: { "content-type": "application/json", "x-base-signature": `sha256=${sig}` } });
    expect(good.status).toBe(200);
  });

  it("キャッシュは上限で古いものから落とす", () => {
    const cache = new WebhookEventCache(2);
    for (let i = 1; i <= 3; i++) cache.add(summarizeEvent({ type: "t", id: i }));
    expect(cache.size).toBe(2);
    expect(cache.list().map((e) => e.id)).toEqual(["t:2", "t:3"]);
  });
});
