/** 判定64 配布・文書候補1088〜1104の回帰テスト（文書是正＋check-docs/check-server-json変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const readJson = (rel: string) => JSON.parse(read(rel));
const runNode = (args: string[], cwd: string) => {
  try {
    return { ok: true, out: execFileSync("node", args, { cwd, encoding: "utf8", stdio: "pipe" }) };
  } catch (e: any) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定64 配布・文書（1088〜1104）", () => {
  it("1088/1090/1103 server.json必須条件の限定・日英併記・手動更新", () => {
    const sj = readJson("server.json");
    const envs = sj.packages[0].environmentVariables;
    const token = envs.find((e: any) => e.name === "BASE_ACCESS_TOKEN");
    expect(token.isRequired).toBe(true);
    expect(token.isSecret).toBe(true);
    expect(token.description).toContain("レジストリ経由の導入では必須");
    expect(token.description).toContain("例外は手動設定の場合のみ");
    expect(token.description).toContain("Exceptions apply to manual config only");
    expect(token.description).not.toContain("required to start unless");
    for (const e of envs) {
      expect(e.description, e.name).toMatch(/[぀-ヿ一-鿿]/);
      expect(e.description, e.name).toMatch(/[A-Za-z]{4,}/);
    }
    const arg = sj.packages[0].packageArguments[0];
    expect(arg.description).toContain("更新は手動で版数を上げてください");
    expect(arg.description).toContain("修正は最新版にのみ行います");
    expect(runNode([join(root, "scripts/check-server-json.mjs")], root).ok).toBe(true);
  });

  it("1089/1090/1103 manifestは.mcpb対応ホスト用に分離し日英併記・手動更新", () => {
    const mf = readJson("manifest.json");
    expect(mf.description.startsWith(".mcpb対応ホスト用パッケージです")).toBe(true);
    expect(mf.description).toContain("汎用導入はnpm版");
    expect(mf.description).toContain(".mcpb-capable hosts only");
    expect(mf.description).toContain("修正は最新版にのみ行います");
    expect(mf.user_config.base_access_token.description).toContain("必須・秘密情報");
    expect(mf.user_config.base_access_token.description).toContain("Required secret");
  });

  it("1091/1092 README日英は導入前にアプリ名を並べず冒頭で前提を明示する", () => {
    const known = ["Claude", "Cursor", "VS Code", "Codex", "Gemini", "Cline", "Windsurf",
      "claude-desktop", "cursor", "vscode", "codex", "gemini-cli", "cline", "windsurf"];
    for (const [f, heading] of [["README.md", "## 導入（前提と手順）"],
        ["README.en.md", "## Setup (prerequisites and steps)"]] as const) {
      const text = read(f);
      const before = text.split(heading)[0];
      for (const app of known) expect(before, `${f}:${app}`).not.toContain(app);
      expect(before).toContain("--print-config=<");
      expect(text.slice(text.indexOf(heading)))
        .toContain("claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic");
    }
    const jaHead = read("README.md").split("\n").slice(0, 100).join("\n");
    for (const needle of ["Node.js 20以上", "設定ファイルの編集", "Personal Access Tokenの発行と入力は必要です"])
      expect(jaHead).toContain(needle);
    expect(read("README.md")).not.toContain("導入（数分）");
    expect(read("README.en.md")).not.toContain("Setup (a few minutes)");
  });

  it("1093 主要2文書はtarball同梱でcheck-pack許可集合と一致する", () => {
    const pkg = readJson("package.json");
    expect(pkg.files).toContain("docs/tools.md");
    expect(pkg.files).toContain("docs/setup-guide.md");
    const cp = read("scripts/check-pack.mjs");
    expect(cp).toContain('"docs/tools.md", "docs/setup-guide.md"');
    expect(cp).toContain('"docs/README.md"'); // npm自動同梱の明示例外
    expect(read("README.md")).toContain("同梱版は導入した版と一致します");
  });

  it("1094 llms.txtに手書きJSON例がなく--print-configが正", () => {
    const llms = read("llms.txt");
    expect(llms).not.toContain('"mcpServers": {');
    expect(llms).not.toContain("```json");
    expect(llms).toContain("手書きJSONを正とせず");
    expect(llms).toContain("--print-config=<クライアント>");
  });

  it("1095 setup-guideに開発用BASE_API_REFERENCE_URLの別枠がある", () => {
    const setup = read("docs/setup-guide.md");
    expect(setup).toContain("## CLIフラグ・環境変数（全件・開発用含む）");
    expect(setup).toContain("開発用（通常の導入では不要）: `BASE_API_REFERENCE_URL`");
  });

  it("1096 prepublishOnlyはビルド1回で成果物を再利用する", () => {
    const scripts = readJson("package.json").scripts;
    expect(scripts.prepublishOnly).toContain("test:prebuilt");
    expect(scripts.prepublishOnly).toContain("verify:distribution:prebuilt");
    expect(scripts.prepublishOnly).not.toMatch(/(^|[;&|()\s])npm test(\s|$)/);
    expect(scripts["check-pack:prebuilt"]).toContain("--prebuilt");
    expect(read("scripts/check-pack.mjs")).toContain('"--ignore-scripts"');
    expect(read("CONTRIBUTING.md")).toContain("ネットワークが必要です");
  });

  it("1097 CI検証範囲（Ubuntu/Node20・22）と文書限定が対応する", () => {
    const ci = read(".github/workflows/ci.yml");
    expect([...new Set([...ci.matchAll(/runs-on: (\S+)/g)].map((m) => m[1]))])
      .toEqual(["ubuntu-latest"]);
    expect(read("README.md")).toContain("Windows/macOS実機・Node.js 24/26でのCI検証は未実施です");
    expect(read("README.en.md"))
      .toContain("CI verification on real Windows/macOS machines and on Node.js 24/26 has not been done");
    expect(read("CONTRIBUTING.md")).toContain("## CI検証範囲");
  });

  it("1098 api-spec失敗時はIssue起票/追記し検出範囲を限定明記する", () => {
    const ci = read(".github/workflows/ci.yml");
    const apiJob = ci.split("\n  api-spec:")[1];
    expect(apiJob).toContain("issues: write");
    expect(apiJob).toContain("if: failure()");
    expect(apiJob).toContain("gh issue create");
    expect(apiJob).toContain("gh issue comment");
    expect((ci.match(/issues: write/g) ?? []).length).toBe(1);
    expect(read("docs/api-coverage.md"))
      .toContain("パラメータ・レスポンス項目・スコープの変更はこの確認では検出できません");
  });

  it("1099 固定外部CLIは名前@版数で定期確認手順がある", () => {
    const cli = read("scripts/pack-mcpb.mjs").match(/const MCPB_CLI = "([^"]+)"/)?.[1] ?? "";
    expect(cli).toMatch(/^@[\w.-]+\/[\w.-]+@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    expect(read(".github/dependabot.yml")).toContain("月次で上流の新版を確認し");
    expect(read("CONTRIBUTING.md")).toContain("## 外部CLIの固定と定期確認");
  });

  it("1100 OG画像は日本語主文・件数なしで生成元テキストと照合できる", () => {
    const lines = read("scripts/og-image-source.txt").trim().split("\n").map((l) => l.trim());
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/[぀-ヿ一-鿿]/);
    expect(lines.join("\n")).not.toMatch(/\d+\s*(ツール|tools)/);
    expect(read("index.html")).toContain(`og:image:alt" content="base-mcp-jp — ${lines[1]}"`);
    expect(read("scripts/make-og-image.py")).toContain("og-image-source.txt");
    const png = readFileSync(join(root, "og-image.png"));
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it("1101 JSON-LDにsoftwareHelp/releaseNotesと価格表現の本文一致がある", () => {
    const html = read("index.html");
    const ld = [...html.matchAll(/<script type="application\/ld\+json">\n(.*?)\n<\/script>/gs)]
      .map((m) => JSON.parse(m[1])).find((d: any) => d["@type"] === "SoftwareApplication");
    expect(ld.softwareHelp).toContain("docs/setup-guide.md");
    expect(ld.releaseNotes).toContain("CHANGELOG.md");
    expect(ld.offers.price).toBe("0");
    expect(ld.offers.description).toContain("AIサービス側の料金・利用条件は別途かかります");
    expect(html).toContain("本ツールは無料・MITライセンス。AIサービス側の料金・利用条件は別途かかります");
  });

  it("1102 Pages公開範囲・更新手順とsitemap鮮度、1104 CHANGELOG型", () => {
    const contrib = read("CONTRIBUTING.md");
    expect(contrib).toContain("## 紹介ページ（GitHub Pages）の公開範囲と更新手順");
    const changelog = read("CHANGELOG.md");
    const latestDate = changelog.match(/^## 0\.0\.60 \((\d{4}-\d{2}-\d{2})\)/m)?.[1] ?? "";
    for (const m of read("sitemap.xml").matchAll(/<lastmod>([^<]+)<\/lastmod>/g))
      expect(m[1] >= latestDate).toBe(true);
    const latest = changelog.split(/^## 0\.0\.60 /m)[1].split(/^## /m)[0];
    expect(latest).toContain("- 互換性:");
    expect(latest).toContain("- 利用者影響:");
    expect(changelog).toContain("それより前の旧節は形式が異なる場合があります");
    expect(contrib).toContain("## CHANGELOGの型");
  });

  it("check-docs/check-server-jsonは判定64の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs64-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      const server = join(dir, "scripts/check-server-json.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      expect(runNode([server], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string, string]> = [
        ["manifest分離後戻り", "manifest.json",
          ".mcpb対応ホスト用パッケージです", "BASE向け日本語MCPサーバーです", docs],
        ["導入前アプリ名", "README.md",
          "--print-config=<クライアント>", "--print-config=cursor", docs],
        ["llms手書きJSON", "llms.txt",
          "手書きJSONを正とせず", "手書きJSON例を正とし", docs],
        ["api-spec通知削除", ".github/workflows/ci.yml",
          "gh issue create", "echo issue create", docs],
        ["CHANGELOG互換性行削除", "CHANGELOG.md",
          "- 互換性: 破壊的変更なし", "- 変更なし", docs],
        ["server必須矛盾", "server.json",
          "例外は手動設定の場合のみで、", "必須でない場合があり、", server],
        ["OG件数混入", "scripts/og-image-source.txt",
          "在庫・未発送・売上集計を会話で確認", "138ツールを会話で確認", docs],
      ];
      for (const [label, file, from, to, script] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        expect(runNode([script], dir).ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
});
