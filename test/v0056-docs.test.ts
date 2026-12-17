/** 判定59 文書・配布候補868〜879の回帰テスト（文書是正＋検査強化の変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const runNode = (script: string, cwd: string, env: Record<string, string> = {}) => {
  try {
    return {
      ok: true, status: 0,
      out: execFileSync("node", [script], {
        cwd, encoding: "utf8", stdio: "pipe",
        env: { ...process.env, ...env },
      }),
    };
  } catch (e: any) {
    return { ok: false, status: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定59 文書是正（868/869/872/873/875/878/879）", () => {
  it("868 notify dry_runはWebhook URL不要・実送信時のみ必須（recipes/README/setup）", () => {
    for (const f of ["docs/recipes.md", "README.md", "docs/setup-guide.md"]) {
      expect(read(f), f).toMatch(/が必須なのは実送信のときだけ/);
      expect(read(f), f).toMatch(/Webhook URL は不要|Webhook URL（`BASE_MCP_WEBHOOK_URL`）は不要/);
    }
    expect(read("README.en.md")).toContain("does not need a webhook URL");
    expect(read("README.en.md")).toContain("required only for actual sending");
  });

  it("869 危険操作条件にBASE_MCP_ENABLE_WRITE=1（入口文書全て）", () => {
    expect(read("README.md")).toMatch(/危険操作は既定無効[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*グループ別フラグ/);
    expect(read("README.en.md")).toMatch(/Dangerous operations disabled by default[^\n]*BASE_MCP_ENABLE_WRITE=1/);
    expect(read("llms.txt")).toMatch(/危険操作12件[^\n]*BASE_MCP_ENABLE_WRITE=1/);
    expect(read("SECURITY.md")).toMatch(/危険操作）[は、\s]*`BASE_MCP_ENABLE_WRITE=1`/);
    expect(read("index.html")).toContain("<code>BASE_MCP_ENABLE_WRITE=1</code>（書き込み有効化）に加えて");
    const q7 = read("docs/setup-guide.md").split("## Q7.")[1]?.split("\n## ")[0] ?? "";
    expect(q7).toMatch(/危険操作12件[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*グループ別フラグ/);
  });

  it("872 実測数字が日英/llms/index/verification-logで一致", () => {
    const vlog = read("docs/verification-log.md");
    expect(vlog).toContain("全37エンドポイント中29件");
    expect(vlog).toContain("対象なしのため未実測");
    expect(vlog).toContain("2026-12-14");
    for (const f of ["README.md", "llms.txt", "index.html"]) {
      expect(read(f), f).toContain("全37エンドポイント中29件");
      expect(read(f), f).toContain("残り7件は注文が無いため未実測");
      expect(read(f), f).toContain("2026-12-14");
    }
    expect(read("README.en.md")).toContain("29 of 37 endpoints");
    expect(read("README.en.md")).toContain("other 7 order-write endpoints are not verified");
    expect(read("index.html")).not.toContain("読み取り系の一部");
  });

  it("873 cron TZ・--days 1部分日警告、875 .mcpb到達手段、878/879方針明記", () => {
    const sched = read("docs/scheduled-report.md");
    expect(sched).toContain("CRON_TZ=Asia/Tokyo");
    expect(sched).toContain("部分日の警告");
    const actions = read("docs/examples/github-actions-daily-report.yml");
    expect(actions).toContain("GitHub ActionsのcronはUTC指定");
    expect(actions).toContain("当日の途中経過");
    const mcpb = read("docs/mcpb-and-mock.md");
    expect(mcpb).toContain("ホストアプリの中から定期レポートを実行する手段はありません");
    expect(mcpb).toContain("unzip -p");
    for (const f of ["SECURITY.md", "SUPPORT.md"]) {
      expect(read(f), f).toContain("サポート対象バージョン");
      expect(read(f), f).toContain("最新版にのみ");
    }
    const secSched = read("docs/security-scheduler.md");
    expect(secSched).toContain("起動直後には実行されません");
    expect(secSched).toContain("取りこぼしは補償されません");
    expect(secSched).toContain("前回実行の完了時刻");
  });

  it("871 CONTRIBUTINGはverify:distributionとCIの差を明記（同等主張なし）", () => {
    const contrib = read("CONTRIBUTING.md");
    expect(contrib).not.toContain("CIのdistributionジョブと同等です");
    expect(contrib).not.toContain("CIより弱くなりません");
    expect(contrib).toContain("同等ではありません");
    expect(contrib).toContain("CIの全ジョブ合格");
  });
});

describe("判定59 検査・スクリプト強化（870/874/876/877）", () => {
  it("874 integration-testは送信先を公式ホスト+localhostに制限しトークンを出さない", () => {
    const script = join(root, "scripts/integration-test.mjs");
    const skip = runNode(script, root, { BASE_ACCESS_TOKEN: "" });
    expect(skip.ok).toBe(true);
    expect(skip.out).toContain("SKIP");
    const evil = runNode(script, root, {
      BASE_ACCESS_TOKEN: "dummy-token-value",
      BASE_API_BASE_URL: "https://example.com",
    });
    expect(evil.ok).toBe(false);
    expect(evil.status).toBe(2);
    expect(evil.out).toContain("トークンは送信していません");
    expect(evil.out).not.toContain("dummy-token-value");
    const userinfo = runNode(script, root, {
      BASE_ACCESS_TOKEN: "dummy-token-value",
      BASE_API_BASE_URL: "https://apiv2.thebase.com@example.com",
    });
    expect(userinfo.status).toBe(2);
    expect(userinfo.out).not.toContain("dummy-token-value");
    // localhostは許可される（接続拒否でFAILになるが、送信先拒否の2ではない）
    const local = runNode(script, root, {
      BASE_ACCESS_TOKEN: "dummy-token-value",
      BASE_API_BASE_URL: "http://127.0.0.1:9",
    });
    expect(local.status).toBe(1);
    expect(local.out).not.toContain("dummy-token-value");
    expect(read("CONTRIBUTING.md")).toContain("read -r -s BASE_ACCESS_TOKEN");
  }, 60000);

  it("876 check-server-jsonは配布メタデータの横断不一致を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-meta-"));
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
        ["homepage不一致", () => {
          const x = structuredClone(mf);
          x.homepage = "https://example.com/";
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
        ["license不一致", () => {
          const x = structuredClone(mf);
          x.license = "Apache-2.0";
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
        ["title不一致", () => {
          const x = structuredClone(sj);
          x.title = "Other Title";
          writeFileSync(join(dir, "server.json"), JSON.stringify(x));
        }],
        ["support不一致", () => {
          const x = structuredClone(mf);
          x.support = "https://example.com/support";
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
        ["icons不一致", () => {
          const x = structuredClone(sj);
          x.icons[0].src = "https://example.com/icon.png";
          writeFileSync(join(dir, "server.json"), JSON.stringify(x));
        }],
        ["author不一致", () => {
          const x = structuredClone(mf);
          x.author = { name: "someone", url: "https://github.com/someone" };
          writeFileSync(join(dir, "manifest.json"), JSON.stringify(x));
        }],
        ["repository不一致", () => {
          const x = structuredClone(sj);
          x.repository.url = "https://github.com/example/other";
          writeFileSync(join(dir, "server.json"), JSON.stringify(x));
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

  it("870/877 check-docsはapi-coverage集合ずれ・CI権限/timeout欠落を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs59-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      expect(runNode(script, dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["api-coverage集合ずれ", "docs/api-coverage.md",
          "- `GET /api/user` → `get_shop`", "- `GET /api/userx` → `get_shop`"],
        ["CI permissions欠落", ".github/workflows/ci.yml",
          "permissions:\n  contents: read\n", ""],
        ["CI timeout欠落", ".github/workflows/ci.yml",
          "    timeout-minutes: 15\n", ""],
        ["危険操作ENABLE_WRITE欠落", "README.md",
          "危険操作は既定無効**：削除・公開／非公開の切替・発送・キャンセル・注文の個人情報更新（12件）は、`BASE_MCP_ENABLE_WRITE=1`（書き込み有効化）に加えて",
          "危険操作は既定無効**：削除・公開／非公開の切替・発送・キャンセル・注文の個人情報更新（12件）は、"],
        ["実測数字ずれ", "index.html",
          "全37エンドポイント中29件", "全37エンドポイント中30件"],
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
