/** 判定65 配布・文書の回帰テスト（実欠陥の再現＋check-docs/check-server-json変異検出）。 */
import { describe, it, expect } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";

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

function spawnNode(args: string[], env: Record<string, string>, timeoutMs = 20000) {
  return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const child = spawn("node", args, { cwd: root, env: { ...process.env, ...env } });
    let out = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`timeout: ${out}`)); }, timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function withServer(
  handler: (req: any, res: any) => void,
  fn: (base: string) => Promise<void>,
) {
  const server: Server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  try { await fn(`http://127.0.0.1:${addr.port}`); }
  finally { server.closeAllConnections?.(); await new Promise<void>((r) => server.close(() => r())); }
}

describe("判定65 配布・文書", () => {
  it("Release文の導入例は設定生成で、単体起動コマンドではない", () => {
    const contrib = read("CONTRIBUTING.md");
    const release = contrib.split("### 導入・更新")[1] ?? "";
    expect(release).toContain("--print-config=<クライアント>");
    expect(release).toContain("単体起動しても操作画面は出ません");
    // CHANGELOG型の旧節注記に現行版数を直書きしない（版上げで陳腐化する）
    expect(contrib).toContain("この型を導入した版より前の旧節");
    expect(contrib).not.toMatch(/0\.0\.\d+より前の旧節/);
  });

  it("MCPクライアント設定（トークン含み得る）をgitignoreする", () => {
    const lines = read(".gitignore").split(/\r?\n/);
    for (const entry of [".cursor/mcp.json", ".vscode/mcp.json", ".mcp.json",
      "claude_desktop_config.json", "cline_mcp_settings.json"])
      expect(lines, entry).toContain(entry);
  });

  it("導入手順・FAQ以外に特定AIアプリ名を出さない", () => {
    const known = ["Claude", "Cursor", "VS Code", "Codex", "Gemini", "Cline", "Windsurf",
      "claude-desktop", "cursor", "vscode", "codex", "gemini-cli", "cline", "windsurf"];
    for (const f of ["docs/mcpb-and-mock.md", ".github/ISSUE_TEMPLATE/bug_report.yml",
      ".github/ISSUE_TEMPLATE/question.yml", "index.html"])
      for (const app of known) expect(read(f), `${f}:${app}`).not.toContain(app);
    expect(read("index.html")).toContain("--print-config=&lt;クライアント&gt;");
    expect(read(".github/ISSUE_TEMPLATE/question.yml"))
      .toContain("版数なしの npx -y --ignore-scripts base-mcp-jp --version は最新版の表示");
  });

  it("daily-report未発送は期間内注文分と明記して出力する", async () => {
    await withServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url.startsWith("/api/orders/search")) {
        res.end(JSON.stringify({ orders: [{ status: "ordered", amounts: { total: 1000 } }],
          pagination: { has_next: false } }));
      } else {
        res.end(JSON.stringify({ items: [{ stock: 3 }] }));
      }
    }, async (base) => {
      const r = await spawnNode([join(root, "scripts/daily-report.mjs"), "--days", "1"], {
        BASE_ACCESS_TOKEN: "dummy-token", BASE_API_BASE_URL: base,
        BASE_MCP_WEBHOOK_URL: "", BASE_MCP_PROFILES: "", BASE_MCP_SHOPS: "",
      });
      expect(r.code).toBe(0);
      expect(r.out).toContain("未発送: 1件（直近1日に注文分");
      expect(r.out).toContain("期間より前の未発送は含みません");
    });
    expect(read("docs/scheduled-report.md")).toContain("期間より前に注文された未発送は含みません");
  });

  it("応答サイズ上限はchunked巨大応答でも全量読み前に打ち切る（3スクリプト）", async () => {
    const huge = Buffer.alloc(20_000_001, 0x61);
    await withServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write(huge); // 終端を送らない: 全量読み待ちならタイムアウトする
    }, async (base) => {
      const daily = await spawnNode([join(root, "scripts/daily-report.mjs")], {
        BASE_ACCESS_TOKEN: "dummy-token", BASE_API_BASE_URL: base,
        BASE_MCP_WEBHOOK_URL: "", BASE_MCP_PROFILES: "", BASE_MCP_SHOPS: "",
      });
      expect(daily.code).not.toBe(0);
      expect(daily.out).toContain("BASE API応答が大きすぎます");

      const itest = await spawnNode([join(root, "scripts/integration-test.mjs")], {
        BASE_ACCESS_TOKEN: "dummy-token", BASE_API_BASE_URL: base,
      });
      expect(itest.code).toBe(1);
      expect(itest.out).toContain("応答が大きすぎます");

      const spec = await spawnNode([join(root, "scripts/check-api-spec.mjs")], {
        BASE_API_REFERENCE_URL: `${base}/reference/`,
      });
      expect(spec.code).toBe(2);
      expect(spec.out).toContain("応答が大きすぎます");
    });
  }, 60000);

  it("check-api-specは文末句読点をパスの一部と誤認しない", async () => {
    const spec = read("scripts/check-api-spec.mjs");
    const impl = [...spec.match(/const IMPLEMENTED = \[([\s\S]*?)\];/)![1]
      .matchAll(/"((?:GET|POST|PUT|DELETE) \/api\/[^"]+)"/g)].map((m) => m[1]);
    expect(impl.length).toBeGreaterThan(0);
    const html = impl.map((e, i) => (i === 0 ? `${e}.` : e)).join("\n");
    await withServer((_req, res) => { res.end(html); }, async (base) => {
      const r = await spawnNode([join(root, "scripts/check-api-spec.mjs")], {
        BASE_API_REFERENCE_URL: `${base}/reference/`,
      });
      expect(r.code).toBe(0);
      expect(r.out).toContain("差分なし");
    });
  });

  it("pack-mcpbは出力先を即座に検証し既存ファイルを上書きしない", () => {
    const before = createHash("sha256").update(read("package.json")).digest("hex");
    for (const arg of ["package.json", "/no-such-dir-xyz/out.mcpb", "/tmp", "out.txt"]) {
      const r = runNode([join(root, "scripts/pack-mcpb.mjs"), arg], root);
      expect(r.ok, arg).toBe(false);
    }
    expect(createHash("sha256").update(read("package.json")).digest("hex")).toBe(before);
    const pack = read("scripts/pack-mcpb.mjs");
    expect(pack).toContain('out.endsWith(".mcpb")');
    // 本番依存は完全パス接頭辞で判定（先頭名だけでは入れ子dev/prodを誤許可）
    expect(pack).toContain("path.startsWith(`${pkgPath}/`)");
    expect(pack).not.toContain('split("/node_modules/")[0]');
  });

  it("src走査は再帰（サブディレクトリのモジュールを取りこぼさない）", () => {
    for (const f of ["scripts/pack-mcpb.mjs", "scripts/check-pack.mjs", "scripts/check-docs.mjs"])
      expect(read(f), f).toContain('readdirSync(join(root, "src"), { recursive: true })');
  });

  it("make-og-imageは未知引数を拒否し文言はみ出しを検出する", () => {
    let out = ""; let ok = true;
    try {
      out = execFileSync("python3", [join(root, "scripts/make-og-image.py"), "--help"],
        { cwd: root, encoding: "utf8", stdio: "pipe" });
    } catch (e: any) { ok = false; out = `${e.stdout ?? ""}${e.stderr ?? ""}`; }
    expect(ok).toBe(false);
    expect(out).toContain("引数はありません");
    expect(read("scripts/make-og-image.py")).toContain("OG文言が長すぎます");
  });

  it("manifest keywordsはpackage.jsonと一致し、ずれをcheck-server-jsonが検出する", () => {
    expect(readJson("manifest.json").keywords).toEqual(readJson("package.json").keywords);
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-kw65-"));
    try {
      cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
      for (const f of ["package.json", "server.json", "manifest.json"])
        writeFileSync(join(dir, f), read(f));
      cpSync(join(root, "icon.png"), join(dir, "icon.png"));
      const script = join(dir, "scripts/check-server-json.mjs");
      expect(runNode([script], dir).ok).toBe(true);
      const mf = readJson("manifest.json");
      mf.keywords = [...mf.keywords, "extra-keyword"];
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(mf, null, 2));
      const r = runNode([script], dir);
      expect(r.ok).toBe(false);
      expect(r.out).toContain("keywords");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("CIはcheckout資格情報を残さず、api-spec既存Issueを完全一致で探す", () => {
    const ci = read(".github/workflows/ci.yml");
    const checkouts = (ci.match(/actions\/checkout@/g) ?? []).length;
    expect(checkouts).toBeGreaterThan(0);
    expect((ci.match(/persist-credentials: false/g) ?? []).length).toBe(checkouts);
    expect(ci).toContain("select(.title ==");
    expect(ci).toContain("in:title");
    expect(ci).not.toContain("--limit 1000");
    const example = read("docs/examples/github-actions-daily-report.yml");
    expect(example).toContain("concurrency:");
    expect(example).toContain("cancel-in-progress: false");
  });

  it("check-docsは判定65の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs65-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["gitignore後戻り", ".gitignore", ".cursor/mcp.json\n", ""],
        ["CI資格情報後戻り", ".github/workflows/ci.yml",
          "        with: {persist-credentials: false}\n", ""],
        ["daily未発送期間明記削除", "docs/scheduled-report.md",
          "期間より前に注文された未発送は含みません", "未発送を数えます"],
        ["Actions例concurrency削除", "docs/examples/github-actions-daily-report.yml",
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
