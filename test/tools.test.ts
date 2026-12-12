import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { createMockFetch, type MockCall } from "./mock.js";

const calls: MockCall[] = [];
let mcp: Client;

beforeAll(async () => {
  const baseClient = new BaseClient({
    token: "test-token-not-a-real-secret",
    baseUrl: "https://mock.invalid",
    fetchFn: createMockFetch(calls),
    minIntervalMs: 0,
    sleepFn: async () => {},
  });
  const server = createServer(baseClient);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  mcp = new Client({ name: "test-client", version: "0.0.0" });
  await mcp.connect(clientTransport);
});

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const res = await mcp.callTool({ name, arguments: args });
  const text = (res.content as Array<{ type: string; text: string }>)[0].text;
  return { isError: res.isError ?? false, text, data: res.isError ? null : JSON.parse(text) };
}

describe("ツール一覧", () => {
  it("読み取り専用7ツールが日本語説明付きで登録されている", async () => {
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["create_item_draft", "get_item", "get_shop", "list_categories", "list_items", "low_stock_items",
        "notify_low_stock", "sales_summary", "search_orders", "shop_insights"].sort(),
    );
    for (const t of tools) {
      expect(t.description).toMatch(/[ぁ-んァ-ヶ一-龠]/);
      if (!["notify_low_stock", "create_item_draft"].includes(t.name)) expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });
});

describe("get_shop", () => {
  it("ショップ情報を取得し、Bearer認証ヘッダーを送る", async () => {
    const { data } = await callTool("get_shop");
    expect(data.shop.name).toBe("テストショップ");
    const call = calls.find((c) => c.url.endsWith("/api/user"));
    expect(call?.authorization).toBe("Bearer test-token-not-a-real-secret");
  });
});

describe("list_items / get_item / list_categories", () => {
  it("商品一覧を取得できる", async () => {
    const { data } = await callTool("list_items");
    expect(data).toHaveLength(3);
  });

  it("visible=true で公開中のみに絞れる", async () => {
    const { data } = await callTool("list_items", { visible: true });
    expect(data).toHaveLength(2);
    expect(data.every((i: { visible: boolean }) => i.visible)).toBe(true);
  });

  it("商品詳細を取得できる", async () => {
    const { data } = await callTool("get_item", { item_id: 101 });
    expect(data.name).toBe("アクリルスタンド");
    expect(data.variations).toHaveLength(2);
  });

  it("存在しない商品は日本語エラーになる", async () => {
    const { isError, text } = await callTool("get_item", { item_id: 999 });
    expect(isError).toBe(true);
    expect(text).toContain("見つかりませんでした");
  });

  it("カテゴリ一覧を取得できる", async () => {
    const { data } = await callTool("list_categories");
    expect(data.map((c: { name: string }) => c.name)).toEqual(["グッズ", "書籍"]);
  });
});

describe("search_orders（マスキング）", () => {
  it("既定では注文者情報がマスキングされる", async () => {
    const { data, text } = await callTool("search_orders");
    const customer = data.orders[0].customer;
    expect(customer.mail_address).toBe("t***@example.com");
    expect(customer.name.last).toBe("山***");
    expect(customer.address.address).toBe("***");
    expect(customer.address.tel).toBe("***-****-5678");
    expect(text).not.toContain("taro@example.com");
    expect(text).not.toContain("千代田区千代田");
    expect(text).not.toContain("ギフト包装希望");
  });

  it("環境変数許可時のみそのまま返す", async () => {
    process.env.BASE_MCP_UNMASK = "1";
    const { data } = await callTool("search_orders", { include_personal_info: true });
    delete process.env.BASE_MCP_UNMASK;
    expect(data.orders[0].customer.mail_address).toBe("taro@example.com");
  });
});

describe("sales_summary（ローカル集計）", () => {
  it("売上・件数・未発送・日別（JST）を集計できる", async () => {
    const { data } = await callTool("sales_summary");
    const s = data.summary;
    expect(s.order_count).toBe(2); // キャンセル1件を除外
    expect(s.cancelled_count).toBe(1);
    expect(s.total_sales).toBe(4300);
    expect(s.subtotal_sales).toBe(3800);
    expect(s.average_order_value).toBe(2150);
    expect(s.total_items).toBe(3);
    expect(s.undispatched_count).toBe(1);
    expect(s.undispatched_keys).toEqual(["ORDER001"]);
    // ORDER001 は UTC 2026-12-10T15:30 → JST 2026-12-11
    expect(s.by_date["2026-12-11"]).toEqual({ sales: 3500, orders: 1 });
    expect(s.by_date["2026-12-10"]).toEqual({ sales: 800, orders: 1 });
    expect(s.by_payment_method).toEqual({ creditcard: 1, paypay: 1 });
  });
});

describe("low_stock_items（在庫僅少抽出）", () => {
  it("しきい値以下の商品・種類を抽出し、売り切れを数える", async () => {
    const { data } = await callTool("low_stock_items", { threshold: 5 });
    expect(data.scanned_items).toBe(3);
    // A柄0 / B柄3 / 旧グッズ2 の3件
    expect(data.low_stock_count).toBe(3);
    expect(data.sold_out_count).toBe(1);
    expect(data.items[0]).toMatchObject({ item_id: 101, variation_name: "A柄", stock: 0 });
  });

  it("include_hidden=false で非公開商品を除外できる", async () => {
    const { data } = await callTool("low_stock_items", { threshold: 5, include_hidden: false });
    expect(data.low_stock_count).toBe(2);
  });
});

describe("shop_insights（分析提案）", () => {
  it("改善提案を日本語で返す", async () => {
    const { data } = await callTool("shop_insights");
    expect(data.item_count).toBe(3);
    expect(data.hidden_count).toBe(1);
    expect(data.sales.undispatched_count).toBe(1);
    expect(data.recommendations.join(" ")).toContain("未発送");
  });
});

describe("create_item_draft（非公開固定）", () => {
  it("confirmなしはdry-runで作成しない", async () => {
    const before = calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).length;
    const { data } = await callTool("create_item_draft", { name: "新商品", price: 1200 });
    expect(data.dry_run).toBe(true);
    expect(data.payload.visible).toBe(false);
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).length).toBe(before);
  });
  it("書き込み無効時はconfirmでも作成しない", async () => {
    delete process.env.BASE_MCP_ENABLE_WRITE;
    const { isError, text } = await callTool("create_item_draft", { name: "新商品", price: 1200, confirm: true });
    expect(isError).toBe(true);
    expect(text).toContain("BASE_MCP_ENABLE_WRITE");
  });
  it("有効化時は非公開で作成する", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const { data } = await callTool("create_item_draft", { name: "新商品", price: 1200, stock: 5, confirm: true });
    delete process.env.BASE_MCP_ENABLE_WRITE;
    expect(data.created_visible).toBe(false);
    expect(data.item.visible).toBe(false);
    const call = calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/items")).at(-1);
    expect((call?.body as { visible: boolean }).visible).toBe(false);
  });
});

describe("compact（出力軽量化）", () => {
  it("list_items compactは重いフィールドを落とす", async () => {
    const { data, text } = await callTool("list_items", { compact: true });
    expect(data[0].detail).toBeUndefined();
    expect(data[0].variations).toBeUndefined();
    expect(data[0].variations_count).toBe(2);
    expect(text).not.toContain("\n  ");
  });
});
