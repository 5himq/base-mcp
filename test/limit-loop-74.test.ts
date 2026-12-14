/** 判定74 文書・配布（候補1516〜1527）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { buildDoctor } from "../src/practical.js";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("判定74 文書・配布", () => {
  it("1516 tarball/.mcpb のmode検査がある", () => {
    expect(read("scripts/check-pack.mjs")).toContain("0o7000");
    expect(read("scripts/check-pack.mjs")).toContain("bin以外は拒否");
    expect(read("scripts/pack-mcpb.mjs")).toContain("実行ビットがあります");
  });
  it("1517 skip-worktree/assume-unchangedを公開ゲートで拒否する", () => {
    const s = read("scripts/check-clean-tree.mjs");
    expect(s).toContain('"ls-files", "-v"');
    expect(s).toContain("--no-skip-worktree");
  });
  it("1518 相対パスのtoken/auditをdoctorが警告し文書も絶対パス推奨", () => {
    const r = buildDoctor({
      BASE_ACCESS_TOKEN: "dummy123456",
      BASE_ACCESS_TOKEN_FILE: "token.txt",
      BASE_MCP_AUDIT_LOG: "audit.log",
    });
    const codes = r.findings.map((f) => f.code);
    expect(codes).toContain("token_file_relative_path");
    expect(codes).toContain("audit_log_relative_path");
    const abs = buildDoctor({
      BASE_ACCESS_TOKEN: "dummy123456",
      BASE_MCP_AUDIT_LOG: "/tmp/audit.log",
    });
    expect(abs.findings.map((f) => f.code)).not.toContain("audit_log_relative_path");
    expect(read("docs/setup-guide.md")).toContain("絶対パス");
    expect(read("README.md")).toContain("BASE_MCP_AUDIT_LOG` も同じ理由で絶対パス推奨");
  });
  it("1519 mcpb展開例はmktemp -dで固定パスを使わない", () => {
    const doc = read("docs/mcpb-and-mock.md");
    expect(doc).toContain('work="$(mktemp -d)"');
    expect(doc).not.toContain("/tmp/base-mcp-jp-mcpb");
  });
  it("1520 pack-mcpbは出力パスの..を拒否する", () => {
    const r = spawnSync("node", ["scripts/pack-mcpb.mjs", "../evil.mcpb"],
      { cwd: root, encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toContain(".. は使えません");
    expect(read("scripts/pack-mcpb.mjs")).toContain("不正なパスがあります");
  });
  it("1521-1523 smokeのbin封じ込め・展開上限・古束検出がある", () => {
    const s = read("scripts/check-distribution-smoke.mjs");
    expect(s).toContain("展開先の外を指しています");
    expect(s).toContain("MAX_EXTRACT_TOTAL_BYTES");
    expect(s).toContain("MAX_EXTRACT_ENTRIES");
    expect(s).toContain("assertBundleMatchesSource");
    expect(s).toContain("同じ版数の古い束");
  });
  it("1524 validate_item_csvの分類算数が明記されている", () => {
    const doc = read("docs/tools.md");
    expect(doc).toContain("22件＝書き込み21件＋検証専用1件");
    expect(doc).toContain("9＋12＋11＋10＋36＋19＋3＋22＋4＋12＝138件");
    expect(doc).toContain("計38件");
  });
  it("1525 llms.txtは絶対URLと同梱一覧を持つ", () => {
    const doc = read("llms.txt");
    expect(doc).toContain("## 同梱物の一覧");
    expect(doc).toContain("npm tarball同梱");
    expect(doc).toContain(".mcpb同梱");
    expect(doc).not.toMatch(/手順は docs\//);
    expect(doc).not.toMatch(/記録は docs\//);
  });
  it("1526 CI Node20導入検証と範囲明記がある", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("Node 20でtarballを導入してbinを実行");
    expect(ci).toContain("20.0.0ちょうどの下限ではない");
    expect(read("README.md")).toContain("tarball導入");
    expect(read("README.en.md")).toContain("tarball installation");
  });
  it("1527 concurrencyグループ名が明示されている", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("base-mcp-jp-ci-api-spec");
    expect(ci).toContain("base-mcp-jp-ci-{0}-{1}");
  });
});
