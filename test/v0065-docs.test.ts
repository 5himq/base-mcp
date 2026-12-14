/** 判定68 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const readJson = (rel: string) => JSON.parse(read(rel));

const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  try {
    return {
      ok: true, status: 0,
      out: execFileSync("node", args, { cwd, encoding: "utf8", stdio: "pipe", env }),
    };
  } catch (e: any) {
    return { ok: false, status: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定68 配布・文書", () => {
  it("セキュリティ代替経路は空Issue無効化の下でも使える専用テンプレートへ案内する", () => {
    // 旧形: SECURITY.mdは「とだけ投稿」と案内する一方、blank issueは
    // 無効で投稿先テンプレートが無く、連絡先リンクもSECURITY.mdへ
    // 戻る循環になっていた。
    const config = read(".github/ISSUE_TEMPLATE/config.yml");
    expect(config).toContain("blank_issues_enabled: false");
    expect(config).toContain("issues/new?template=security_contact.yml");
    const template = read(".github/ISSUE_TEMPLATE/security_contact.yml");
    expect(template).toContain("詳細・再現手順・トークン・個人情報は書かない");
    expect(template).toContain("required: true");
    expect(read("SECURITY.md")).toContain("security_contact.yml");
    expect(read(".github/ISSUE_TEMPLATE/question.yml"))
      .toContain("まだ導入していない場合は「未導入」と書いてください");
  });

  it("pack-mcpbは検証失敗時に既存の束を上書きせず、一時束も残さない", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb-atomic-"));
    try {
      const bin = join(dir, "bin");
      cpSync(root, join(dir, "repo"), {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      // npm/npxを差し替え、packが壊れた束（ZIPでない）を出す状況を作る。
      // 実ネットワーク・実CLIには触れない。
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "npm"), "#!/usr/bin/env node\nprocess.exit(0);\n");
      writeFileSync(join(bin, "npx"), [
        "#!/usr/bin/env node",
        "const fs = require('node:fs');",
        "const args = process.argv.slice(2);",
        "if (args.includes('pack')) fs.writeFileSync(args[args.length - 1], 'not a zip');",
        "process.exit(0);",
        "",
      ].join("\n"));
      chmodSync(join(bin, "npm"), 0o755);
      chmodSync(join(bin, "npx"), 0o755);
      const out = join(dir, "existing.mcpb");
      writeFileSync(out, "previous-good-bundle");
      const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` };
      const res = runNode([join(dir, "repo/scripts/pack-mcpb.mjs"), out], join(dir, "repo"), env);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("ZIP終端レコードが見つかりません");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");
      expect(readdirSync(dir).filter((f) => f.endsWith(".tmp.mcpb"))).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("pack-mcpb --helpは単独指定だけを受け付ける", () => {
    const script = join(root, "scripts/pack-mcpb.mjs");
    expect(runNode([script, "--help"], root).ok).toBe(true);
    expect(runNode([script, "--help", "extra"], root).ok).toBe(false);
  });

  it("check-api-specは公式ホストの非443ポートを取得前に拒否する", () => {
    const res = runNode([join(root, "scripts/check-api-spec.mjs")], root, {
      ...process.env,
      BASE_API_REFERENCE_URL: "https://apiv2.thebase.com:8443/docs/reference/",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(2);
    expect(res.out).toContain("ポートなし／443のみ");
  });

  it("版数固定の案内は依存が互換範囲で解決される限定を含む", () => {
    // lockfileはtarballに同梱されないため、版数固定だけでは依存まで
    // 固定されない。固定＝全依存固定と読める案内にしない。
    expect(readJson("package.json").files).not.toContain("package-lock.json");
    expect(read("README.md")).toContain("固定できるのは本パッケージの版数で、依存パッケージは導入時に");
    expect(read("README.en.md")).toContain(
      "Pinning fixes this package's version only; its dependencies are resolved at install time");
    expect(read("docs/setup-guide.md")).toContain("固定できるのは本パッケージの版数で、依存パッケージは導入時に");
    expect(read("llms.txt")).toContain("固定できるのは本パッケージの版数で、依存パッケージは導入時に互換範囲で解決される");
  });

  it("check-docsは判定68の後戻り（アンカー切れ含む）を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs68-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["セキュリティ連絡先テンプレート案内の後戻り", ".github/ISSUE_TEMPLATE/config.yml",
          "issues/new?template=security_contact.yml", "blob/main/SECURITY.md"],
        ["pack-mcpb検証後renameの後戻り", "scripts/pack-mcpb.mjs",
          '"pack", stage, tmpOut', '"pack", stage, out'],
        ["check-api-specポート制限の後戻り", "scripts/check-api-spec.mjs",
          'parsedUrl.port === "" || parsedUrl.port === "443"', "true"],
        ["版数固定の依存限定の後戻り", "README.md",
          "固定できるのは本パッケージの版数で、依存パッケージは導入時に", "固定できます"],
        ["README目次アンカー切れ", "README.md",
          "(#何ができるか)", "(#何ができるかx)"],
        ["紹介ページ内リンク切れ", "index.html",
          'href="#features"', 'href="#features-x"'],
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
