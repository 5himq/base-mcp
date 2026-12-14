/** 判定63 配布・文書候補1007〜1022の回帰テスト（文書是正＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMockClient } from "../src/mock.js";
import { createServer } from "../src/server.js";
import { parseScheduleConfig } from "../src/scheduler.js";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const runNode = (args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) => {
  try {
    return { ok: true, out: execFileSync("node", args, { cwd, encoding: "utf8", stdio: "pipe", env: { ...process.env, ...env } }) };
  } catch (e: any) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定63 配布・文書（1007〜1022）", () => {
  it("1007 clean-distは未知引数でdistを削除しない", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean63-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "dist"), { recursive: true });
      cpSync(join(root, "scripts/clean-dist.mjs"), join(dir, "scripts/clean-dist.mjs"));
      writeFileSync(join(dir, "dist/index.js"), "// sentinel\n");
      const res = runNode([join(dir, "scripts/clean-dist.mjs"), "--help"], dir);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("引数はありません");
      expect(existsSync(join(dir, "dist/index.js"))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("1008 helpの定期レポート版数はSERVER_VERSION生成で直書きがない", () => {
    const indexTs = read("src/index.ts");
    expect(indexTs).not.toMatch(/base-mcp-jp@0\./);
    expect(indexTs).toContain("base-mcp-jp@${SERVER_VERSION}");
    expect(indexTs).toContain("codexはTOML文字列を含みます");
  });

  it("1009 package-lockルートがpackage.jsonと同期している（bin含む）", () => {
    const pkg = JSON.parse(read("package.json"));
    const lockRoot = JSON.parse(read("package-lock.json")).packages[""];
    for (const key of ["name", "version", "license", "bin", "dependencies", "devDependencies", "engines"])
      expect(lockRoot[key], key).toEqual(pkg[key]);
    expect(Object.keys(pkg.bin).sort()).toEqual(["base-mcp-jp", "base-mcp-jp-daily-report"]);
  });

  it("1010 CIにtypecheckと現行Actions、Dependabot設定がある", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("npm run typecheck");
    expect(ci).toContain("actions/checkout@v7");
    expect(ci).toContain("actions/setup-node@v7");
    expect(ci).not.toContain("@v4");
    expect(read("docs/examples/github-actions-daily-report.yml")).toContain("actions/setup-node@v7");
    const dep = read(".github/dependabot.yml");
    expect(dep).toContain("package-ecosystem: npm");
    expect(dep).toContain("package-ecosystem: github-actions");
  });

  it("1011/1012 スコープ表の危険操作区分とsetup Q0のトークン明記", () => {
    for (const f of ["README.md", "docs/setup-guide.md"]) {
      expect(read(f), f).toContain("| 注文メモの更新 |");
      expect(read(f), f).toContain("注文金額・メール・配送先・配送日時の更新（危険操作）");
      expect(read(f), f).toContain("一括追加は `items.read` / `items.update` も");
    }
    expect(read("README.en.md")).toContain("delivery time (dangerous)");
    expect(read("docs/setup-guide.md")).toContain("BASEのPersonal Access Token（Q3で発行します");
  });

  it("1013/1018 結果不明の限定と根拠不明・絶対表現の除去", () => {
    for (const f of ["README.md", "llms.txt", "index.html", "SECURITY.md", "CONTRIBUTING.md"]) {
      expect(read(f), f).toContain("結果が分からない");
      expect(read(f), f).not.toContain("失敗時は「結果不明」");
    }
    expect(read("README.en.md")).toContain("a failure whose outcome is unknown");
    expect(read("README.en.md")).not.toContain("Most BASE shops are in Japan");
    expect(read("SECURITY.md")).toContain("塩を知らない第三者が辞書攻撃で逆引きすることは想定していません");
  });

  it("1014 index FAQ本文とJSON-LDが完全一致し通知条件を含む", () => {
    const html = read("index.html");
    const faq = html.split('<section id="faq"')[1].split("</section>")[0];
    const strip = (s: string) => s.replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
    const visible = [...faq.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)]
      .map((m) => [strip(m[1]), strip(m[2])]);
    const ld = [...html.matchAll(/<script type="application\/ld\+json">\n(.*?)\n<\/script>/gs)]
      .map((m) => JSON.parse(m[1])).find((d: any) => d["@type"] === "FAQPage");
    const structured = ld.mainEntity.map((e: any) => [e.name, e.acceptedAnswer.text]);
    expect(visible).toEqual(structured);
    expect(html).toContain("confirm: true と dry_run: false の両方が必要です");
    expect(html).toContain('<link rel="icon" type="image/png" href="icon.png">');
  });

  it("1015 全138ツールの説明に必要なスコープがある", async () => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await createServer(createMockClient(), { mock: true }).connect(st);
    const mcp = new Client({ name: "test-client", version: "0.0.0" });
    await mcp.connect(ct);
    const { tools } = await mcp.listTools();
    expect(tools).toHaveLength(138);
    for (const t of tools)
      expect(t.description, t.name).toContain("必要なスコープ");
  });

  it("1016 check-api-specは許可外URLとuserinfoを秘密を出さず拒否する", () => {
    const script = join(root, "scripts/check-api-spec.mjs");
    for (const url of ["https://example.com/?token=SECRETVALUE",
        "https://user:SECRETVALUE@apiv2.thebase.com/docs/reference/"]) {
      const res = runNode([script], root, { BASE_API_REFERENCE_URL: url });
      expect(res.ok).toBe(false);
      expect(res.out).toContain("公式ホスト");
      expect(res.out).not.toContain("SECRETVALUE");
    }
    expect(read("docs/api-coverage.md")).toContain("BASE_API_REFERENCE_URL");
  });

  it("1017/1019/1020/1022 形式明記・LF固定・Issueテンプレート・条件明記", () => {
    expect(read("scripts/daily-report.mjs")).toContain("[--days 7|--days=7]");
    expect(read("docs/scheduled-report.md")).toContain("`--days=7`");
    expect(read(".gitattributes")).toContain("eol=lf");
    expect(read(".mcpbignore")).toContain(".gitattributes");
    expect(read(".github/ISSUE_TEMPLATE/config.yml")).toContain("blank_issues_enabled: false");
    expect(read(".github/ISSUE_TEMPLATE/question.yml")).toContain("質問・相談");
    expect(read("docs/api-coverage.md")).toContain("confirm_profileの明示一致も必須");
  });

  it("1021 scheduler thresholdはlow_stock_check以外で拒否される", () => {
    expect(() => parseScheduleConfig(JSON.stringify([
      { name: "a", task: "undispatched_check", schedule: "daily:09:00", threshold: 3 },
    ]))).toThrow("thresholdはlow_stock_check専用です");
    expect(parseScheduleConfig(JSON.stringify([
      { name: "a", task: "low_stock_check", schedule: "daily:09:00", threshold: 3 },
    ]))).toHaveLength(1);
  });

  it("check-docsは判定63の後戻り（lock bin欠落・CI旧版・FAQ不一致）を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs63-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      expect(runNode([script], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["lock bin欠落", "package-lock.json",
          '"base-mcp-jp-daily-report": "scripts/daily-report.mjs"', '"base-mcp-jp-daily-report-x": "scripts/daily-report.mjs"'],
        ["CI旧Actions", ".github/workflows/ci.yml", "actions/checkout@v7", "actions/checkout@v4"],
        ["FAQ不一致", "index.html", "confirm: true と dry_run: false の両方が必要です（省略時はプレビューだけを返します）。メンションは無効化されます。通知先URL自体が秘密情報なので、公開したり共有したりしないでください。\"}}",
          "送信には確認が必要です。\"}}"],
        ["スコープ表後戻り", "README.md", "注文金額・メール・配送先・配送日時の更新（危険操作）", "注文金額・メール・配送先・配送日時の更新"],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        const res = runNode([script], dir);
        expect(res.ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
});
