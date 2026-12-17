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
    images: [{ id: 501, url: "https://example.invalid/a.png" }],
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
    amounts: { subtotal: 3000, shipping_fee: 500, total: 3500, coupon_discount: { amount: 500 }, coin_discount: { amount: 0 } }, via: "default", referrer: { site_domain: "example.jp" },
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
    amounts: { subtotal: 800, shipping_fee: 0, total: 800, coupon_discount: { amount: 0 }, coin_discount: { amount: 0 } }, via: "default", referrer: null,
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

export const mockOrderDetails: Record<string, unknown> = {
  ORDER001: { ...mockOrders[0], lines: [{ id: 1, item_id: 101, title: "アクリルスタンド", price: 1500, amount: 2, total: 3000, status: "ordered" }] },
  ORDER002: { ...mockOrders[1], lines: [{ id: 2, item_id: 102, title: "同人誌 新刊", price: 800, amount: 1, total: 800, status: "dispatched" }] },
  ORDER003: { ...mockOrders[2], lines: [{ id: 3, item_id: 101, title: "アクリルスタンド", price: 1500, amount: 1, total: 1500, status: "cancelled" }] },
  ORDER204: { ...mockOrders[0], unique_key: "ORDER204", lines: [{ id: 1, item_id: 101, title: "アクリルスタンド", price: 1500, amount: 2, total: 3000, status: "ordered" }] },
};

export interface MockCall {
  method: string;
  url: string;
  authorization: string | null;
  body: unknown;
}

/** URLパスに応じてモックレスポンスを返す fetch。呼び出し履歴を記録する。 */
export function createMockFetch(calls: MockCall[] = []): typeof fetch {
  let fileSeq = 0;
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
      if (params.get("visible") === "true") items = items.filter((i) => i.visible);
      if (params.get("visible") === "false") items = items.filter((i) => !i.visible);
      const offset = Number(params.get("offset") ?? 0);
      const limit = Number(params.get("limit") ?? 20);
      return json(items.slice(offset, offset + limit));
    }
    if (path === "/api/files" && method === "POST") {
      fileSeq++;
      return json({ file_id: fileSeq === 1 ? "file-abc" : `file-abc-${fileSeq}`, file_expires_at: "2026-12-13T00:00:00Z", upload_url: "https://upload.example.invalid/", upload_fields: { key: "k" }, upload_expires_at: "2026-12-13T00:00:00Z", max_bytes: 10485760 });
    }
    const varEdit = path.match(/^\/api\/items\/(\d+)\/variations\/(\d+)$/);
    if (varEdit && method === "POST") return json({ variation_id: Number(varEdit[2]) });
    if (varEdit && method === "DELETE") return new Response(null, { status: 204 });
    const imgEdit = path.match(/^\/api\/items\/(\d+)\/images\/(\d+)$/);
    if (imgEdit && method === "DELETE") return new Response(null, { status: 204 });
    const visMatch = path.match(/^\/api\/items\/(\d+)\/visibility$/);
    if (visMatch && method === "PUT") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json({ visible: body.visible });
    }
    const subMatch = path.match(/^\/api\/items\/(\d+)\/(images|variations)$/);
    if (subMatch && method === "POST" && subMatch[2] === "variations") return json({ variation_id: 1003 }, 201);
    if (subMatch && method === "POST" && subMatch[2] === "images") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      // 部分成功テスト用: file-fail は未送信ファイルとして400を返す。
      if (body.file_id === "file-fail") return json({ type: "/errors/bad-request", title: "Bad Request", detail: "file not uploaded" }, 400);
      return json({ id: 501, url: "https://example.invalid/a.png", scaled_url: "https://example.invalid/a640.png", square_url: "https://example.invalid/a900.png" }, 201);
    }
    if (subMatch && method === "PUT") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      if (subMatch[2] === "images") return json({ images: ((body.image_ids as number[]) ?? []).map((id) => ({ id, url: "https://example.invalid/a.png", scaled_url: "https://example.invalid/a640.png", square_url: "https://example.invalid/a900.png" })) });
      return new Response(null, { status: 204 });
    }
    const listOrder = path.match(/^\/api\/(items|item_categories)\/(\d+)\/list_order$/);
    if (listOrder && method === "PUT") return new Response(null, { status: 204 });
    const catItem = path.match(/^\/api\/item_categories\/(\d+)\/items\/(\d+)$/);
    if (catItem && method === "PUT") return new Response(null, { status: 204 });
    if (catItem && method === "DELETE") return new Response(null, { status: 204 });
    if (subMatch && method === "GET") {
      const item = mockItems.find((i) => i.id === Number(subMatch[1]));
      if (!item) return json({ type: "/errors/not-found", title: "Not Found" }, 404);
      return json(subMatch[2] === "images" ? item.images : item.variations);
    }
    const stockMatch = path.match(/^\/api\/items\/(\d+)\/stock$/);
    if (stockMatch && method === "PUT") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json(body);
    }
    const itemMatch = path.match(/^\/api\/items\/(\d+)$/);
    if (itemMatch && method === "DELETE") return new Response(null, { status: 204 });
    if (itemMatch && method === "POST") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json({ item_id: Number(itemMatch[1]), ...body });
    }
    if (itemMatch) {
      const item = mockItems.find((i) => i.id === Number(itemMatch[1]));
      return item ? json(item) : json({ type: "/errors/not-found", title: "Not Found" }, 404);
    }
    if (path === "/api/item_categories" && method === "POST") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json({ id: 99, ...body });
    }
    if (path === "/api/item_categories") return json(mockCategories);
    const catMatch = path.match(/^\/api\/item_categories\/(\d+)$/);
    if (catMatch && method === "DELETE") return new Response(null, { status: 204 });
    if (catMatch && method === "POST") return new Response(null, { status: 204 });
    if (catMatch) {
      const cat = mockCategories.find((c) => c.id === Number(catMatch[1]));
      return cat ? json(cat) : json({ type: "/errors/not-found", title: "Not Found" }, 404);
    }
    if (path === "/api/delivery_companies") return json([{ id: 1, name: "テスト配送" }]);
    const memoMatch = path.match(/^\/api\/orders\/([^/]+)\/shop_memo$/);
    if (memoMatch && method === "PUT") {
      const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
      return json({ text: body.text ?? "" });
    }
    const orderAction = path.match(/^\/api\/orders\/([^/]+)\/(dispatch|cancel|customer|shipping|delivery)$/);
    if (orderAction && (method === "POST" || method === "PUT")) {
      const key = decodeURIComponent(orderAction[1]);
      if (key === "ORDER204") return new Response(null, { status: 204 });
      const detail = mockOrderDetails[key] as Record<string, unknown> | undefined;
      if (!detail) return json({ type: "/errors/not-found", title: "Not Found" }, 404);
      const status = orderAction[2] === "dispatch" ? "dispatched" : orderAction[2] === "cancel" ? "cancelled" : detail.status;
      return json({ ...detail, status });
    }
    const orderMatch = path.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch && method === "PUT") {
      const detail = mockOrderDetails[decodeURIComponent(orderMatch[1])];
      return detail ? json(detail) : json({ type: "/errors/not-found", title: "Not Found" }, 404);
    }
    if (orderMatch && method === "GET") {
      const detail = mockOrderDetails[decodeURIComponent(orderMatch[1])];
      return detail ? json(detail) : json({ type: "/errors/not-found", title: "Not Found" }, 404);
    }
    if (path === "/api/orders/search") {
      return json({
        orders: mockOrders,
        pagination: { page: 1, limit: 200, total_count: mockOrders.length, total_pages: 1, has_next: false, has_previous: false },
      });
    }
    return json({ type: "/errors/not-found", title: "Not Found" }, 404);
  }) as typeof fetch;
}
