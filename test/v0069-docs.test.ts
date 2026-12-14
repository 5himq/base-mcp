/** 判定72 文書・配布の回帰テスト（候補1417〜1427）。 */
import { describe, it, expect } from "vitest";
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { parseCliArgs } from "../src/cli.js";
import { buildDoctor } from "../src/practical.js";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const run = (cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env });
  return { ok: r.status === 0, status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) =>
  run("node", args, cwd, env);

describe("判定72 文書・配布", () => {
  it("1417 --readonly値付き形式をCLIで許可し、不正値は明示エラーにする", () => {
    expect(parseCliArgs(["--readonly"]).readonly).toBe(true);
    expect(parseCliArgs(["--readonly=1"]).readonly).toBe(true);
    expect(parseCliArgs(["--readonly=true"]).readonly).toBe(true);
    expect(parseCliArgs(["--readonly=0"]).readonly).toBe(false);
    expect(parseCliArgs(["--readonly=false"]).readonly).toBe(false);
    expect(() => parseCliArgs(["--readonly=yes"])).toThrow(/--readonly の値が不正です/);
    expect(() => parseCliArgs(["--readonly="])).toThrow(/--readonly の値が不正です/);
    expect(parseCliArgs(["--readonly=TRUE"]).readonly).toBe(true); // 判定75 #1546でenvと統一し大文字小文字不問
    // =false でも指定ありとして単発モード排他に掛かる
    expect(() => parseCliArgs(["--version", "--readonly=false"])).toThrow(/併用できません/);
    // CLI経由: --readonly=false は環境変数より優先され、doctor表示も実起動と一致する
    const doctor = runNode([join(root, "dist/index.js"), "--doctor", "--mock", "--readonly=false"],
      root, { ...process.env, BASE_MCP_READONLY: "1" });
    expect(doctor.ok).toBe(true);
    expect(JSON.parse(doctor.out).configuration.readonly).toBe(false);
    const bad = runNode([join(root, "dist/index.js"), "--readonly=yes", "--mock"], root);
    expect(bad.ok).toBe(false);
    expect(bad.out).toContain("--readonly の値が不正です");
    expect(bad.out).not.toContain("yes");
    const help = runNode([join(root, "dist/index.js"), "--help"], root);
    expect(help.out).toContain("--readonly[=1|true|0|false]");
    expect(read("docs/setup-guide.md")).toContain("`--readonly=0` / `--readonly=false`（無効）も可");
  });

  it("1418 レシピB-1/B-2にreadonly前提注記がある", () => {
    const recipes = read("docs/recipes.md");
    expect(recipes).toContain("`update_item` は `--readonly` では登録されません");
    expect(recipes).toContain("`set_shop_memo` / `cancel_order` / `dispatch_order` は `--readonly` では登録されません");
  });

  it("1419 配布物実行スモークがverify:distributionとCIにある", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["verify:distribution"]).toContain("check-distribution-smoke");
    expect(pkg.scripts["verify:distribution:prebuilt"]).toContain("check-distribution-smoke");
    expect(read(".github/workflows/ci.yml")).toContain("run: npm run check-distribution-smoke");
    const smoke = read("scripts/check-distribution-smoke.mjs");
    for (const needle of ['"--version"', '"--self-test"', '"--dry-run"',
      "extractTarGz", "extractZip", "base-mcp-jp-daily-report"])
      expect(smoke).toContain(needle);
  });

  it("1420 dist導出とtsconfigが.d.ts/.test.ts/.spec.tsを除外する", () => {
    for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"]) {
      expect(read(f)).toContain('!f.endsWith(".d.ts")');
      expect(read(f)).toContain('!f.endsWith(".test.ts")');
      expect(read(f)).toContain('!f.endsWith(".spec.ts")');
    }
    const tsconfig = JSON.parse(read("tsconfig.json"));
    expect(tsconfig.exclude).toEqual(expect.arrayContaining(
      ["src/**/*.d.ts", "src/**/*.test.ts", "src/**/*.spec.ts"]));
  });

  it("1421 check-docs抽出正規表現が数字入り名前に対応する", () => {
    const docs = read("scripts/check-docs.mjs");
    expect(docs).toContain('promptIf\\("[a-z0-9_]+",\\[');
    expect(docs).not.toContain("[a-z_]+");
  });

  it("1422 check-api-specがHEAD等の新メソッドを検出する", async () => {
    expect(read("scripts/check-api-spec.mjs")).toContain("PATCH|HEAD|OPTIONS|TRACE");
    // 判定77 #1639: 抽出が実装済みの半数未満だと解析失敗になるため、
    // 実装済み全件＋新メソッドの形で差分検出を確認する。
    const implemented = [...read("scripts/check-api-spec.mjs")
      .matchAll(/"((?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE) \/api\/[^"]+)"/g)]
      .map((m) => `<p>${m[1]}</p>`).join("");
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(implemented
        + "<p>HEAD /api/items</p><p>OPTIONS /api/orders/search</p><p>TRACE /api/user</p>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as any).port;
      const res = await new Promise<{ status: number; out: string }>((resolve) => {
        execFile("node", [join(root, "scripts/check-api-spec.mjs")],
          { cwd: root, encoding: "utf8",
            env: { ...process.env, BASE_API_REFERENCE_URL: `http://127.0.0.1:${port}/reference/` } },
          (err: any, stdout, stderr) =>
            resolve({ status: err?.code ?? 0, out: `${stdout}${stderr}` }));
      });
      expect(res.status).toBe(1); // 差分あり
      expect(res.out).toContain("+ HEAD /api/items");
      expect(res.out).toContain("+ OPTIONS /api/orders/search");
      expect(res.out).toContain("+ TRACE /api/user");
    } finally {
      server.close();
    }
  });

  it("1423 CIのIssue検索はタイトル検索＋完全一致で上限見落としをしない", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain('--search "\\"${title}\\" in:title"');
    expect(ci).toContain("select(.title ==");
    expect(ci).not.toContain("--limit 1000");
  });

  it("1424 server.jsonにreadonly解除不可の日英明記がある", () => {
    const sj = JSON.parse(read("server.json"));
    const desc = sj.packages[0].environmentVariables
      .find((e: any) => e.name === "BASE_MCP_READONLY").description;
    expect(desc).toContain("この変数を0/falseにしても読み取り専用は解除されません");
    expect(desc).toContain("setting this variable to 0/false does not disable read-only mode");
    expect(runNode([join(root, "scripts/check-server-json.mjs")], root).ok).toBe(true);
  });

  it("1425 同梱文書へのREADMEリンクは相対で、方針文面も実態どおり", () => {
    const bundled = ["README.md", "README.en.md", "SUPPORT.md", "SECURITY.md",
      "CHANGELOG.md", "LICENSE", "docs/tools.md", "docs/setup-guide.md", "docs/README.md"];
    for (const f of ["README.md", "README.en.md"]) {
      const text = read(f);
      for (const b of bundled)
        expect(text, `${f} -> ${b}`)
          .not.toContain(`](https://github.com/5himq/base-mcp-jp/blob/main/${b})`);
      expect(text).toContain("](docs/tools.md)");
      expect(text).toContain("](docs/setup-guide.md)");
      // 非同梱docsはmain最新への絶対リンクのまま
      expect(text).toContain("](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md)");
    }
    expect(read("README.md")).toContain("npm tarballに同梱される文書");
    expect(read("README.en.md")).toContain("links to documents bundled in the npm tarball");
    expect(read("README.md")).toContain("MCPに対応したAIならどれでも");
  });

  it("1426 公開ゲートの清浄検査と公開順序がある", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.prepublishOnly).toContain("check-clean-tree");
    const contrib = read("CONTRIBUTING.md");
    const order = ["**版上げ**", "**CI**", "**公開**", "**Release**", "**レジストリ**"]
      .map((n) => contrib.indexOf(n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean72-"));
    try {
      // 判定77 #1646: git管理外は既定で失敗し、警告スキップは
      // 明示フラグ --allow-skip の場合だけ（ローカル検証用）。
      mkdirSync(join(dir, "plain/scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-clean-tree.mjs"),
        join(dir, "plain/scripts/check-clean-tree.mjs"));
      const plain = runNode([join(dir, "plain/scripts/check-clean-tree.mjs")], join(dir, "plain"));
      expect(plain.ok).toBe(false);
      expect(plain.out).toContain("--allow-skip");
      const plainSkip = runNode(
        [join(dir, "plain/scripts/check-clean-tree.mjs"), "--allow-skip"], join(dir, "plain"));
      expect(plainSkip.ok).toBe(true);
      expect(plainSkip.out).toContain("スキップします");

      // git管理下では未コミット変更で落ち、清浄なら通る
      const repo = join(dir, "repo");
      mkdirSync(join(repo, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-clean-tree.mjs"),
        join(repo, "scripts/check-clean-tree.mjs"));
      const git = (args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
      git(["init", "-q", "-b", "main"]);
      git(["config", "user.email", "test@example.invalid"]);
      git(["config", "user.name", "test"]);
      writeFileSync(join(repo, "a.txt"), "a\n");
      git(["add", "."]);
      git(["commit", "-q", "-m", "init"]);
      // upstream未設定の清浄ツリーは既定で失敗し、--allow-skipでのみ通る（判定77 #1646）
      expect(runNode([join(repo, "scripts/check-clean-tree.mjs")], repo).ok).toBe(false);
      expect(runNode([join(repo, "scripts/check-clean-tree.mjs"), "--allow-skip"], repo).ok).toBe(true);
      writeFileSync(join(repo, "b.txt"), "b\n");
      const dirty = runNode([join(repo, "scripts/check-clean-tree.mjs")], repo);
      expect(dirty.ok).toBe(false);
      expect(dirty.out).toContain("作業ツリーが清浄ではありません");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("1427 doctorがプロファイル正規化と開発用env既知化で実起動と一致する", () => {
    const token = { BASE_ACCESS_TOKEN: "1234567890abc" };
    expect(buildDoctor({ ...token, BASE_MCP_TOOL_PROFILE: " Orders " }, "22.0.0").ok).toBe(true);
    expect(buildDoctor(token, "22.0.0", ["--profile=CATALOG"]).ok).toBe(true);
    expect(buildDoctor({ ...token, BASE_MCP_TOOL_PROFILE: "bogus" }, "22.0.0").ok).toBe(false);
    const dev = buildDoctor(
      { ...token, BASE_API_REFERENCE_URL: "https://apiv2.thebase.com/docs/reference/" },
      "22.0.0");
    expect(dev.findings.some((f) => f.code === "unknown_env")).toBe(false);
    expect(buildDoctor({ ...token, BASE_MCP_READONLY: "1" }, "22.0.0",
      ["--readonly=false"]).configuration.readonly).toBe(false);
    expect(buildDoctor(token, "22.0.0",
      ["--profile= Readonly "]).configuration.readonly).toBe(true);
  });

  it("check-docsは判定72の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs72-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["レシピ注記の後戻り", "docs/recipes.md",
          "`update_item` は `--readonly` では登録されません", "`update_item` は登録されます"],
        ["スモーク配線の後戻り", ".github/workflows/ci.yml",
          "run: npm run check-distribution-smoke", "run: echo smoke"],
        ["tsconfig除外の後戻り", "tsconfig.json",
          '"src/**/*.d.ts",', ""],
        ["数字入り抽出の後戻り", "scripts/check-docs.mjs",
          'promptIf\\("[a-z0-9_]+",\\[', 'promptIf\\("[a-z_]+",\\['],
        ["解除不可検査の後戻り", "scripts/check-server-json.mjs",
          "この変数を0/falseにしても読み取り専用は解除されません", "解除できます"],
        ["同梱リンク相対化の後戻り", "README.md",
          "](docs/tools.md)", "](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md)"],
        ["清浄検査の後戻り", "package.json",
          "node scripts/check-clean-tree.mjs && ", ""],
        ["doctor既知envの後戻り", "src/practical.ts",
          '"BASE_API_REFERENCE_URL",', ""],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        expect(runNode([docs], dir).ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
