/** 判定66 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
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

describe("判定66 配布・文書", () => {
  it("docs/README.md（npm自動同梱）の相対リンクはtarball同梱物だけを指す", () => {
    // npmは同梱ディレクトリ配下のREADME.mdを自動で入れるため、
    // filesに無くてもdocs/README.mdはtarballに入る。非同梱文書への
    // 相対リンクはtarball内で切れるので絶対URLでなければならない。
    const bundled = [...(readJson("package.json").files ?? []), "docs/README.md", "package.json"];
    const isBundled = (path: string) =>
      bundled.some((b: string) => path === b || path.startsWith(`${b}/`));
    const index = read("docs/README.md");
    for (const m of index.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const norm: string[] = [];
      for (const part of `docs/${target.split("#")[0]}`.split("/")) {
        if (part === "..") norm.pop();
        else if (part !== ".") norm.push(part);
      }
      expect(isBundled(norm.join("/")), `${target} -> ${norm.join("/")}`).toBe(true);
    }
    expect(index).toContain("npm tarballにはこの索引と");
    // 非同梱文書はGitHub mainへの絶対リンクで案内する
    for (const f of ["recipes.md", "api-coverage.md", "scheduled-report.md"])
      expect(index).toContain(`https://github.com/5himq/base-mcp-jp/blob/main/docs/${f}`);
  });

  it("トークンを含み得る設定・秘密ファイルはgit/.mcpb両方で除外する", () => {
    // print-config生成先の全クライアント分（判定65の5件に加え
    // codex/gemini-cli/windsurf分）と、定期レポート例の *.env 秘密ファイル
    const gitignore = read(".gitignore").split(/\r?\n/);
    for (const entry of [".cursor/mcp.json", ".vscode/mcp.json", ".mcp.json",
      "claude_desktop_config.json", "cline_mcp_settings.json",
      ".codex/config.toml", ".gemini/settings.json", "mcp_config.json", "*.env"])
      expect(gitignore, entry).toContain(entry);
    const mcpbignore = read(".mcpbignore").split(/\r?\n/);
    for (const entry of ["*.env", ".cursor/", ".vscode/", ".codex/", ".gemini/",
      ".mcp.json", "claude_desktop_config.json", "cline_mcp_settings.json", "mcp_config.json"])
      expect(mcpbignore, entry).toContain(entry);
    // check-packの混入禁止も同じ範囲を守る
    const checkPack = read("scripts/check-pack.mjs");
    expect(checkPack).toContain("mcp_config");
    expect(checkPack).toContain("[^/]*\\.env");
  });

  it("話しかけ例の通知・書き込み例はreadonly前提の注意付き（日英）", () => {
    const ja = read("README.md");
    const jaExamples = ja.split("## 話しかけ例")[1].split("## 安全設計")[0];
    expect(jaExamples).toContain("推奨設定の `--readonly` ではツール自体が出ない");
    expect(jaExamples).toContain("未発送をSlackに通知して");
    const en = read("README.en.md");
    const enExamples = en.split("## Things to ask")[1].split("## Safety design")[0];
    expect(enExamples).toContain("under the recommended `--readonly` setup those tools are not registered at all");
  });

  it("紹介ページからセキュリティポリシーへ辿れる", () => {
    expect(read("index.html"))
      .toContain("https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md");
  });

  it("CIは同一refの古い実行を止め、週次scheduleは止めない", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("\nconcurrency:");
    expect(ci).toContain("base-mcp-jp-ci-api-spec"); // 判定74で明示グループ化
    expect(ci).toContain("cancel-in-progress: ${{ github.event_name == 'push' || github.event_name == 'pull_request' }}"); // 判定67でschedule分離
  });

  it("check-docsは判定66の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs66-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["docs索引の相対リンク後戻り", "docs/README.md",
          "(https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md)", "(recipes.md)"],
        ["gitignore秘密ファイル後戻り", ".gitignore", "mcp_config.json\n", ""],
        ["mcpbignore秘密ファイル後戻り", ".mcpbignore", "claude_desktop_config.json\n", ""],
        ["話しかけ例の注意削除", "README.md",
          "通知送信と商品登録・編集の例は、推奨設定の `--readonly` ではツール自体が出ないため、",
          "通知送信と商品登録・編集の例も、"],
        ["index SECURITYリンク削除", "index.html",
          "https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md",
          "https://github.com/5himq/base-mcp-jp"],
        ["CI concurrency削除", ".github/workflows/ci.yml",
          "\nconcurrency:", "\nx-concurrency:"],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        expect(runNode([docs], dir).ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
});
