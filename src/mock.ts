/**
 * --mock モード（#49）: 実APIなし・トークン不要で試せるモック応答。
 *
 * - 起動: `base-mcp-jp --mock` または環境変数 BASE_MCP_MOCK=1
 * - 返るデータは全て架空のサンプルで、実ショップのデータではない。
 *   ショップ名にも「モック」と明示する。
 * - 書き込み系ツールのゲート（BASE_MCP_ENABLE_WRITE=1 と confirm=true、
 *   危険操作のグループ別フラグ等）はモックでもそのまま維持する。
 *   実行してもモック応答が返るだけで、実APIには一切接続しない。
 */
import { envFlag } from "./env.js";
import { BaseClient } from "./client.js";

export const MOCK_SHOP_NAME = "モックショップ（実データではありません）";

export function isMockMode(argv: string[], env: NodeJS.ProcessEnv): boolean {
  return argv.includes("--mock") || envFlag(env.BASE_MCP_MOCK);
}

const mockItems = [
  {
    type: "normal", id: 101, name: "モック商品A（アクリルスタンド）", detail: "モック用のサンプル商品です。",
    identifier: "MOCK-01", price: 1500, proper_price: null, stock: 3, visible: true,
    sales_status: "item_now_on_sale",
    variations: [
      { id: 1001, name: "A柄", stock: 0, identifier: null, barcode: null },
      { id: 1002, name: "B柄", stock: 3, identifier: null, barcode: null },
    ],
    categories: [{ id: 11, name: "モックカテゴリ", parent: null }],
    images: [{ id: 501, url: "https://example.invalid/mock.png" }], options: [],
  },
  {
    type: "normal", id: 102, name: "モック商品B（同人誌）", detail: "",
    identifier: null, price: 800, proper_price: null, stock: 50, visible: true,
    sales_status: "item_now_on_sale", variations: [], categories: [], images: [], options: [],
  },
  {
    type: "normal", id: 103, name: "モック商品C（非公開）", detail: "",
    identifier: null, price: 500, proper_price: null, stock: 2, visible: false,
    sales_status: "item_end_of_sale", variations: [], categories: [], images: [], options: [],
  },
];

const mockCategories = [
  { id: 11, name: "モックカテゴリ", parent: null },
  { id: 12, name: "モック書籍", parent: null },
];

const mockOrders = [
  {
    unique_key: "MOCKORDER001", status: "ordered", total: 3500, customer_id_hash: "mock-hash-1", dispatched_at: "2026-12-11T15:30:00Z", items: [{ item_id: 101, price: 1500, quantity: 2 }], ordered_at: "2026-12-10T15:30:00Z", item_count: 2,
    amounts: { subtotal: 3000, shipping_fee: 500, total: 3500, coupon_discount: { amount: 0 }, coin_discount: { amount: 0 } },
    via: "default", referrer: null, delivery: { dispatched_at: null }, payment: { method: "creditcard" },
    // 個人情報は架空値。マスキング動作の確認用。
    customer: {
      name: { first: "太郎", last: "モック", first_kana: null, last_kana: null },
      mail_address: "mock@example.invalid",
      address: { country: "Japan", zip_code: "100-0001", prefecture: "東京都", address: "モック区モック", address2: "1-1", tel: "090-0000-0000" },
    },
    remark: null,
    lines: [{ id: 1, item_id: 101, title: "モック商品A（アクリルスタンド）", price: 1500, amount: 2, total: 3000, status: "ordered" }],
  },
];

/** モック応答を返す fetch 実装。ネットワークには一切出ない。 */
export function createMockFetch(): typeof fetch {
  let fileSeq = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    const notFound = () => json({ type: "/errors/not-found", title: "Not Found (mock)" }, 404);

    if (path === "/api/user") {
      return json({ user: { id: 0, email: "mock@example.invalid" }, shop: { name: MOCK_SHOP_NAME, url: "https://example.invalid/mock-shop" } });
    }
    if (path === "/api/items" && method === "POST") {
      // 実測2026-12-14の実APIスキーマ再現: type/item_tax_type必須、stock/visibleは未認識キーで400、応答は{item_id}のみ。
      const errors: unknown[] = [];
      if (!["normal", "takeout", "subscription", "lottery"].includes(String(body.type)))
        errors.push({ detail: "Invalid discriminator value", pointer: "#/type" });
      if (!["standard", "reduced"].includes(String(body.item_tax_type)))
        errors.push({ detail: "Invalid option", pointer: "#/item_tax_type" });
      const unknown = Object.keys(body).filter((k) => k === "stock" || k === "visible");
      if (unknown.length) errors.push({ detail: `Unrecognized keys: ${unknown.join(", ")}`, pointer: "#" });
      if (errors.length) return json({ type: "/errors/items/invalid-body", title: "Request body validation failed", status: 400, errors }, 400);
      return json({ item_id: 999 }, 201);
    }
    if (path === "/api/items") {
      const params = new URL(url).searchParams;
      let items = mockItems;
      if (params.get("visible") === "true") items = items.filter((i) => i.visible===true); // #609
      if (params.get("visible") === "false") items = items.filter((i) => i.visible!==true);
      const offset = Number(params.get("offset") ?? 0);
      const limit = Number(params.get("limit") ?? 20);
      return json(items.slice(offset, offset + limit));
    }
    if (path === "/api/files" && method === "POST") {
      fileSeq++;
      return json({ file_id: `mock-file-${fileSeq}`, upload_url: "https://example.invalid/mock-upload", upload_fields: { key: "mock" }, max_bytes: 10485760, mock: true });
    }
    const sub = path.match(/^\/api\/items\/(\d+)\/(images|variations|stock|visibility|list_order)$/);
    if (sub) {
      const item = mockItems.find((i) => i.id === Number(sub[1]));
      if (method === "GET" && item) return json(sub[2] === "images" ? item.images : item.variations);
      if (method === "POST" && sub[2] === "variations") return json({ variation_id: 1003, mock: true }, 201);
      if (method === "POST" && sub[2] === "images") return json({ id: 502, url: "https://example.invalid/mock.png", mock: true }, 201);
      if (method === "PUT" && sub[2] === "stock") return json({ ...body, mock: true });
      if (method === "PUT" && sub[2] === "visibility") return json({ visible: body.visible, mock: true });
      if (method === "PUT") return new Response(null, { status: 204 });
      return notFound();
    }
    const subId = path.match(/^\/api\/items\/(\d+)\/(images|variations)\/(\d+)$/);
    if (subId) {
      if (method === "DELETE") return new Response(null, { status: 204 });
      if (method === "POST") return json({ variation_id: Number(subId[3]), mock: true });
      return notFound();
    }
    const itemMatch = path.match(/^\/api\/items\/(\d+)$/);
    if (itemMatch) {
      if (method === "DELETE") return new Response(null, { status: 204 });
      if (method === "POST") return json({ item_id: Number(itemMatch[1]), ...body, mock: true });
      const item = mockItems.find((i) => i.id === Number(itemMatch[1]));
      return item ? json(item) : notFound();
    }
    if (path === "/api/item_categories" && method === "POST") return json({ id: 99, ...body, mock: true });
    if (path === "/api/item_categories") return json(mockCategories);
    const catItem = path.match(/^\/api\/item_categories\/(\d+)\/items\/(\d+)$/);
    if (catItem && (method === "PUT" || method === "DELETE")) return new Response(null, { status: 204 });
    const catMatch = path.match(/^\/api\/item_categories\/(\d+)(\/list_order)?$/);
    if (catMatch) {
      if (method === "DELETE" || method === "PUT" || method === "POST") return new Response(null, { status: 204 });
      const cat = mockCategories.find((c) => c.id === Number(catMatch[1]));
      return cat ? json(cat) : notFound();
    }
    if (path === "/api/delivery_companies") return json([{ id: 1, name: "モック配送" }]);
    if (path === "/api/orders/search") {
      return json({ orders: mockOrders, pagination: { page: 1, limit: 200, total_count: mockOrders.length, total_pages: 1, has_next: false, has_previous: false } });
    }
    const memo = path.match(/^\/api\/orders\/([^/]+)\/shop_memo$/);
    if (memo && method === "PUT") return json({ text: body.text ?? "", mock: true });
    const orderAction = path.match(/^\/api\/orders\/([^/]+)\/(dispatch|cancel|customer|shipping|delivery)$/);
    if (orderAction && (method === "POST" || method === "PUT")) {
      const order = mockOrders.find((o) => o.unique_key === decodeURIComponent(orderAction[1]));
      if (!order) return notFound();
      const status = orderAction[2] === "dispatch" ? "dispatched" : orderAction[2] === "cancel" ? "cancelled" : order.status;
      return json({ ...order, status, mock: true });
    }
    const orderMatch = path.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch) {
      const order = mockOrders.find((o) => o.unique_key === decodeURIComponent(orderMatch[1]));
      if (!order) return notFound();
      return json(method === "PUT" ? { ...order, mock: true } : order);
    }
    return notFound();
  }) as typeof fetch;
}

/** トークン不要のモッククライアント。ダミートークンは実在しない値。 */
export function createMockClient(): BaseClient {
  return new BaseClient({
    token: "mock-token-not-a-real-credential",
    baseUrl: "https://mock.invalid",
    fetchFn: createMockFetch(),
    minIntervalMs: 0,
    sleepFn: async () => {},
  });
}
