import { describe, it, expect } from "vitest";
import { BaseClient } from "../src/client.js";
describe("点検B: リダイレクト追随防止", () => {
  it("API fetchはredirect:manualで、302はエラーになる", async () => {
    let seen: RequestInit | undefined;
    const client = new BaseClient({
      token: "dummy", baseUrl: "https://mock.invalid", minIntervalMs: 0, sleepFn: async () => {},
      fetchFn: (async (_u: string, init: RequestInit) => { seen = init;
        return new Response(null, { status: 302, headers: { Location: "https://evil.invalid/" } }); }) as typeof fetch,
    });
    await expect(client.get("/api/user")).rejects.toThrow(/302/);
    expect(seen?.redirect).toBe("manual");
  });
});
