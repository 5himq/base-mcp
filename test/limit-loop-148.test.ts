/** 判定148 文書ゲート強化の回帰テスト（候補1856・1857）。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("判定148 check-docs ゲート強化", () => {
  it("1856 VALUE_FLAGS 全件に対応 case と setup-guide 記載がある", () => {
    const cliTs = read("src/cli.ts");
    const decl = cliTs.match(/const VALUE_FLAGS = \[([^\]]*)\]/)?.[1] ?? "";
    const valueFlags = [...decl.matchAll(/"(--[a-z-]+)"/g)].map((m) => m[1]);
    expect(valueFlags.length).toBeGreaterThan(0);
    const setup = read("docs/setup-guide.md");
    for (const flag of valueFlags) {
      expect(cliTs).toContain(`case "${flag}":`);
      expect(setup).toContain(flag);
    }
    // ゲート自体が VALUE_FLAGS を走査していること（case のみ走査への退行防止）
    expect(read("scripts/check-docs.mjs")).toContain("VALUE_FLAGS照合");
  });

  it("1857 readonly 解除の誤記が文書に無く、CLI優先が明記されている", () => {
    const misleading =
      /BASE_MCP_READONLY\s*=\s*(?:0|false)[^。\n]{0,40}(?:書き込み可能|書き込みが有効|読み取り専用(?:を|が)解除|解除(?:でき|され)ます)/;
    for (const f of ["README.md", "README.en.md", "llms.txt", "docs/setup-guide.md"])
      expect(misleading.test(read(f)), f).toBe(false);
    expect(read("docs/setup-guide.md")).toContain(
      "CLIの明示指定は `BASE_MCP_READONLY` より優先",
    );
    expect(read("scripts/check-docs.mjs")).toContain("readonlyMisleading");
  });
});
