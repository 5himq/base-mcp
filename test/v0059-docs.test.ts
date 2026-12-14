/** 判定62 配布・文書候補991〜1006の回帰テスト（文書是正＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const runNode = (script: string, cwd: string) => {
  try {
    return { ok: true, out: execFileSync("node", [script], { cwd, encoding: "utf8", stdio: "pipe" }) };
  } catch (e: any) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定62 文書是正（991〜1006）", () => {
  it("991/992 全docsに非公式表記と末尾導線がある", () => {
    for (const f of readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"))) {
      const text = read(`docs/${f}`);
      expect(text, f).toContain("非公式");
      expect(text, f).toContain("BASE株式会社");
      if (f !== "README.md") expect(text, f).toMatch(/文書案内: \[docs索引\]\((README\.md|https:\/\/github\.com\/5himq\/base-mcp-jp\/blob\/main\/docs\/README\.md)\)/);
    }
  });

  it("993 書き込み上限は任意・未設定では上限なし", () => {
    expect(read("README.md")).toContain("未設定では上限なし");
    expect(read("README.en.md")).toContain("unset means no cap");
    expect(read("llms.txt")).toContain("未設定では上限なし");
    expect(read("docs/setup-guide.md")).toContain("未設定では上限なし");
  });

  it("994 Elicitation本人確認（対応クライアントのみ・無効化env）", () => {
    for (const f of ["README.md", "README.en.md", "llms.txt", "docs/design-dangerous-ops.md"]) {
      expect(read(f), f).toContain("Elicitation");
      expect(read(f), f).toContain("BASE_MCP_DISABLE_ELICITATION");
    }
  });

  it("995/996 setup-guide環境変数の具体値とprint-config形式差", () => {
    const setup = read("docs/setup-guide.md");
    expect(setup).toContain("1000〜1000000の整数、既定20000");
    expect(setup).toContain("正の整数でカンマ区切り");
    for (const f of ["README.md", "README.en.md", "llms.txt", "docs/setup-guide.md"]) {
      expect(read(f), f).toMatch(/codex[^\n]*(TOML|config_toml)/);
      expect(read(f), f).toContain("mcpServers");
    }
    expect(read("README.md")).not.toContain("設定JSONの生成は");
  });

  it("997/998 index書き込み明記とa11y/SEO要素", () => {
    const html = read("index.html");
    expect(html).toContain("書き込みもできますが、既定では無効");
    expect(html).toContain('class="skip-link" href="#main"');
    expect(html).toContain('lang="en" hreflang="en"');
    expect(html).toContain('name="twitter:image:alt"');
    expect(html).not.toMatch(/<link[^>]*hreflang="en"/);
  });

  it("999〜1001/1005/1006 表現是正", () => {
    const en = read("README.en.md");
    for (const bad of ["never missing a shipment", "**Safe by default**", "No OAuth app review"])
      expect(en).not.toContain(bad);
    expect(en).toContain("`readonly` 100");
    expect(read("docs/tools.md")).toContain("全体の倍率は `details_estimate_scale`");
    expect(read("docs/api-coverage.md")).toContain("代表ツールを1件示したもの");
    expect(read("README.md")).toContain("必要なのはBASEのショップ、MCPに対応したAI、Node.js 20以上");
    expect(read("docs/mcpb-and-mock.md")).not.toContain("全ツールを試せる");
  });

  it("1002〜1004 check-docsはリンク先欠落・日英パリティ崩れ・sitemap未来日付を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs62-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      expect(runNode(script, dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["GitHubリンク先欠落", "llms.txt", "main/docs/tools.md", "main/docs/tools-missing.md"],
        ["日英見出しパリティ", "README.en.md", "## License", "## License\n\n### Extra heading"],
        ["sitemap未来日付", "sitemap.xml", "<lastmod>", "<lastmod>2999-01-01</lastmod><lastmod>"],
        ["非公式表記欠落", "docs/webhook-receiver.md", "非公式ツールです", "ツールです"],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        const r = runNode(script, dir);
        expect(r.ok, `${label}の変異を検出できません: ${r.out}`).toBe(false);
        writeFileSync(join(dir, file), original);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});

describe("判定62 文書是正（987〜989）", () => {
  it("987 SECURITY.mdに非公式標準形・Elicitation・書き込み上限任意がある", () => {
    const s = read("SECURITY.md");
    expect(s).toContain("BASE株式会社の公式・提携・推奨を受けたものではありません");
    expect(s).toContain("Elicitation");
    expect(s).toContain("BASE_MCP_DISABLE_ELICITATION=1");
    expect(s).toContain("未設定では上限はありません");
  });
  it("988 server.jsonの全envにisSecret明示がある", () => {
    const d = JSON.parse(read("server.json"));
    for (const ev of d.packages[0].environmentVariables) expect(typeof ev.isSecret).toBe("boolean");
  });
  it("989 manifest keywordsがpackage.jsonと一致する", () => {
    expect(JSON.parse(read("manifest.json")).keywords).toEqual(JSON.parse(read("package.json")).keywords);
  });
});
