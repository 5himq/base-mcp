/** 判定121（候補1825）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const root = new URL("..", import.meta.url).pathname;
describe("判定121", () => {
  it("1825 keywordsに「在庫」単独がありpackage/manifestで一致し検査対象", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const mf = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
    expect(pkg.keywords).toContain("在庫");
    expect(mf.keywords).toEqual(pkg.keywords);
    expect(readFileSync(join(root, "scripts/check-docs.mjs"), "utf8")).toContain('"在庫管理", "在庫"');
  });
});
