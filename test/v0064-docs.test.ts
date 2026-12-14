/** 判定67 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import {
  cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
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

describe("判定67 配布・文書", () => {
  it("CI concurrencyはschedule/dispatchをpush/PRから分離して直列化する", () => {
    // 旧形 group=ref + cancel!=schedule では、実行中のscheduleを
    // 後から来たpushが打ち切り、scheduleと手動実行が並行すると
    // api-spec失敗通知Issueが二重起票され得た。
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("'base-mcp-jp-ci-api-spec'");
    expect(ci).toContain("github.event_name, github.ref");
    expect(ci).toContain(
      "cancel-in-progress: ${{ github.event_name == 'push' || github.event_name == 'pull_request' }}");
    expect(ci).not.toContain("cancel-in-progress: ${{ github.event_name != 'schedule' }}");
  });

  it("api-spec失敗通知は仕様確認ステップ自体の失敗時だけ・検索はタイトルで絞る", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("id: api-spec-check");
    expect(ci).toContain("if: failure() && steps.api-spec-check.outcome == 'failure'");
    expect(ci).toContain('gh issue list --state open --search');
    expect(ci).not.toContain("--limit 1000");
  });

  it("CIとverify:distributionは同じdistを繰り返しビルドしない", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("run: npm run test:prebuilt");
    expect(ci).toContain("run: npm run check-pack:prebuilt");
    expect(ci).toContain("run: npm run pack:mcpb:prebuilt");
    expect(ci).not.toMatch(/^\s*- run: npm test$/m);
    expect(ci).not.toMatch(/^\s*run: npm run check-pack$/m);
    expect(ci).not.toMatch(/^\s*run: npm run pack:mcpb$/m);
    const scripts = readJson("package.json").scripts;
    expect(scripts["verify:distribution"]).toContain("npm run check-pack &&");
    expect(scripts["verify:distribution"]).toContain("pack:mcpb:prebuilt");
  });

  it("ActionsはDependabotグループ化＋全件同一メジャー（版数直書きなし）", () => {
    const dep = read(".github/dependabot.yml");
    expect(dep).toContain("groups:");
    expect(dep).toContain("docs/examples/ のsetup-nodeはDependabot対象外");
    const refs = [...`${read(".github/workflows/ci.yml")}\n${read("docs/examples/github-actions-daily-report.yml")}`
      .matchAll(/uses: (actions\/[a-z-]+)@(\S+)/g)].map((m) => [m[1], m[2]]);
    expect(new Set(refs.map(([, ref]) => ref)).size).toBe(1);
    expect(Number(refs[0][1].slice(1))).toBeGreaterThanOrEqual(7);
    // 検査側に現行版数を直書きすると、Dependabotの更新PRが必ず落ちる
    expect(read("scripts/check-docs.mjs")).not.toContain('ci.includes("actions/checkout@v7")');
    expect(read("CONTRIBUTING.md")).toContain("同じPRで手動でそろえてください");
  });

  it("pack-mcpbは出力先シンボリックリンクを拒否し、リンク先を上書きしない", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb-link-"));
    try {
      const victim = join(dir, "victim.txt");
      writeFileSync(victim, "original");
      const out = join(dir, "out.mcpb");
      symlinkSync(victim, out);
      const res = runNode([join(root, "scripts/pack-mcpb.mjs"), out], root);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("シンボリックリンク");
      expect(readFileSync(victim, "utf8")).toBe("original");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("check-packはbinの指す先の欠落を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack-bin-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-pack.mjs");
      expect(runNode([script, "--prebuilt"], dir).ok).toBe(true);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      pkg.bin["base-mcp-jp"] = "dist/missing-entry.js";
      writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
      const res = runNode([script, "--prebuilt"], dir);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("bin base-mcp-jp");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("定期レポート例はデフォルトブランチ必須と空Secret時の無通知を明記する", () => {
    const sched = read("docs/scheduled-report.md");
    expect(sched).toContain("デフォルトブランチ");
    expect(sched).toContain("通知せず正常終了します");
    const example = read("docs/examples/github-actions-daily-report.yml");
    expect(example).toContain("デフォルトブランチ上のworkflowでのみ定期実行されます");
    expect(example).toContain("Secret未登録だと空文字になり、通知せず正常終了します");
  });

  it("check-docsは判定67の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs67-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const exampleRef = read("docs/examples/github-actions-daily-report.yml")
        .match(/actions\/setup-node@(v\d+)/)?.[1] ?? "v7";
      const mutations: Array<[string, string, string, string]> = [
        ["concurrency分離の後戻り", ".github/workflows/ci.yml",
          "github.event_name, github.ref", "github.event_name, github.sha"],
        ["api-spec通知条件の後戻り", ".github/workflows/ci.yml",
          "if: failure() && steps.api-spec-check.outcome == 'failure'", "if: failure()"],
        ["CI再ビルドの後戻り", ".github/workflows/ci.yml",
          "run: npm run check-pack:prebuilt", "run: npm run check-pack"],
        ["verify再ビルドの後戻り", "package.json",
          '"verify:distribution": "npm run check-server-json && npm run check-pack && npm run pack:mcpb:prebuilt && npm run check-distribution-smoke"',
          '"verify:distribution": "npm run check-server-json && npm run check-pack && npm run pack:mcpb && npm run check-distribution-smoke"'],
        ["dependabotグループ化削除", ".github/dependabot.yml",
          "    groups:\n", "    x-groups:\n"],
        ["pack-mcpbリンク拒否削除", "scripts/pack-mcpb.mjs",
          "lstatSync(out).isSymbolicLink()", "false"],
        ["check-pack bin検査削除", "scripts/check-pack.mjs",
          "for (const [name, target] of Object.entries(pkg.bin", "for (const [name, target] of Object.entries(pkg.xbin"],
        ["定期レポート注記削除", "docs/scheduled-report.md",
          "通知せず正常終了します", "通知します"],
        ["Actions例メジャー不一致", "docs/examples/github-actions-daily-report.yml",
          `actions/setup-node@${exampleRef}`, "actions/setup-node@v6"],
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
