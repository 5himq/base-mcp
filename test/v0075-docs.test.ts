/** 判定78 文書・配布の回帰テスト（0.0.75配布・文書実装17件）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";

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

type ZipEntry = {
  name: string; data: Buffer; flags?: number; localFlags?: number;
  creatorOs?: number; extAttr?: number; diskStart?: number;
};
const makeZip = (entries: ZipEntry[]) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.localFlags ?? e.flags ?? 0, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, e.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(((e.creatorOs ?? 3) << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.flags ?? 0, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(e.diskStart ?? 0, 34);
    central.writeUInt32LE(e.extAttr ?? 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + e.data.length;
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

const pngChunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

describe("判定78 文書・配布", () => {
  it("1 利用者導入はnpx --ignore-scripts形式にそろう", () => {
    const files = ["README.md", "README.en.md", "CONTRIBUTING.md", "SUPPORT.md",
      "llms.txt", "index.html", "manifest.json",
      "docs/examples/github-actions-daily-report.yml",
      "docs/scheduled-report.md", "docs/setup-guide.md", "docs/mcpb-and-mock.md",
      "docs/security-scheduler.md", "docs/webhook-receiver.md",
      ".github/ISSUE_TEMPLATE/bug_report.yml",
      ".github/ISSUE_TEMPLATE/question.yml"];
    for (const f of files) {
      const text = read(f);
      expect(text, f).not.toMatch(/npx -y (?:base-mcp-jp|--package)/);
      expect(text, f).not.toMatch(/\["-y", "base-mcp-jp/);
    }
    expect(read("README.md")).toContain("install scriptを実行せずに取得・起動する形");
    expect(read("README.md")).toContain('["-y", "--ignore-scripts", "base-mcp-jp", "--readonly"]');
    expect(read("docs/examples/github-actions-daily-report.yml"))
      .toContain("npx -y --ignore-scripts --package base-mcp-jp@");
    const contrib = read("CONTRIBUTING.md");
    expect(contrib).toContain("npm ci --ignore-scripts");
    expect(contrib).not.toMatch(/npm ci(?! --ignore-scripts)/);
    // print-config生成結果のCI照合も新形式（生成本体はsrc側）
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain('eq(s.args,["-y","--ignore-scripts","base-mcp-jp","--readonly"])');
    expect(ci).toContain('args = [\\"-y\\",\\"--ignore-scripts\\",\\"base-mcp-jp\\",\\"--readonly\\"]');
    expect(read("scripts/pack-mcpb.mjs")).toContain('"-y", "--ignore-scripts", MCPB_CLI');
  });

  it("2/3 check-clean-treeは同梱物追跡・同一性・CI結論を機械確認する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean78-"));
    const bare = join(dir, "..", `bare78-${Date.now()}.git`);
    let ciConclusion = "failure";
    let headSha = "";
    const server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ workflow_runs: [{
        name: "CI", head_sha: headSha, status: "completed",
        conclusion: ciConclusion,
      }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const git = (args: string[], cwd = dir) => run("git", args, cwd);
      expect(git(["init", "-q", "-b", "main"]).ok).toBe(true);
      git(["config", "user.email", "t@example.invalid"]);
      git(["config", "user.name", "t"]);
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "docs"), { recursive: true });
      mkdirSync(join(dir, "src"), { recursive: true });
      cpSync(join(root, "scripts/check-clean-tree.mjs"),
        join(dir, "scripts/check-clean-tree.mjs"));
      const script = join(dir, "scripts/check-clean-tree.mjs");
      writeFileSync(join(dir, "package.json"), JSON.stringify({
        name: "base-mcp-jp", version: "0.0.0",
        files: ["dist", "README.md", "docs/tools.md"],
      }));
      writeFileSync(join(dir, "README.md"), "readme\n");
      writeFileSync(join(dir, "docs/README.md"), "index\n");
      writeFileSync(join(dir, "src/index.ts"), "export {};\n");
      writeFileSync(join(dir, ".gitignore"), "dist/\ndocs/tools.md\n");
      git(["add", "."]);
      expect(git(["commit", "-qm", "init"]).ok).toBe(true);
      expect(git(["init", "-q", "--bare", "-b", "main", bare], tmpdir()).ok).toBe(true);
      git(["remote", "add", "origin", bare]);
      expect(git(["push", "-q", "origin", "main"]).ok).toBe(true);
      git(["branch", "--set-upstream-to=origin/main", "main"]);

      // 2: 無視された未追跡の同梱ファイル（statusは清浄に見える）
      writeFileSync(join(dir, "docs/tools.md"), "tools\n");
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("無視された未追跡の同梱ファイル");
      // 追跡してpushすれば同梱物検査は通る（次はorigin同一性で落ちる）
      git(["add", "-f", "docs/tools.md"]);
      expect(git(["commit", "-qm", "tools"]).ok).toBe(true);
      expect(git(["push", "-q", "origin", "main"]).ok).toBe(true);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("origin URLが正規リポジトリ");

      // 3: main以外のブランチからは公開できない
      git(["checkout", "-qb", "feature"]);
      git(["branch", "--set-upstream-to=origin/main", "feature"]);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("公開はmainブランチから");
      git(["checkout", "-q", "main"]);

      // 2: dist配下のsrc対応外ファイルも拒否する
      mkdirSync(join(dir, "dist"), { recursive: true });
      writeFileSync(join(dir, "dist/evil.js"), "evil\n");
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("無視された未追跡の同梱ファイル");
      rmSync(join(dir, "dist"), { recursive: true, force: true });

      // 3: 正規origin＋CI結論（API差し替えはlocalhostのみ）
      git(["remote", "set-url", "origin",
        "https://github.com/5himq/base-mcp-jp.git"]);
      headSha = git(["rev-parse", "HEAD"]).out.trim();
      const addr = server.address() as { port: number };
      const env = {
        ...process.env,
        CHECK_CLEAN_TREE_CI_API_BASE: `http://127.0.0.1:${addr.port}`,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`,
        GIT_CONFIG_VALUE_0: "https://github.com/5himq/base-mcp-jp.git",
      };
      let resAsync = await runNodeAsync([script], dir, env);
      expect(resAsync.ok, resAsync.out).toBe(false);
      expect(resAsync.out).toContain("CI合格を確認できません");
      ciConclusion = "success";
      resAsync = await runNodeAsync([script], dir, env);
      expect(resAsync.ok, resAsync.out).toBe(true);
      expect(resAsync.out).toContain("CI合格を確認");
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(bare, { recursive: true, force: true });
    }
  }, 120000);

  it("4/5 smokeは環境最小化・明示許可集合・manifest厳格照合", () => {
    const smoke = read("scripts/check-distribution-smoke.mjs");
    expect(smoke).toContain("子プロセス環境は許可集合だけに最小化");
    expect(smoke).toContain("npm_config_cache");
    expect(smoke).toContain('"/usr/local/bin", "/usr/bin", "/bin"');
    expect(smoke).not.toContain("Object.entries(process.env).filter");
    expect(smoke).not.toContain("...process.env");
    expect(smoke).toContain("EXPECTED_TARBALL_FILES");
    expect(smoke).toContain("期待集合は明示許可集合");
    expect(smoke).not.toContain("copyList.filter((f) => existsSync");
    expect(smoke).toContain(
      'JSON.stringify(mcpbArgs)\n        !== JSON.stringify(["${__dirname}/dist/index.js", "--readonly"])');
    expect(smoke).toContain(
      'manifestEnv.BASE_ACCESS_TOKEN !== "${user_config.base_access_token}"');
    expect(smoke).toContain('tokenConfig?.type !== "string"');
  });

  it("6 未対応src拡張子をcheck-packが明示拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-ext78-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git|test)(\/|$)/.test(src.slice(root.length)),
      });
      writeFileSync(join(dir, "src/extra.mts"), "export {};\n");
      const res = runNode([join(dir, "scripts/check-pack.mjs"), "--prebuilt"], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("src/extra.mts の拡張子は未対応です");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const f of ["scripts/pack-mcpb.mjs", "scripts/check-distribution-smoke.mjs"])
      expect(read(f), f).toContain("拡張子は未対応です");
  }, 120000);

  it("7/12 pack-mcpbはZIP種別・mode・開始ディスク・フラグ差・秘密ファイルを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-zip78-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git|test)(\/|$)/.test(src.slice(root.length)),
      });
      const pack = join(dir, "scripts/pack-mcpb.mjs");
      const shimDir = join(dir, "shim");
      mkdirSync(shimDir, { recursive: true });
      writeFileSync(join(shimDir, "npm"), "#!/usr/bin/env node\nprocess.exit(0);\n");
      chmodSync(join(shimDir, "npm"), 0o755);
      const env = { ...process.env, PATH: `${shimDir}:${process.env.PATH}` };
      // src対応のdistが未ビルドでも通るよう、複写先で不足分を補う
      for (const f of readdirSync(join(dir, "src"))) {
        if (!f.endsWith(".ts") || f.endsWith(".d.ts")) continue;
        const js = join(dir, "dist", f.replace(/\.ts$/, ".js"));
        if (!existsSync(js)) writeFileSync(js, "export {};\n");
      }
      const distFiles = readdirSync(join(dir, "dist"))
        .filter((n) => n.endsWith(".js")).sort();
      const goodEntries: ZipEntry[] = [
        ...["manifest.json", "package.json", "README.md", "README.en.md",
          "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
          "icon.png", "scripts/daily-report.mjs"]
          .map((name) => ({ name, data: readFileSync(join(root, name)) })),
        ...distFiles.map((n) => ({
          name: `dist/${n}`, data: readFileSync(join(dir, "dist", n)),
        })),
        { name: "node_modules/@modelcontextprotocol/sdk/package.json",
          data: Buffer.from("{}") },
        { name: "node_modules/zod/package.json", data: Buffer.from("{}") },
      ];
      const fakeNpx = (zip: Buffer) => {
        writeFileSync(join(shimDir, "crafted.zip"), zip);
        writeFileSync(join(shimDir, "npx"),
          "#!/usr/bin/env node\n"
          + "import fs from 'node:fs';import path from 'node:path';"
          + "const here=path.dirname(new URL(import.meta.url).pathname);"
          + "if(process.argv.includes('pack'))"
          + "fs.copyFileSync(path.join(here,'crafted.zip'),process.argv[process.argv.length-1]);\n");
        chmodSync(join(shimDir, "npx"), 0o755);
      };
      fakeNpx(makeZip(goodEntries));
      let res = runNode([pack, join(dir, "out.mcpb")], dir, env);
      expect(res.ok, res.out).toBe(true);

      const mutate = (patch: Partial<ZipEntry>): ZipEntry[] =>
        goodEntries.map((e) => e.name === "manifest.json" ? { ...e, ...patch } : e);
      const cases: Array<[string, ZipEntry[], string]> = [
        // 作成元OSがUnixでなくても特殊種別（シンボリックリンク）を拒否
        ["特殊種別", mutate({ creatorOs: 0, extAttr: (0o120777 << 16) >>> 0 }),
          "通常ファイルでないエントリ"],
        // 名前は通常ファイルだが種別がディレクトリ
        ["名前と種別", mutate({ extAttr: (0o040755 << 16) >>> 0 }),
          "名前と種別が一致しません"],
        // setuid mode（作成元OSによらず）
        ["mode", mutate({ creatorOs: 0, extAttr: (0o104755 << 16) >>> 0 }),
          "mode 4755 が不正です"],
        ["開始ディスク", mutate({ diskStart: 1 }),
          "開始ディスク番号が0ではありません"],
        ["フラグ差", mutate({ flags: 0, localFlags: 8 }),
          "フラグが一致しません"],
        // 12: secrets系・大文字小文字違いの秘密ファイル
        ["secrets", [...goodEntries,
          { name: "secrets.json", data: Buffer.from("{}") }],
          "入れてはいけないファイル"],
        ["大文字秘密", [...goodEntries,
          { name: "AUTH.JSON", data: Buffer.from("{}") }],
          "入れてはいけないファイル"],
        ["大文字env", [...goodEntries,
          { name: "sub/.ENV", data: Buffer.from("x") }],
          "入れてはいけないファイル"],
      ];
      for (const [label, entries, needle] of cases) {
        fakeNpx(makeZip(entries));
        res = runNode([pack, join(dir, "out.mcpb")], dir, env);
        expect(res.ok, `${label}: ${res.out}`).toBe(false);
        expect(res.out, label).toContain(needle);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);

  it("8/9 check-api-specは非表示要素を数えずパス表記ゆれを同一視する", async () => {
    const spec = read("scripts/check-api-spec.mjs");
    const implemented = [...spec.matchAll(/"((?:GET|POST|PUT|DELETE) \/api\/[^"]+)"/g)]
      .map((m) => m[1]);
    expect(implemented.length).toBeGreaterThan(10);
    let html = "";
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address() as { port: number };
      const env = {
        ...process.env,
        BASE_API_REFERENCE_URL: `http://127.0.0.1:${addr.port}/reference/`,
      };
      const visible = implemented.map((e) => {
        if (e === "GET /api/items/{id}") return "<p>GET /api/items/%7Bid%7D</p>";
        if (e === "POST /api/items") return "<p>POST /api/items:</p>";
        return `<p>${e}</p>`;
      }).join("\n");
      html = `<html><body>${visible}`
        + "<div hidden><p>GET /api/hidden_attr</p></div>"
        + '<div style="display: none"><p>GET /api/hidden_style</p></div>'
        + '<div aria-hidden="true"><span>GET /api/hidden_aria</span></div>'
        + "<div style='visibility:hidden'><p>GET /api/hidden_vis</p></div>"
        + "<script>GET /api/in_script</script >"
        + "<style>GET /api/in_style</style >"
        + "</body></html>";
      let res = await runNodeAsync(
        [join(root, "scripts/check-api-spec.mjs")], root, env);
      expect(res.ok, res.out).toBe(true);
      expect(res.out).toContain("差分なし");

      html = `<html><body>${visible}<p>GET /api/visible_extra</p></body></html>`;
      res = await runNodeAsync(
        [join(root, "scripts/check-api-spec.mjs")], root, env);
      expect(res.status, res.out).toBe(1);
      expect(res.out).toContain("+ GET /api/visible_extra");
    } finally {
      server.close();
    }
  }, 60000);

  it("10 PNG未知必須チャンク・IDAT不連続を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-png78-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-server-json.mjs"),
        join(dir, "scripts/check-server-json.mjs"));
      for (const f of ["package.json", "manifest.json", "server.json", "icon.png"])
        cpSync(join(root, f), join(dir, f));
      const script = join(dir, "scripts/check-server-json.mjs");
      expect(runNode([script], dir).ok).toBe(true);
      const icon = readFileSync(join(root, "icon.png"));
      const ihdrEnd = 8 + 12 + 13;
      // 未知必須チャンク（先頭大文字）
      writeFileSync(join(dir, "icon.png"), Buffer.concat([
        icon.subarray(0, ihdrEnd),
        pngChunk("ABCD", Buffer.from([1, 2, 3])),
        icon.subarray(ihdrEnd),
      ]));
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("未知必須チャンク");
      // IDATの間にtEXtを挟んでIDATを再開する（不連続）
      const rows = Buffer.concat(Array.from({ length: 512 },
        () => Buffer.concat([Buffer.from([0]), Buffer.alloc(512 * 4)])));
      const compressed = deflateSync(rows);
      const half = Math.floor(compressed.length / 2);
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(512, 0);
      ihdr.writeUInt32BE(512, 4);
      ihdr[8] = 8; ihdr[9] = 6;
      const makePng = (chunks: Buffer[]) => Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ...chunks, pngChunk("IEND", Buffer.alloc(0)),
      ]);
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", compressed.subarray(0, half)),
        pngChunk("tEXt", Buffer.from("k\0v")),
        pngChunk("IDAT", compressed.subarray(half)),
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("IDAT連続性");
      // 連続IDATは合格する
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", compressed.subarray(0, half)),
        pngChunk("IDAT", compressed.subarray(half)),
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(read("scripts/check-docs.mjs")).toContain("idatEnded");
  }, 60000);

  it("11/17 check-docsはリンク形式と_config上書きキーを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs78-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git|dist|test)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      const readme = read("README.md");
      writeFileSync(join(dir, "README.md"), `${readme}\n`
        + '[題](missing-titled78.md "タイトル")\n'
        + "[参照][ref78]\n\n[ref78]: missing-ref78.md\n"
        + '<a href="missing-html78.md">html</a>\n'
        + "[定義なし][no-def78]\n");
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("missing-titled78.md");
      expect(res.out).toContain("missing-ref78.md");
      expect(res.out).toContain("missing-html78.md");
      expect(res.out).toContain("参照リンク [no-def78] の定義がありません");
      writeFileSync(join(dir, "README.md"), readme);

      writeFileSync(join(dir, "_config.yml"),
        `${read("_config.yml")}include:\n  - package.json\n`);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("許可されていないキー include");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);

  it("12 秘密ファイル除外がignoreと禁止正規表現にそろう", () => {
    for (const f of [".gitignore", ".mcpbignore"]) {
      const lines = read(f).split(/\r?\n/);
      for (const entry of ["[Ss]ecrets.json", "[Ss]ecret.json", "[Tt]oken.json",
          "*.ppk", "*.[Pp][Ee][Mm]", "[Aa]uth.json", "[Cc]redentials*",
          "[Mm][Cc][Pp].json"])
        expect(lines, `${f} に ${entry}`).toContain(entry);
    }
    for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"]) {
      expect(read(f), f).toContain("secrets?\\.(json|ya?ml|toml)");
      expect(read(f), f).toContain("tokens?\\.json");
    }
  });

  it("13 integration-testは識別子の型を検査する", async () => {
    let itemId: unknown = { nested: true };
    const server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/user") res.end(JSON.stringify({ shop: { id: 1 } }));
      else if (req.url?.startsWith("/api/items"))
        res.end(JSON.stringify({ items: [{ id: itemId }] }));
      else if (req.url === "/api/item_categories")
        res.end(JSON.stringify({ item_categories: [{ id: "c1" }] }));
      else if (req.url === "/api/orders/search")
        res.end(JSON.stringify({ orders: [{ unique_key: "k1" }] }));
      else res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address() as { port: number };
      const env = {
        ...process.env,
        BASE_ACCESS_TOKEN: "dummy-token-for-local-test",
        BASE_API_BASE_URL: `http://127.0.0.1:${addr.port}`,
      };
      const script = join(root, "scripts/integration-test.mjs");
      let res = await runNodeAsync([script], root, env);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("FAIL GET /api/items?limit=1");
      itemId = true;
      res = await runNodeAsync([script], root, env);
      expect(res.ok, res.out).toBe(false);
      itemId = 123;
      res = await runNodeAsync([script], root, env);
      expect(res.ok, res.out).toBe(true);
      expect(res.out).toContain("PASS GET /api/items?limit=1");
    } finally {
      server.close();
    }
  }, 60000);

  it("14 daily-reportは通知先をAPI取得前に検証し空白のみは未設定扱い", async () => {
    let hits = 0;
    const server = createServer((req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/api/orders/search")
        res.end(JSON.stringify({ orders: [] }));
      else if (req.url?.startsWith("/api/items"))
        res.end(JSON.stringify({ items: [] }));
      else res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address() as { port: number };
      const baseEnv = {
        ...process.env,
        BASE_ACCESS_TOKEN: "dummy-token-for-local-test",
        BASE_API_BASE_URL: `http://127.0.0.1:${addr.port}`,
      };
      const script = join(root, "scripts/daily-report.mjs");
      let res = await runNodeAsync([script], root,
        { ...baseEnv, BASE_MCP_WEBHOOK_URL: "https://example.invalid/hook" });
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("BASE_MCP_WEBHOOK_URL は");
      expect(hits).toBe(0);
      res = await runNodeAsync([script], root,
        { ...baseEnv, BASE_MCP_WEBHOOK_URL: "   " });
      expect(res.ok, res.out).toBe(true);
      expect(res.out).toContain("売上レポート");
      expect(res.out).not.toContain("Webhookへ通知しました");
      expect(hits).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  }, 60000);

  it("15/16 CI重複回避・開発Node下限・型検査範囲・packageManager", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("push:\n    branches: [main]");
    expect(ci).toContain("dev-node-floor:");
    expect(ci).toContain("node-version-file: .nvmrc");
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.packageManager).toMatch(/^npm@\d+\.\d+\.\d+$/);
    expect(pkg.scripts.typecheck).toBe(
      "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.scripts.json");
    expect(JSON.parse(read("tsconfig.json")).include).toEqual(["src"]);
    const scriptsTs = JSON.parse(read("tsconfig.scripts.json"));
    expect(scriptsTs.include).toEqual(["scripts/*.mjs"]);
    expect(scriptsTs.compilerOptions.checkJs).toBe(true);
    const contrib = read("CONTRIBUTING.md");
    expect(contrib).toContain("`test/` は型検査の範囲外です");
    expect(contrib).toContain("`packageManager` 宣言が正本");
    // scripts型検査が実際に通ること
    const tsc = join(root, "node_modules/typescript/bin/tsc");
    if (existsSync(tsc)) {
      const res = runNode([tsc, "--noEmit", "-p", "tsconfig.scripts.json"], root);
      expect(res.ok, res.out).toBe(true);
    }
  }, 120000);
});
