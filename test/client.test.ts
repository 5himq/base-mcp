import { describe, it, expect } from "vitest";
import { BaseClient, BaseApiError } from "../src/client.js";
import { maskPersonalInfo } from "../src/masking.js";
import { summarizeSales, findLowStock, jstDate } from "../src/analysis.js";

describe("BaseClient", () => {
  it("トークン未設定なら日本語エラーで起動を止める", () => {
    const saved = process.env.BASE_ACCESS_TOKEN;
    delete process.env.BASE_ACCESS_TOKEN;
    try {
      expect(() => new BaseClient({ fetchFn: fetch })).toThrow(/BASE_ACCESS_TOKEN/);
    } finally {
      if (saved !== undefined) process.env.BASE_ACCESS_TOKEN = saved;
    }
  });

  it("401 はトークン期限切れの案内になる（トークン値は含まない）", async () => {
    const client = new BaseClient({
      token: "secret-value-must-not-leak",
      baseUrl: "https://mock.invalid",
      minIntervalMs: 0,
      sleepFn: async () => {},
      fetchFn: (async () =>
        new Response(JSON.stringify({ type: "/errors/auth/unauthenticated", title: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/problem+json" },
        })) as typeof fetch,
    });
    await expect(client.get("/api/user")).rejects.toThrow(/有効期限/);
    await expect(client.get("/api/user")).rejects.not.toThrow(/secret-value-must-not-leak/);
  });

  it("429 は Retry-After を尊重して再試行する", async () => {
    let count = 0;
    const waits: number[] = [];
    const client = new BaseClient({
      token: "t",
      baseUrl: "https://mock.invalid",
      minIntervalMs: 0,
      sleepFn: async (ms) => {
        waits.push(ms);
      },
      fetchFn: (async () => {
        count++;
        if (count === 1) {
          return new Response(JSON.stringify({ type: "/errors/rate-limit" }), {
            status: 429,
            headers: { "Retry-After": "2", "Content-Type": "application/problem+json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });
    await expect(client.get("/api/user")).resolves.toEqual({ ok: true });
    expect(count).toBe(2);
    expect(waits).toContain(2000);
  });

  it("403 はスコープ不足の案内になる", async () => {
    const client = new BaseClient({
      token: "t",
      baseUrl: "https://mock.invalid",
      minIntervalMs: 0,
      sleepFn: async () => {},
      fetchFn: (async () =>
        new Response(JSON.stringify({ type: "/errors/auth/forbidden" }), { status: 403 })) as typeof fetch,
    });
    const e = await client.get("/api/items").catch((x) => x);
    expect(e).toBeInstanceOf(BaseApiError);
    expect(e.message).toContain("スコープ");
  });
});

describe("maskPersonalInfo", () => {
  it("元のオブジェクトを変更しない", () => {
    const original = { customer: { mail_address: "a@example.com", name: { last: "山田" } } };
    const masked = maskPersonalInfo(original);
    expect(original.customer.mail_address).toBe("a@example.com");
    expect(masked.customer.mail_address).toBe("a***@example.com");
    expect(masked.customer.name.last).toBe("山***");
  });
});

describe("analysis", () => {
  it("jstDate は UTC→JST の日付境界を正しく変換する", () => {
    expect(jstDate("2026-12-10T14:59:59Z")).toBe("2026-12-10");
    expect(jstDate("2026-12-10T15:00:00Z")).toBe("2026-12-11");
  });

  it("summarizeSales は空配列でも壊れない", () => {
    const s = summarizeSales([]);
    expect(s.order_count).toBe(0);
    expect(s.average_order_value).toBe(0);
  });

  it("findLowStock は種類なし商品の本体在庫を見る", () => {
    const low = findLowStock([{ id: 1, name: "本", stock: 0, variations: [] }], 5);
    expect(low).toEqual([{ item_id: 1, item_name: "本", variation_name: null, stock: 0, visible: null }]); // #477 不明はnull
  });
});
