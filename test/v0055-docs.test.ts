/** 判定58 配布・文書候補の回帰テスト（文書是正＋検査強化の変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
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

describe("判定58 文書是正", () => {
  it("llms版数確認は固定版・doctorも固定版案内（日英/SUPPORT/llms）", () => {
    const llms = read("llms.txt");
    expect(llms).not.toContain("`--version` とCHANGELOGで確認させる");
    expect(llms).toContain("base-mcp-jp@<設定の版数> --version");
    expect(llms).toContain("base-mcp-jp@<設定の版数> --doctor");
    expect(read("README.md")).toContain("base-mcp-jp@<設定の版数> --doctor");
    expect(read("README.en.md")).toContain("base-mcp-jp@<configured-version> --doctor");
    expect(read("SUPPORT.md")).toContain("base-mcp-jp@<設定の版数> --doctor");
  });
  it("recipes C-1/C-2はnotifyがreadonlyで登録されない旨を明記", () => {
    const t = read("docs/recipes.md");
    expect((t.match(/--readonly` では登録されません/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
  it("webhook-receiverはsecret必須（推奨・設定時表現なし）", () => {
    const t = read("docs/webhook-receiver.md");
    expect(t).toContain("BASE_MCP_WEBHOOK_SECRET` も必須");
    expect(t).toContain("未設定・空の場合は無認証で起動せず");
    expect(t).not.toContain("強く推奨");
    expect(t).not.toContain("設定時は HMAC");
  });
  it("setup-guide clone経路は--readonly＋開発Node要件、CLI一覧に単発排他", () => {
    const t = read("docs/setup-guide.md");
    expect(t).toContain('"/絶対パス/dist/index.js", "--readonly"');
    expect(t).toContain("開発用Node.js（22.12以上");
    expect(t).toContain("単発モードの排他");
  });
  it("mcpb-and-mockはclone/npm ci前提、security-schedulerは起動方法・前提・readonly併用", () => {
    expect(read("docs/mcpb-and-mock.md")).toContain("git clone https://github.com/5himq/base-mcp-jp.git");
    expect(read("docs/mcpb-and-mock.md")).toContain("npm ci");
    const s = read("docs/security-scheduler.md");
    expect(s).toContain("--scheduler=/絶対パス/schedule.json");
    expect(s).toContain("BASE_MCP_SCHEDULE_FILE");
    expect(s).toContain("`--readonly` と併用できます");
  });
  it("scheduled-report cronはshebang＋実行権限、dangerous監査は2行、CHANGELOG 0.0.21は114", () => {
    const s = read("docs/scheduled-report.md");
    expect(s).toContain("#!/bin/sh");
    expect(s).toContain("chmod 700");
    const d = read("docs/design-dangerous-ops.md");
    expect(d).toContain("計2行JSON");
    expect(d).toContain('"result":"intent"');
    expect(d).not.toContain("結果によらず1行JSON");
    const sec21 = read("CHANGELOG.md").split("## 0.0.21")[1]?.split("\n## ")[0] ?? "";
    expect(sec21).toContain("計114ツール");
    expect(sec21).not.toContain("計110ツール");
  });
  it("--help使い方行に単発排他、README.en FAQにsetup-guide、日英にカテゴリID保護", () => {
    const help = execFileSync("node", ["dist/index.js", "--help"], { cwd: root, encoding: "utf8" });
    expect(help).toContain("単発モード（1つだけ指定");
    const en = read("README.en.md");
    const faq = en.split("## FAQ")[1]?.split("\n## ")[0] ?? "";
    expect(faq).toContain("docs/setup-guide.md");
    expect(read("README.md")).toContain("BASE_MCP_PROTECTED_CATEGORY_IDS");
    expect(en).toContain("BASE_MCP_PROTECTED_CATEGORY_IDS");
  });
});

describe("判定58 検査強化（明示許可集合・宣言最小化）", () => {
  it("check-pack/pack-mcpbはdist無条件許可・files自己参照でない", () => {
    const cp = read("scripts/check-pack.mjs");
    expect(cp).toContain("EXPECTED_FILES");
    expect(cp).toContain("allowedSet.has(path)");
    expect(cp).not.toContain("path.startsWith(`${entry}/`)");
    const pm = read("scripts/pack-mcpb.mjs");
    expect(pm).toContain("distFiles");
    expect(pm).toContain("prodPackages");
    expect(pm).not.toContain('bad.startsWith("dist/")');
    expect(pm).not.toContain('"icon.png", "dist",');
    const pkg = JSON.parse(read("package.json"));
    expect([...pkg.files].sort()).toEqual([
      "CHANGELOG.md", "LICENSE", "README.en.md", "README.md", "SECURITY.md",
      "SUPPORT.md", "dist", "icon.png", "llms.txt", "manifest.json",
      "scripts/daily-report.mjs", "server.json", "docs/tools.md", "docs/setup-guide.md",
    ].sort());
    const srcJs = readdirSync(join(root, "src")).filter((f) => f.endsWith(".ts"))
      .map((f) => f.replace(/\.ts$/, ".js")).sort();
    const distJs = readdirSync(join(root, "dist")).filter((f) => f.endsWith(".js")).sort();
    expect(distJs).toEqual(srcJs);
  });

  it("check-server-jsonは追加env・追加引数・user_config有効化フラグを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-decl-"));
    try {
      mkdirSync(join(dir, "scripts"));
      cpSync(join(root, "scripts/check-server-json.mjs"), join(dir, "scripts/check-server-json.mjs"));
      for (const f of ["package.json", "server.json", "manifest.json", "icon.png"])
        cpSync(join(root, f), join(dir, f));
      const script = join(dir, "scripts/check-server-json.mjs");
      expect(runNode(script, dir).ok).toBe(true);
      const sj = JSON.parse(read("server.json"));
      const mf = JSON.parse(read("manifest.json"));
      const mutations: Array<[string, () => void]> = [
        ["追加env", () => {
          const x = structuredClone(sj);
          x.packages[0].environmentVariables.push({ name: "BASE_MCP_ENABLE_WRITE", isRequired: false });
          writeFileSync(join(dir, "server.json"), JSON.stringify(x));
        }],
        ["追加引数", () => {
          const x = structuredClone(sj);
          x.packages[0].packageArguments.push({ type: "positional", value: "--mock" });
          writeFileSync(join(dir, "server.json"), JSON.stringify(x));
        }],
        ["user_config有効化フラグ", () => {
          const x = structuredClone(mf);
          x.user_config.enable_write = { type: "boolean", required: false, title: "x", description: "x" };
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
        ["manifest追加env", () => {
          const x = structuredClone(mf);
          x.server.mcp_config.env.BASE_MCP_ENABLE_WRITE = "1";
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
      ];
      for (const [label, mutate] of mutations) {
        cpSync(join(root, "server.json"), join(dir, "server.json"));
        cpSync(join(root, "manifest.json"), join(dir, "manifest.json"));
        mutate();
        const r = runNode(script, dir);
        expect(r.ok, `${label}を検出できません: ${r.out}`).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check-docsはカテゴリ内訳・単語数詞総数・.mcpbignore同期の変異を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      expect(runNode(script, dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["カテゴリ内訳", "README.md", "接続確認9・", "接続確認8・"],
        ["内訳総数", "README.md", "138件の内訳は", "137件の内訳は"],
        ["FAQ総数", "README.md", "ツールが138件も", "ツールが137件も"],
        ["単語数詞", "README.en.md", "Up to eight ready-made prompts", "Up to nine ready-made prompts"],
        [".mcpbignore同期", ".mcpbignore", "CONTRIBUTING.md\n", ""],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        const r = runNode(script, dir);
        expect(r.ok, `${label}の変異を検出できません: ${r.out}`).toBe(false);
        writeFileSync(join(dir, file), original);
      }
      expect(existsSync(join(dir, "scripts/check-docs.mjs"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
