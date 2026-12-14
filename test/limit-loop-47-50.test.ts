/**
 * 限界ループ候補 #47〜#50 のモックテスト。実APIには一切接続しない。
 * #47 Resources／Elicitation、#48 スナップショット＆undo、
 * #49 --mockモード、#50 マルチショッププロファイル。
 */
import { describe, it, expect, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { createMockClient, isMockMode, MOCK_SHOP_NAME } from "../src/mock.js";
import { parseShopProfiles, describeShopProfiles } from "../src/profiles.js";
import { createMockFetch, type MockCall } from "./mock.js";

const ENV_KEYS = [
  "BASE_MCP_ENABLE_WRITE", "BASE_MCP_ENABLE_DELETE", "BASE_MCP_ENABLE_PUBLISH",
  "BASE_MCP_ENABLE_DISPATCH_CANCEL", "BASE_MCP_PROFILES", "BASE_MCP_SHOPS",
  "BASE_MCP_TOKEN_SUB", "BASE_MCP_DISABLE_ELICITATION", "BASE_MCP_MOCK",
];
const savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of ENV_KEYS) {
    const v = savedEnv.get(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function mockBaseClient(calls: MockCall[] = [], token = "test-token") {
  return new BaseClient({
    token, baseUrl: "https://mock.invalid",
    fetchFn: createMockFetch(calls), minIntervalMs: 0, sleepFn: async () => {},
  });
}

async function connect(server: ReturnType<typeof createServer>, client?: Client) {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const mcp = client ?? new Client({ name: "test-client", version: "0.0.0" });
  await mcp.connect(ct);
  return mcp;
}

async function callTool(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await mcp.callTool({ name, arguments: args });
  const text = (res.content as Array<{ type: string; text: string }>)[0].text;
  return { isError: res.isError ?? false, text, data: res.isError ? null : JSON.parse(text) };
}

describe("#47 MCP Resources", () => {
  it("ショップ・商品・カテゴリ・商品詳細テンプレートを読み取り専用で公開し、個人情報を含めない", async () => {
    const mcp = await connect(createServer(mockBaseClient()));
    const { resources } = await mcp.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual(["base://categories", "base://items", "base://shop"]);
    const { resourceTemplates } = await mcp.listResourceTemplates();
    expect(resourceTemplates.map((r) => r.uriTemplate)).toContain("base://items/{item_id}");

    const shop = await mcp.readResource({ uri: "base://shop" });
    const shopText = (shop.contents[0] as { text: string }).text;
    expect(JSON.parse(shopText).shop.name).toBe("テストショップ");
    expect(shopText).not.toContain("owner@example.jp"); // アカウントのメールは含めない

    const items = await mcp.readResource({ uri: "base://items" });
    expect(JSON.parse((items.contents[0] as { text: string }).text).items).toHaveLength(3);

    const categories = await mcp.readResource({ uri: "base://categories" });
    expect(JSON.parse((categories.contents[0] as { text: string }).text).categories).toHaveLength(2);

    const item = await mcp.readResource({ uri: "base://items/101" });
    expect(JSON.parse((item.contents[0] as { text: string }).text).item.name).toBe("アクリルスタンド");
  });
});

describe("#47 Elicitation（危険操作の実行直前確認）", () => {
  async function elicitationClient(handler: (params: { message: string }) => unknown) {
    const calls: MockCall[] = [];
    const seen: string[] = [];
    const client = new Client(
      { name: "elicit-test", version: "0.0.0" },
      { capabilities: { elicitation: {} } },
    );
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      seen.push(req.params.message);
      return handler(req.params as { message: string }) as never;
    });
    const mcp = await connect(createServer(mockBaseClient(calls), { auditLog: () => {} }), client);
    return { mcp, calls, seen };
  }

  it("対応クライアントでは対象ID再入力の承認後にだけ実行する", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_DELETE = "1";
    const { mcp, calls, seen } = await elicitationClient(() => ({
      action: "accept", content: { confirm_target_id: "101", acknowledged: true },
    }));
    const { data } = await callTool(mcp, "delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(seen[0]).toContain("delete_item");
    expect(seen[0]).toContain("undo不可");
    expect(data.executed).toBe(true);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("拒否・不一致では実行しない", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_DELETE = "1";
    const declined = await elicitationClient(() => ({ action: "decline" }));
    const r1 = await callTool(declined.mcp, "delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(r1.data.executed).toBe(false);
    expect(r1.data.blocked_reason).toContain("Elicitation");
    expect(declined.calls.some((c) => c.method === "DELETE")).toBe(false);

    const mismatch = await elicitationClient(() => ({
      action: "accept", content: { confirm_target_id: "999", acknowledged: true },
    }));
    const r2 = await callTool(mismatch.mcp, "delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(r2.data.executed).toBe(false);
    expect(mismatch.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("非対応クライアントでは従来のconfirm_target_idのみで実行できる（後方互換）", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_DELETE = "1";
    const calls: MockCall[] = [];
    const mcp = await connect(createServer(mockBaseClient(calls), { auditLog: () => {} }));
    const { data } = await callTool(mcp, "delete_item", { item_id: 102, confirm: true, confirm_target_id: "102" });
    expect(data.executed).toBe(true);
  });
});

describe("#48 書き込み前スナップショット＆undo", () => {
  it("update_item は価格変更前の値と undo 手順を返し、セール割引が戻らない注意を含む", async () => {
    const mcp = await connect(createServer(mockBaseClient()));
    const dry = await callTool(mcp, "update_item", { item_id: 101, price: 2000 });
    expect(dry.data.snapshot.before.price).toBe(1500);
    expect(dry.data.snapshot.undo_tool_call).toEqual({ tool: "update_item", arguments: { item_id: 101, price: 1500 } });

    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const { data } = await callTool(mcp, "update_item", { item_id: 101, price: 2000, confirm: true });
    expect(data.snapshot.before.price).toBe(1500);
    expect(data.snapshot.undoable).toBe(true);
    expect(data.undo_instructions.join(" ")).toContain("セール割引は復元されません");
  });

  it("update_stock（種類別）と bulk_update_stock は変更前在庫を返す", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const mcp = await connect(createServer(mockBaseClient()));
    const { data } = await callTool(mcp, "update_stock", { item_id: 101, variation_id: 1002, count: 10, confirm: true });
    expect(data.snapshot.before).toMatchObject({ item_id: 101, variation_id: 1002, stock: 3 });
    expect(data.snapshot.undo_tool_call.arguments).toEqual({ item_id: 101, count: 3, variation_id: 1002 });

    const bulk = await callTool(mcp, "bulk_update_stock", {
      entries: [{ item_id: 102, count: 9 }, { item_id: 103, count: 1 }], confirm: true,
    });
    expect(bulk.data.results[0].snapshot.before.stock).toBe(50);
    expect(bulk.data.results[1].snapshot.before.stock).toBe(2);
  });

  it("削除・キャンセルは undo不可と明記し、公開切替は undo可と明記する", async () => {
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    process.env.BASE_MCP_ENABLE_DELETE = "1";
    process.env.BASE_MCP_ENABLE_DISPATCH_CANCEL = "1";
    process.env.BASE_MCP_ENABLE_PUBLISH = "1";
    const mcp = await connect(createServer(mockBaseClient(), { auditLog: () => {} }));

    const del = await callTool(mcp, "delete_item", { item_id: 101, confirm: true, confirm_target_id: "101" });
    expect(del.data.snapshot.undoable).toBe(false);
    expect(del.data.undo_instructions.join(" ")).toContain("undo不可");
    expect(del.data.snapshot.before.title).toBe("アクリルスタンド");

    const cancelPreview = await callTool(mcp, "cancel_order", { unique_key: "ORDER001", order_line_ids: [1] });
    expect(cancelPreview.data.snapshot.undoable).toBe(false);
    expect(cancelPreview.data.undo_instructions.join(" ")).toContain("undo不可");
    expect(JSON.stringify(cancelPreview.data.snapshot)).not.toContain("taro@example.com");

    const vis = await callTool(mcp, "set_item_visibility", { item_id: 103, visible: true, confirm: true, confirm_target_id: "103" });
    expect(vis.data.snapshot.undoable).toBe(true);
    expect(vis.data.snapshot.before.visible).toBe(false);
  });
});

describe("#49 --mockモード", () => {
  it("起動引数と環境変数で判定できる", () => {
    expect(isMockMode(["--mock"], {})).toBe(true);
    expect(isMockMode([], { BASE_MCP_MOCK: "1" })).toBe(true);
    expect(isMockMode([], {})).toBe(false);
  });

  it("トークンなしでモック応答を返し、モックであることを明示し、書き込みゲートを維持する", async () => {
    const mcp = await connect(createServer(createMockClient(), { mock: true }));
    const shop = await callTool(mcp, "get_shop");
    expect(shop.data.shop.name).toBe(MOCK_SHOP_NAME);

    const orders = await callTool(mcp, "search_orders");
    expect(orders.text).not.toContain("mock@example.invalid"); // マスキング維持
    expect(orders.data.orders[0].customer.mail_address).toBe("m***@example.invalid");

    const profiles = await callTool(mcp, "list_shop_profiles");
    expect(profiles.data.mock_mode).toBe(true);

    delete process.env.BASE_MCP_ENABLE_WRITE;
    const blocked = await callTool(mcp, "update_stock", { item_id: 102, count: 1, confirm: true });
    expect(blocked.isError).toBe(true); // モックでもゲートは維持
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const executed = await callTool(mcp, "update_stock", { item_id: 102, count: 1, confirm: true });
    expect(executed.data.result.mock).toBe(true);
    expect(executed.data.snapshot.before.stock).toBe(50);
  });

  it("実際に --mock で起動して stdio で応答する（トークン環境変数なし）", async () => {
    const env = { ...process.env };
    delete env.BASE_ACCESS_TOKEN;
    const child = spawn(process.execPath, ["dist/index.js", "--mock"], { // #94: dist起動（pretestでbuild済み）
      cwd: new URL("..", import.meta.url).pathname, env, stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      const lines: string[] = [];
      let stderr = "";
      child.stderr.on("data", (d) => { stderr += String(d); });
      const done = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout. stderr=${stderr} stdout=${lines.join("\n")}`)), 20_000);
        child.stdout.on("data", (d) => {
          for (const line of String(d).split("\n").filter(Boolean)) {
            lines.push(line);
            try {
              const msg = JSON.parse(line) as { id?: number };
              if (msg.id === 2) { clearTimeout(timer); resolve(); }
            } catch { /* JSON-RPC以外は無視 */ }
          }
        });
      });
      const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`);
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "smoke", version: "0" } } });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_shop", arguments: {} } });
      await done;
      expect(lines.join("\n")).toContain("モックショップ");
      expect(stderr).toContain("モックモード");
    } finally {
      child.kill();
    }
  }, 15_000);
});

describe("#50 マルチショッププロファイル", () => {
  it("定義を解析し、トークン値は保持・表示しない", () => {
    const env = { BASE_MCP_PROFILES: "main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB", BASE_MCP_TOKEN_SUB: "secret-value" };
    expect(parseShopProfiles(env)).toEqual([
      { name: "main", tokenEnv: "BASE_ACCESS_TOKEN", source: "profiles" },
      { name: "sub", tokenEnv: "BASE_MCP_TOKEN_SUB", source: "profiles" },
    ]);
    const described = describeShopProfiles(env, "default");
    expect(JSON.stringify(described)).not.toContain("secret-value");
    expect(described.find((p) => p.name === "sub")?.token_present).toBe(true);
    // 既存 BASE_MCP_SHOPS 形式も読める
    expect(parseShopProfiles({ BASE_MCP_SHOPS: "a,b" }).map((p) => p.tokenEnv))
      .toEqual(["BASE_MCP_TOKEN_A", "BASE_MCP_TOKEN_B"]);
    expect(() => parseShopProfiles({ BASE_MCP_PROFILES: "main" })).toThrow("形式が正しくありません");
    expect(() => parseShopProfiles({ BASE_MCP_PROFILES: "a=BASE_MCP_TOKEN_X,a=BASE_MCP_TOKEN_Y" })).toThrow("重複");
  });

  it("一覧・切替（dry-run既定）と、書き込み時の confirm_profile 必須化が働く", async () => {
    process.env.BASE_MCP_PROFILES = "sub=BASE_MCP_TOKEN_SUB";
    process.env.BASE_MCP_TOKEN_SUB = "sub-secret-token";
    process.env.BASE_MCP_ENABLE_WRITE = "1";
    const calls: MockCall[] = [];
    const factory = (token: string) => mockBaseClient(calls, token);
    const mcp = await connect(createServer(mockBaseClient(calls), { clientFactory: factory }));

    const list = await callTool(mcp, "list_shop_profiles");
    expect(list.data.active_profile).toBe("default");
    expect(list.text).not.toContain("sub-secret-token");
    expect(list.data.profiles.map((p: { name: string }) => p.name)).toEqual(["default", "sub"]);

    // confirm なしは切り替わらない
    const dry = await callTool(mcp, "switch_shop_profile", { profile: "sub" });
    expect(dry.data.dry_run).toBe(true);
    expect((await callTool(mcp, "list_shop_profiles")).data.active_profile).toBe("default");

    // プロファイル定義時は confirm_profile なし・不一致の書き込みを実行しない
    const noProfile = await callTool(mcp, "update_stock", { item_id: 102, count: 1, confirm: true });
    expect(noProfile.isError).toBe(true);
    expect(noProfile.text).toContain("confirm_profile");
    const wrongProfile = await callTool(mcp, "update_stock", { item_id: 102, count: 1, confirm: true, confirm_profile: "sub" });
    expect(wrongProfile.isError).toBe(true); // 現在は default

    const switched = await callTool(mcp, "switch_shop_profile", { profile: "sub", confirm: true });
    expect(switched.data.active_profile).toBe("sub");
    const okWrite = await callTool(mcp, "update_stock", { item_id: 102, count: 1, confirm: true, confirm_profile: "sub" });
    expect(okWrite.isError).toBe(false);
    // 書き込みが sub のトークンで送られている（対象ショップが切り替わっている）
    const put = calls.filter((c) => c.method === "PUT" && c.url.includes("/stock")).at(-1);
    expect(put?.authorization).toBe("Bearer sub-secret-token");

    // 未定義プロファイルはエラーで、現在地は変わらない
    const bad = await callTool(mcp, "switch_shop_profile", { profile: "nope", confirm: true });
    expect(bad.isError).toBe(true);
    expect((await callTool(mcp, "list_shop_profiles")).data.active_profile).toBe("sub");
  });

  it("multi_shop_summary が BASE_MCP_PROFILES 定義と整合する", async () => {
    process.env.BASE_MCP_PROFILES = "sub=BASE_MCP_TOKEN_SUB";
    process.env.BASE_MCP_TOKEN_SUB = "sub-secret-token";
    const mcp = await connect(createServer(mockBaseClient(), { clientFactory: (t) => mockBaseClient([], t) }));
    const { data } = await callTool(mcp, "multi_shop_summary");
    expect(data.shop_count).toBe(2); // #578 暗黙defaultも含む
    expect(data.shops.map((x:any)=>x.alias)).toContain("sub");
    expect(data.active_profile).toBe("default");
  });
});
