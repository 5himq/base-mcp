/** テスト用モックデータとモックfetch。実APIには一切接続しない。 */

export const mockUser = {
  user: { id: 1, email: "owner@example.jp" },
  shop: { name: "テストショップ", url: "https://testshop.base.shop" },
};

export const mockItems = [
  {
    type: "normal",
    id: 101,
    name: "アクリルスタンド",
    detail: "イベント頒布物",
    identifier: "ACRYL-01",
    price: 1500,
    proper_price: null,
    stock: 3,
    visible: true,
    sales_status: "item_now_on_sale",
    variations: [
      { id: 1001, name: "A柄", stock: 0, identifier: null, barcode: null },
      { id: 1002, name: "B柄", stock: 3, identifier: null, barcode: null },
    ],
    categories: [{ id: 11, name: "グッズ", parent: null }],
    images: [],
    options: [],
  },
  {
    type: "normal",
    id: 102,
    name: "同人誌 新刊",
    detail: "",
    identifier: null,
    price: 800,
    proper_price: null,
    stock: 50,
    visible: true,
    sales_status: "item_now_on_sale",
    variations: [],
    categories: [],
    images: [],
    options: [],
  },
  {
    type: "normal",
    id: 103,
    name: "旧グッズ（非公開）",
    detail: "",
    identifier: null,
    price: 500,
    proper_price: null,
    stock: 2,
    visible: false,
    sales_status: "item_end_of_sale",
    variations: [],
    categories: [],
    images: [],
    options: [],
  },
];

export const mockCategories = [
  { id: 11, name: "グッズ", parent: null },
  { id: 12, name: "書籍", parent: null },
];

export const mockOrders = [
  {
    unique_key: "ORDER001",
    status: "ordered",
    ordered_at: "2026-12-10T15:30:00Z", // JST 2026-12-11 00:30
    item_count: 2,
    amounts: { subtotal: 3000, shipping_fee: 500, total: 3500 },
    delivery: { dispatched_at: null },
    payment: { method: "creditcard" },
    customer: {
      name: { first: "太郎", last: "山田", first_kana: "タロウ", last_kana: "ヤマダ" },
      mail_address: "taro@example.com",
      address: {
        country: "Japan",
        zip_code: "100-0001",
        prefecture: "東京都",
        address: "千代田区千代田",
        address2: "1-1",
        tel: "090-1234-5678",
      },
    },
    remark: "ギフト包装希望",
  },
  {
    unique_key: "ORDER002",
    status: "dispatched",
    ordered_at: "2026-12-10T01:00:00Z", // JST 2026-12-10 10:00
    item_count: 1,
    amounts: { subtotal: 800, shipping_fee: 0, total: 800 },
    delivery: { dispatched_at: "2026-12-11T00:00:00Z" },
    payment: { method: "paypay" },
    customer: {
      name: { first: "花子", last: "佐藤", first_kana: null, last_kana: null },
      mail_address: "hanako@example.jp",
      address: {
        country: "Japan",
        zip_code: "530-0001",
        prefecture: "大阪府",
        address: "大阪市北区",
        address2: "2-2",
        tel: null,
      },
    },
    remark: null,
  },
  {
    unique_key: "ORDER003",
    status: "cancelled",
    ordered_at: "2026-12-09T01:00:00Z",
    item_count: 1,
    amounts: { subtotal: 1500, shipping_fee: 500, total: 2000 },
    delivery: { dispatched_at: null },
    payment: { method: "creditcard" },
    customer: {
      name: { first: "次郎", last: "鈴木", first_kana: null, last_kana: null },
      mail_address: "jiro@example.net",
      address: {
        country: "Japan",
        zip_code: "460-0001",
        prefecture: "愛知県",
        address: "名古屋市中区",
        address2: "3-3",
        tel: "080-9876-5432",
      },
    },
    remark: null,
  },
];

export interface MockCall {
  method: string;
  url: string;
  authorization: string | null;
  body: unknown;
}

/** URLパスに応じてモックレスポンスを返す fetch。呼び出し履歴を記録する。 */
export function createMockFetch(calls: MockCall[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      url,
      authorization: headers.get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const path = new URL(url).pathname;
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

    if (path === "/api/user") return json(mockUser);
    if (path === "/api/items" && method === "POST") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json({ id: 999, ...body, visible: false, variations: [], categories: [], images: [], options: [] }, 201);
    }
    if (path === "/api/items") {
      const params = new URL(url).searchParams;
      let items = mockItems;
      if (params.get("visible") === "true") items = items.filter((i) => i.visible);
      if (params.get("visible") === "false") items = items.filter((i) => !i.visible);
      const offset = Number(params.get("offset") ?? 0);
      const limit = Number(params.get("limit") ?? 20);
      return json(items.slice(offset, offset + limit));
    }
    const itemMatch = path.match(/^\/api\/items\/(\d+)$/);
    if (itemMatch) {
      const item = mockItems.find((i) => i.id === Number(itemMatch[1]));
      return item ? json(item) : json({ type: "/errors/not-found", title: "Not Found" }, 404);
    }
    if (path === "/api/item_categories") return json(mockCategories);
    if (path === "/api/orders/search") {
      return json({
        orders: mockOrders,
        pagination: { page: 1, limit: 200, total_count: mockOrders.length, total_pages: 1, has_next: false, has_previous: false },
      });
    }
    return json({ type: "/errors/not-found", title: "Not Found" }, 404);
  }) as typeof fetch;
}
