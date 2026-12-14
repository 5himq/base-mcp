/** 判定76 文書・配布の回帰テスト（候補1562〜）。 */
import { describe, it, expect } from "vitest";
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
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

const withServer = async (
  handler: (url: string) => unknown,
  fn: (base: string) => Promise<void>,
) => {
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(handler(req.url ?? "/")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const addr = server.address();
    if (addr === null || typeof addr === "string") throw new Error("listen失敗");
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    server.close();
  }
};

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
const makeZip = (entries: Array<{ name: string; data: Buffer }>) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, e.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    // 判定78: ディレクトリエントリはDOSディレクトリ属性も付ける
    // （名前と種別の不一致で先に落ちず、本来の検査へ進めるため）。
    if (e.name.endsWith("/")) central.writeUInt32LE(0x10, 38);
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

describe("判定76 文書・配布", () => {
  it("daily-reportはdetail・shipped証拠・状態/数値表記ゆれを本体と同判定にする", async () => {
    const orders = [
      { status: " ordered ", total: "１０００．" },
      { status: "ordered", shipped_at: "2026-12-13T00:00:00Z", total: 2000 },
      { status: "ordered", detail: { cancelled: true }, total: 4000 },
      { detail: { status: "unpaid" }, total: 8000 },
    ];
    await withServer(
      (url) => (url.startsWith("/api/orders") ? { orders } : []),
      async (base) => {
        const res = await runNodeAsync(
          [join(root, "scripts/daily-report.mjs")], root,
          { ...process.env, BASE_ACCESS_TOKEN: "test-token", BASE_API_BASE_URL: base });
        expect(res.ok, res.out).toBe(true);
        // キャンセル4000円を除き、全角1000円を含む: 11,000円/3件。
        // 未発送は空白付きorderedとdetail unpaidの2件（shipped証拠は除く）。
        expect(res.out).toContain("11,000円 / 3件");
        expect(res.out).toContain("未発送: 2件");
        expect(res.out).not.toContain("合計金額が欠落");
      },
    );
  }, 60000);

  it("smokeは余分な中央エントリ・ディレクトリtraversal・大小重複・manifest追加宣言を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-smoke76-"));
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
      const manifestObj = {
        name: "base-mcp-jp", version,
        server: { type: "node", entry_point: "dist/index.js",
          mcp_config: { command: "node",
            args: ["${__dirname}/dist/index.js", "--readonly"],
            env: { BASE_ACCESS_TOKEN: "${user_config.base_access_token}" } } },
        user_config: { base_access_token: { type: "string", required: true, sensitive: true } },
      };
      const manifest = Buffer.from(JSON.stringify(manifestObj));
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

      writeFileSync(mcpbPath, makeZip(baseEntries));
      const good = runNode([smoke], dir);
      expect(good.ok, good.out).toBe(true);

      // 中央ディレクトリに5件あるのに件数だけ4件へ偽った束
      const hidden = makeZip([...baseEntries, { name: "evil.js", data: Buffer.from("x") }]);
      hidden.writeUInt16LE(baseEntries.length, hidden.length - 22 + 8);
      hidden.writeUInt16LE(baseEntries.length, hidden.length - 22 + 10);
      writeFileSync(mcpbPath, hidden);
      const hiddenRes = runNode([smoke], dir);
      expect(hiddenRes.ok, hiddenRes.out).toBe(false);
      expect(hiddenRes.out).toContain("中央ディレクトリ");

      // ディレクトリエントリのtraversal
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "../evil/", data: Buffer.alloc(0) },
      ]));
      const traversal = runNode([smoke], dir);
      expect(traversal.ok, traversal.out).toBe(false);
      expect(traversal.out).toContain("不正なパス");

      // 大小文字違いの重複（展開先で後勝ち上書きになる）
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "DIST/INDEX.JS", data: entry },
      ]));
      const caseDup = runNode([smoke], dir);
      expect(caseDup.ok, caseDup.out).toBe(false);
      expect(caseDup.out).toContain("重複");

      // manifestへの追加引数・env有効化フラグ
      const evilManifest = Buffer.from(JSON.stringify({
        ...manifestObj,
        server: {
          type: "node", entry_point: "dist/index.js",
          mcp_config: { command: "node",
            args: ["${__dirname}/dist/index.js", "--readonly", "--mock"],
            env: { BASE_ACCESS_TOKEN: "${user_config.base_access_token}",
              BASE_MCP_UNMASK: "1" } },
        },
      }));
      writeFileSync(mcpbPath, makeZip(baseEntries.map((e) =>
        e.name === "manifest.json" ? { ...e, data: evilManifest } : e)));
      const evil = runNode([smoke], dir);
      expect(evil.ok, evil.out).toBe(false);
      expect(evil.out).toContain("manifest.json");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("pack-mcpbは形状不正を1行エラーにし、manifest追加宣言を単独でも止める", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack76-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/pack-mcpb.mjs"), join(dir, "scripts/pack-mcpb.mjs"));
      const pack = join(dir, "scripts/pack-mcpb.mjs");

      writeFileSync(join(dir, "package.json"), "null");
      writeFileSync(join(dir, "manifest.json"), read("manifest.json"));
      const nullPkg = runNode([pack], dir);
      expect(nullPkg.ok).toBe(false);
      expect(nullPkg.out).toContain("package.json の形状");
      expect(nullPkg.out).not.toMatch(/\n\s+at /);

      cpSync(join(root, "package.json"), join(dir, "package.json"));
      writeFileSync(join(dir, "manifest.json"), "null");
      const nullManifest = runNode([pack], dir);
      expect(nullManifest.ok).toBe(false);
      expect(nullManifest.out).toContain("manifest.json");
      expect(nullManifest.out).not.toMatch(/\n\s+at /);

      const manifest = JSON.parse(read("manifest.json"));
      manifest.server.mcp_config.env.BASE_MCP_UNMASK = "1";
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
      const extraEnv = runNode([pack], dir);
      expect(extraEnv.ok).toBe(false);
      expect(extraEnv.out).toContain("明示集合");

      const manifest2 = JSON.parse(read("manifest.json"));
      manifest2.server.mcp_config.args.push("--mock");
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest2));
      const extraArg = runNode([pack], dir);
      expect(extraArg.ok).toBe(false);
      expect(extraArg.out).toContain("明示集合");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check-server-jsonは文字列真偽値・runtimeHintずれ・壊れたiconを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-sj76-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-server-json.mjs"),
        join(dir, "scripts/check-server-json.mjs"));
      for (const f of ["package.json", "manifest.json", "icon.png"])
        cpSync(join(root, f), join(dir, f));
      const script = join(dir, "scripts/check-server-json.mjs");

      const sj = JSON.parse(read("server.json"));
      const opt = sj.packages[0].environmentVariables.find(
        (e: { isRequired: boolean }) => e.isRequired === false);
      opt.isRequired = "false";
      opt.isSecret = "no";
      sj.packages[0].runtimeHint = "deno";
      writeFileSync(join(dir, "server.json"), JSON.stringify(sj));
      const bad = runNode([script], dir);
      expect(bad.ok).toBe(false);
      expect(bad.out).toContain("boolean");
      expect(bad.out).toContain("runtimeHint");

      cpSync(join(root, "server.json"), join(dir, "server.json"));
      const icon = readFileSync(join(root, "icon.png"));
      writeFileSync(join(dir, "icon.png"), icon.subarray(0, 24));
      const truncated = runNode([script], dir);
      expect(truncated.ok).toBe(false);
      expect(truncated.out).toContain("icon.png がPNGとして壊れています");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check-packはbin名の変更を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-checkpack76-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      pkg.bin = {
        renamed: "dist/index.js",
        "also-renamed": "scripts/daily-report.mjs",
      };
      writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
      const res = runNode([join(dir, "scripts/check-pack.mjs"), "--prebuilt"], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("bin が明示集合と一致しません");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("check-docsはツール表の重複行で欠落を隠せない", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-checkdocs76-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git|dist|test)(\/|$)/.test(src.slice(root.length)),
      });
      const toolsPath = join(dir, "docs/tools.md");
      const tools = readFileSync(toolsPath, "utf8");
      // delete_item は delete_item_image の部分文字列として本文に残るため、
      // 旧検査（部分一致）では重複行でも合格していた。
      writeFileSync(toolsPath, tools.replace("| `delete_item` |", "| `delete_item_image` |"));
      const res = runNode([join(dir, "scripts/check-docs.mjs")], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("表行集合");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("check-api-specはタグ・実体参照・完全URL表記の参照ページを抽出できる", async () => {
    const spec = read("scripts/check-api-spec.mjs");
    const implemented = [...spec.matchAll(/"((?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE) \/api\/[^"]+)"/g)]
      .map((m) => m[1]);
    expect(implemented.length).toBeGreaterThan(0);
    const html = "<html><body>" + implemented.map((line, i) => {
      const [method, path] = line.split(" ");
      return i % 2 === 0
        ? `<code>${method}</code>&nbsp;<code>${path}</code>`
        : `<p>${method} https://apiv2.thebase.com${path}</p>`;
    }).join("\n") + "</body></html>";
    const server = createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("listen失敗");
      const res = await runNodeAsync(
        [join(root, "scripts/check-api-spec.mjs")], root,
        { ...process.env, BASE_API_REFERENCE_URL: `http://127.0.0.1:${addr.port}/reference` });
      expect(res.ok, res.out).toBe(true);
    } finally {
      server.close();
    }
  }, 60000);

  it("integration-testは中身の壊れた応答をPASSにしない", async () => {
    await withServer(
      (url) => {
        if (url.startsWith("/api/user")) return { shop: {} };
        if (url.startsWith("/api/items")) return [123];
        if (url.startsWith("/api/item_categories")) return { categories: [null] };
        return { orders: [null] };
      },
      async (base) => {
        const res = await runNodeAsync(
          [join(root, "scripts/integration-test.mjs")], root,
          { ...process.env, BASE_ACCESS_TOKEN: "test-token", BASE_API_BASE_URL: base });
        expect(res.ok, res.out).toBe(false);
        expect(res.out).toContain("FAIL");
      },
    );
    await withServer(
      (url) => {
        if (url.startsWith("/api/user")) return { shop: { name: "テスト" } };
        if (url.startsWith("/api/items")) return [{ id: 1, name: "商品" }];
        if (url.startsWith("/api/item_categories")) return { categories: [{ id: 1 }] };
        return { orders: [{ unique_key: "ORDER1", status: "ordered" }] };
      },
      async (base) => {
        const res = await runNodeAsync(
          [join(root, "scripts/integration-test.mjs")], root,
          { ...process.env, BASE_ACCESS_TOKEN: "test-token", BASE_API_BASE_URL: base });
        expect(res.ok, res.out).toBe(true);
        expect(res.out).not.toContain("FAIL");
      },
    );
  }, 60000);

  it("make-og-imageは生成物modeを0644へ正規化し、読込失敗を1行で終わらせる", () => {
    const py = read("scripts/make-og-image.py");
    expect(py).toContain("os.chmod(tmp_path, 0o644)");
    const pillow = run("python3", ["-c", "import PIL"], root);
    if (!pillow.ok) return; // Pillowの無い環境では文字列検査のみ
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-og76-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/make-og-image.py"), join(dir, "scripts/make-og-image.py"));
      const missing = run("python3", [join(dir, "scripts/make-og-image.py")], dir);
      expect(missing.ok).toBe(false);
      expect(missing.out).toContain("og-image-source.txt を読めません");
      expect(missing.out).not.toContain("Traceback");

      cpSync(join(root, "scripts/og-image-source.txt"), join(dir, "scripts/og-image-source.txt"));
      const made = run("python3", [join(dir, "scripts/make-og-image.py")], dir);
      if (made.ok && process.platform !== "win32")
        expect(statSync(join(dir, "og-image.png")).mode & 0o777).toBe(0o644);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("CIはinstall scriptを実行せず、print-configを実パースで検証する", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci.match(/npm ci --ignore-scripts/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(ci).not.toMatch(/^\s*- run: npm ci\s*$/m);
    expect(ci).toContain("config_toml");
    expect(ci).toContain("JSON.parse(fs.readFileSync(file");
  });

  it("秘密ファイル除外は証明書・鍵束・認証ディレクトリまで含む", () => {
    for (const f of [".gitignore", ".mcpbignore"]) {
      const t = read(f);
      for (const pat of ["*.crt", "*.cer", "*.der", "*.jks", "*.kdbx", ".aws/", ".ssh/"])
        expect(t, `${f} に ${pat}`).toContain(pat);
    }
    expect(read("scripts/check-pack.mjs")).toContain("crt|cer|der|jks|kdbx");
    expect(read("scripts/pack-mcpb.mjs")).toContain("crt|cer|der|jks|kdbx");
  });
});
