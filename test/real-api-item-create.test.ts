import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// 実測2026-12-14（検証ショップ・実トークン）: POST /api/items は
// type と item_tax_type が必須で、stock / visible は未認識キーとして
// 400になる。作成経路は createItemViaApi に集約し、在庫は作成後に
// PUT /api/items/{id}/stock で設定する。
describe("実API商品作成スキーマ（2026-12-14実測）", () => {
  const server = readFileSync(new URL("../src/server.ts", import.meta.url), "utf8");

  it("作成は createItemViaApi 経由のみ", () => {
    const direct = server.match(/pinnedClient\(\)\.post\("\/api\/items"/g) ?? [];
    expect(direct.length).toBe(1); // createItemViaApi 内の1件だけ
    expect(server).toContain('type: "normal"');
    expect(server).toContain("item_tax_type");
  });

  it("stock/visible を作成ペイロードから外し、在庫は作成後に設定する", () => {
    expect(server).toContain("const { stock, visible: _visible, ...rest }");
    expect(server).toContain("/stock`, { count: stockCount }");
  });
});
