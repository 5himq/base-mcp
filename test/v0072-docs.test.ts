/** 判定75 文書・配布の回帰テスト（候補1553〜1561）。 */
import { describe, it, expect } from "vitest";
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const run = (cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env });
  return { ok: r.status === 0, status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) =>
  run("node", args, cwd, env);
const runNodeAsync = (args: string[], cwd: string, env: NodeJS.ProcessEnv) =>
  new Promise<{ ok: boolean; status: number; out: string }>((resolve) => {
    const child = spawn("node", args, { cwd, env });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (status) => resolve({ ok: status === 0, status: status ?? 1, out }));
  });

// 最小ZIP（stored）ライター: smoke の展開検査を実物で試すため。
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = (buf: Buffer) => {
  let crc = -1;
  for (const byte of buf) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
};
const makeZip = (entries: Array<{ name: string; localName?: string; data: Buffer }>) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const localName = Buffer.from(e.localName ?? e.name, "utf8");
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    locals.push(local, localName, e.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + localName.length + e.data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
};

describe("判定75 文書・配布", () => {
  it("#1553 smoke展開は正規化重複とローカルヘッダ名不一致を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-smoke75-"));
    try {
      const version = JSON.parse(read("package.json")).version;
      const pkg = {
        name: "base-mcp-jp", version,
        bin: {
          "base-mcp-jp": "dist/index.js",
          "base-mcp-jp-daily-report": "scripts/daily-report.mjs",
        },
        files: ["dist", "README.md", "README.en.md", "llms.txt", "LICENSE",
          "scripts/daily-report.mjs", "icon.png", "SUPPORT.md", "CHANGELOG.md",
          "SECURITY.md", "server.json", "manifest.json", "docs/tools.md",
          "docs/setup-guide.md", "docs/README.md"],
      };
      const pkgJson = Buffer.from(JSON.stringify(pkg, null, 2));
      const entry = Buffer.from(
        "#!/usr/bin/env node\n"
        + "import { readFileSync } from \"node:fs\";\n"
        + "const v = JSON.parse(readFileSync(new URL(\"../package.json\", import.meta.url), \"utf8\")).version;\n"
        + "if (process.argv.includes(\"--self-test\")) console.log(JSON.stringify({ ok: true }));\n"
        + "else console.log(`base-mcp-jp ${v}`);\n");
      const daily = Buffer.from(
        "#!/usr/bin/env node\n"
        + "import { readFileSync } from \"node:fs\";\n"
        + "const v = JSON.parse(readFileSync(new URL(\"../package.json\", import.meta.url), \"utf8\")).version;\n"
        + "console.log(`base-mcp-jp-daily-report ${v}`);\n");
      const manifest = Buffer.from(JSON.stringify({
        name: "base-mcp-jp", version,
        server: { type: "node", entry_point: "dist/index.js",
          mcp_config: { command: "node",
            args: ["${__dirname}/dist/index.js", "--readonly"],
            env: { BASE_ACCESS_TOKEN: "${user_config.base_access_token}" } } },
        user_config: { base_access_token: { type: "string", required: true, sensitive: true } },
      }));
      // 判定78: smokeは明示許可集合ちょうど＋src由来dist＋manifest厳格
      // 照合のため、最小fixtureも同梱物一式を実在させる。
      const bundleFiles: Record<string, Buffer> = {
        "README.md": Buffer.from("readme\n"),
        "README.en.md": Buffer.from("readme en\n"),
        "llms.txt": Buffer.from("llms\n"),
        "LICENSE": Buffer.from("MIT\n"),
        "icon.png": Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        "SUPPORT.md": Buffer.from("support\n"),
        "CHANGELOG.md": Buffer.from("changelog\n"),
        "SECURITY.md": Buffer.from("security\n"),
        "server.json": Buffer.from("{}"),
        "docs/tools.md": Buffer.from("tools\n"),
        "docs/setup-guide.md": Buffer.from("setup\n"),
        "docs/README.md": Buffer.from("index\n"),
      };
      for (const d of ["dist", "scripts", "node_modules", "docs", "src"])
        mkdirSync(join(dir, d), { recursive: true });
      writeFileSync(join(dir, "package.json"), pkgJson);
      writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ packages: {} }));
      writeFileSync(join(dir, "manifest.json"), manifest);
      writeFileSync(join(dir, "src/index.ts"), "export {};\n");
      writeFileSync(join(dir, "dist/index.js"), entry);
      writeFileSync(join(dir, "scripts/daily-report.mjs"), daily);
      for (const [name, data] of Object.entries(bundleFiles))
        writeFileSync(join(dir, name), data);
      cpSync(join(root, "scripts/check-distribution-smoke.mjs"),
        join(dir, "scripts/check-distribution-smoke.mjs"));
      const smoke = join(dir, "scripts/check-distribution-smoke.mjs");
      const mcpbPath = join(dir, `base-mcp-jp-${version}.mcpb`);
      const baseEntries = [
        "manifest.json", "package.json", "README.md", "README.en.md",
        "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
        "icon.png", "scripts/daily-report.mjs", "dist/index.js",
      ].map((name) => ({ name, data: name === "manifest.json" ? manifest
        : name === "package.json" ? pkgJson
        : name === "dist/index.js" ? entry
        : name === "scripts/daily-report.mjs" ? daily
        : bundleFiles[name] }));

      // 正常な束は合格する
      writeFileSync(mcpbPath, makeZip(baseEntries));
      const good = runNode([smoke], dir);
      expect(good.ok, good.out).toBe(true);

      // 正規化すると同名になる重複エントリ（内容同一でも拒否）
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "dist/./index.js", data: entry },
      ]));
      const dup = runNode([smoke], dir);
      expect(dup.ok, dup.out).toBe(false);
      expect(dup.out).toContain("不正なパス");

      // ローカルヘッダと中央ディレクトリで名前が違うエントリ
      writeFileSync(mcpbPath, makeZip(baseEntries.map((e) =>
        e.name === "dist/index.js" ? { ...e, localName: "dist/evil.js" } : e)));
      const mismatch = runNode([smoke], dir);
      expect(mismatch.ok, mismatch.out).toBe(false);
      expect(mismatch.out).toContain("ローカルヘッダ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("#1554/#1555 pack-mcpbは正規化重複を拒否し、ディレクトリ許可とmode正規化を持つ", () => {
    const pack = read("scripts/pack-mcpb.mjs");
    expect(pack).toContain('nameParts.includes(".")');
    expect(pack).toContain('nameParts.includes("")');
    expect(pack).toContain("isAllowedDir");
    expect(pack).toContain("chmodSync(join(stage, f)");
    expect(pack).toContain("0o755 : 0o644");
  });

  it("#1556 check-server-jsonは形状不正でも検証エラー一覧で終わる", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-sj75-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-server-json.mjs"),
        join(dir, "scripts/check-server-json.mjs"));
      for (const f of ["package.json", "manifest.json", "icon.png"])
        cpSync(join(root, f), join(dir, f));
      const sj = JSON.parse(read("server.json"));
      sj.packages[0].environmentVariables = {};
      writeFileSync(join(dir, "server.json"), JSON.stringify(sj));
      const res = runNode([join(dir, "scripts/check-server-json.mjs")], dir);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("server.json検証失敗");
      expect(res.out).not.toContain("TypeError");
      expect(res.out).not.toMatch(/\n\s+at /);

      const sj2 = JSON.parse(read("server.json"));
      sj2.packages[0].environmentVariables = [null, { name: "BASE_ACCESS_TOKEN", description: 123 }];
      sj2.icons = "not-an-array";
      writeFileSync(join(dir, "server.json"), JSON.stringify(sj2));
      const manifest = JSON.parse(read("manifest.json"));
      manifest.description = 456;
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
      const res2 = runNode([join(dir, "scripts/check-server-json.mjs")], dir);
      expect(res2.ok).toBe(false);
      expect(res2.out).toContain("server.json検証失敗");
      expect(res2.out).not.toContain("TypeError");
      expect(res2.out).not.toMatch(/\n\s+at /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("#1557 check-packは前提形状不正でも理由1行で終わる", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack75-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-pack.mjs"), join(dir, "scripts/check-pack.mjs"));
      writeFileSync(join(dir, "package.json"),
        JSON.stringify({ name: "base-mcp-jp", version: "0.0.0", files: 123, bin: {} }));
      const res = runNode([join(dir, "scripts/check-pack.mjs")], dir);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("実行できません");
      expect(res.out).not.toContain("TypeError");
      expect(res.out).not.toMatch(/\n\s+at /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("#1558 日付書式はen-CA依存でなく部品から組み立てる", () => {
    expect(read("scripts/daily-report.mjs")).not.toContain('"en-CA"');
    expect(read("scripts/daily-report.mjs")).toContain("formatToParts");
    expect(read("scripts/check-docs.mjs")).toContain("todayParts");
    const res = runNode([join(root, "scripts/daily-report.mjs"), "--dry-run"], root);
    expect(res.ok, res.out).toBe(true);
    expect(res.out).toMatch(/\d{4}-\d{2}-\d{2}〜\d{4}-\d{2}-\d{2}/);
  });

  it("#1559 check-clean-treeはローカルupstreamで合格と言わない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean75-"));
    // 判定78: 正常系は同梱物HEAD追跡・main・正規origin・CI合格まで要る。
    // CI結論はlocalhostの偽API、originはinsteadOfでローカルbareへ寄せる。
    let headSha = "";
    const ciServer = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ workflow_runs: [{
        name: "CI", head_sha: headSha, status: "completed", conclusion: "success",
      }] }));
    });
    await new Promise<void>((resolve) => ciServer.listen(0, "127.0.0.1", resolve));
    try {
      const git = (args: string[], cwd = dir) => run("git", args, cwd);
      expect(git(["init", "-q", "-b", "main"]).ok).toBe(true);
      git(["config", "user.email", "t@example.invalid"]);
      git(["config", "user.name", "t"]);
      for (const d of ["scripts", "docs", "src"])
        mkdirSync(join(dir, d), { recursive: true });
      cpSync(join(root, "scripts/check-clean-tree.mjs"),
        join(dir, "scripts/check-clean-tree.mjs"));
      writeFileSync(join(dir, "package.json"), JSON.stringify({
        name: "base-mcp-jp", version: "0.0.0", files: ["dist", "README.md"],
      }));
      writeFileSync(join(dir, "README.md"), "readme\n");
      writeFileSync(join(dir, "docs/README.md"), "index\n");
      writeFileSync(join(dir, "src/index.ts"), "export {};\n");
      writeFileSync(join(dir, "a.txt"), "x");
      git(["add", "."]);
      expect(git(["commit", "-qm", "init"]).ok).toBe(true);
      git(["checkout", "-qb", "feature"]);
      git(["branch", "--set-upstream-to=main", "feature"]);
      // 判定77 #1646: ローカルupstreamは既定で失敗し、警告スキップは
      // 明示フラグ --allow-skip の場合だけ（合格とは言わない）。
      const local = runNode([join(dir, "scripts/check-clean-tree.mjs")], dir);
      expect(local.ok, local.out).toBe(false);
      expect(local.out).toContain("リモート追跡ブランチではありません");
      expect(local.out).not.toContain("チェック合格");
      const localSkip = runNode(
        [join(dir, "scripts/check-clean-tree.mjs"), "--allow-skip"], dir);
      expect(localSkip.ok, localSkip.out).toBe(true);
      expect(localSkip.out).toContain("スキップします");
      expect(localSkip.out).not.toContain("チェック合格");

      // リモート追跡upstreamでは従来どおり一致で合格する
      const bare = join(dir, "..", `bare75-${Date.now()}.git`);
      try {
        expect(git(["init", "-q", "--bare", bare], tmpdir()).ok).toBe(true);
        git(["remote", "add", "origin", bare]);
        git(["checkout", "-q", "main"]);
        expect(git(["push", "-q", "origin", "main"]).ok).toBe(true);
        git(["branch", "--set-upstream-to=origin/main", "main"]);
        git(["remote", "set-url", "origin",
          "https://github.com/5himq/base-mcp-jp.git"]);
        headSha = git(["rev-parse", "HEAD"]).out.trim();
        const addr = ciServer.address() as { port: number };
        const remote = await runNodeAsync(
          [join(dir, "scripts/check-clean-tree.mjs")], dir, {
            ...process.env,
            CHECK_CLEAN_TREE_CI_API_BASE: `http://127.0.0.1:${addr.port}`,
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`,
            GIT_CONFIG_VALUE_0: "https://github.com/5himq/base-mcp-jp.git",
          });
        expect(remote.ok, remote.out).toBe(true);
        expect(remote.out).toContain("チェック合格");
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    } finally {
      ciServer.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000); // 判定77 #1646 ls-remote照合追加のため

  it("#1560 README.enに監査HMAC鍵とトークンファイル絶対パスの案内がある", () => {
    const en = read("README.en.md");
    expect(en).toContain("BASE_MCP_AUDIT_HMAC_KEY");
    expect(en).toContain("16 or more characters");
    expect(en).toContain("absolute path");
    expect(en).toContain("BASE_MCP_AUDIT_LOG");
    // 日本語版の同内容が消えていないこと
    expect(read("README.md")).toContain("BASE_MCP_AUDIT_HMAC_KEY");
  });

  it("#1561 CIはNode 20導入形でdaily-report binも実行する", () => {
    const ci = read(".github/workflows/ci.yml");
    const runtimeJob = ci.split("runtime-node20:")[1]?.split("\n  api-spec:")[0] ?? "";
    expect(runtimeJob).toContain(
      '"$RUNNER_TEMP/node20-install/node_modules/.bin/base-mcp-jp-daily-report" --version');
    expect(runtimeJob).toContain(
      '"$RUNNER_TEMP/node20-install/node_modules/.bin/base-mcp-jp-daily-report" --dry-run');
  });

  it("check-docsは判定75の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs75-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);

      const mutations: Array<[string, string, string, string]> = [
        ["README.enのHMAC案内削除", "README.en.md",
          "BASE_MCP_AUDIT_HMAC_KEY", "BASE_MCP_AUDIT_HMAC"],
        ["CIのdaily-report導入実行削除", ".github/workflows/ci.yml",
          "node20-install/node_modules/.bin/base-mcp-jp-daily-report",
          "node20-install/node_modules/.bin/base-mcp-jp"],
        ["clean-treeのリモート判定削除", "scripts/check-clean-tree.mjs",
          'startsWith("refs/remotes/")', 'startsWith("refs/")'],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.split(from).join(to));
        expect(runNode([docs], dir).ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }
      expect(runNode([docs], dir).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
