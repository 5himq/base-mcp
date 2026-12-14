/** 判定77 文書・配布の回帰テスト（候補1636〜1651）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { deflateSync, gzipSync } from "node:zlib";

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
  name: string; data: Buffer; flags?: number; method?: number;
  crcDelta?: number; localName?: string;
};
const makeZip = (entries: ZipEntry[]) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const localName = Buffer.from(e.localName ?? e.name, "utf8");
    const crc = (crc32(e.data) + (e.crcDelta ?? 0)) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(e.method ?? 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    locals.push(local, localName, e.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.flags ?? 0, 8);
    central.writeUInt16LE(e.method ?? 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    // 判定78: ディレクトリエントリはDOSディレクトリ属性も付ける
    // （名前と種別の不一致で先に落ちず、本来の検査へ進めるため）。
    if (e.name.endsWith("/")) central.writeUInt32LE(0x10, 38);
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

const pngChunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdrData = (bitDepth: number, colorType: number) => {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(512, 0);
  d.writeUInt32BE(512, 4);
  d[8] = bitDepth;
  d[9] = colorType;
  return d;
};
const makePng = (chunks: Buffer[]) => Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  ...chunks,
  pngChunk("IEND", Buffer.alloc(0)),
]);

describe("判定77 文書・配布", () => {
  it("1636/1637/1638 check-server-jsonは未知フィールド・重複キー・壊れたPNGを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-sj77-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-server-json.mjs"),
        join(dir, "scripts/check-server-json.mjs"));
      for (const f of ["package.json", "manifest.json", "server.json", "icon.png"])
        cpSync(join(root, f), join(dir, f));
      const script = join(dir, "scripts/check-server-json.mjs");
      expect(runNode([script], dir).ok).toBe(true);

      // 1636: remotes / packages[]内 / compatibility.platforms / user_config内
      const sj = JSON.parse(read("server.json"));
      sj.remotes = [{ type: "streamable-http", url: "https://example.invalid/mcp" }];
      sj.packages[0].fileSha256 = "abc";
      writeFileSync(join(dir, "server.json"), JSON.stringify(sj));
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("未知フィールド remotes");
      expect(res.out).toContain("未知フィールド fileSha256");
      cpSync(join(root, "server.json"), join(dir, "server.json"));

      const manifest = JSON.parse(read("manifest.json"));
      manifest.compatibility.platforms = ["darwin"];
      manifest.user_config.base_access_token.default = "x";
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("未知フィールド platforms");
      expect(res.out).toContain("未知フィールド default");
      cpSync(join(root, "manifest.json"), join(dir, "manifest.json"));

      // 1637: 重複キー（server / manifest / package）
      for (const f of ["server.json", "manifest.json", "package.json"]) {
        const text = read(f);
        writeFileSync(join(dir, f),
          text.replace(/"version": "[^"]+"/, (m) => `${m}, ${m}`));
        res = runNode([script], dir);
        expect(res.ok, `${f}: ${res.out}`).toBe(false);
        expect(res.out).toContain("重複キー");
        cpSync(join(root, f), join(dir, f));
      }

      // 1638: IHDR重複
      const icon = readFileSync(join(root, "icon.png"));
      const ihdrChunk = icon.subarray(8, 8 + 12 + 13);
      writeFileSync(join(dir, "icon.png"),
        Buffer.concat([icon.subarray(0, 8 + 12 + 13), ihdrChunk, icon.subarray(8 + 12 + 13)]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("icon.png がPNGとして壊れています");

      // 1638: color type 3 で PLTE なし／あり
      const paletteRows = Buffer.concat(
        Array.from({ length: 512 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(512)])));
      const paletteIdat = pngChunk("IDAT", deflateSync(paletteRows));
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdrData(8, 3)), paletteIdat,
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("PLTE");
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdrData(8, 3)),
        pngChunk("PLTE", Buffer.from([0, 0, 0])),
        paletteIdat,
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(true);

      // 1638: 不正な bit depth（RGBAで4）と走査線長の不足
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdrData(4, 6)),
        pngChunk("IDAT", deflateSync(Buffer.alloc(100))),
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      writeFileSync(join(dir, "icon.png"), makePng([
        pngChunk("IHDR", ihdrData(8, 6)),
        pngChunk("IDAT", deflateSync(Buffer.alloc(100))),
      ]));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("走査線長");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("1639 check-api-specはtemplate/noscript/コメント内を数えず、抽出不足を解析失敗にする", async () => {
    const spec = read("scripts/check-api-spec.mjs");
    const implemented = [...spec.matchAll(/"((?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE) \/api\/[^"]+)"/g)]
      .map((m) => m[1]);
    expect(implemented.length).toBeGreaterThan(10);
    let html = "";
    const server = createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("listen失敗");
      const env = { ...process.env,
        BASE_API_REFERENCE_URL: `http://127.0.0.1:${addr.port}/reference` };
      const list = implemented.map((e) => `<p>${e}</p>`).join("\n");
      // 全件表示＋template/noscript/コメント内の余分は数えない
      html = `<html><body>${list}`
        + "<template><p>GET /api/template_only</p></template>"
        + "<noscript><p>GET /api/noscript_only</p></noscript>"
        + "<!-- GET /api/comment_only --></body></html>";
      let res = await runNodeAsync([join(root, "scripts/check-api-spec.mjs")], root, env);
      expect(res.ok, res.out).toBe(true);
      // 全件がtemplate内＋表示は5件だけ → 半数未満で解析失敗（終了コード2）
      html = "<html><body>"
        + implemented.slice(0, 5).map((e) => `<p>${e}</p>`).join("\n")
        + `<template>${list}</template></body></html>`;
      res = await runNodeAsync([join(root, "scripts/check-api-spec.mjs")], root, env);
      expect(res.status, res.out).toBe(2);
      expect(res.out).toContain("解析失敗");
      expect(res.out).toContain("半数未満");
    } finally {
      server.close();
    }
  }, 60000);

  it("1640/1641/1648 smokeは同梱欠落・展開破損・npm pack形状を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-smoke77-"));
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
      const baseEntries: ZipEntry[] = [
        "manifest.json", "package.json", "README.md", "README.en.md",
        "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
        "icon.png", "scripts/daily-report.mjs", "dist/index.js",
      ].map((name) => ({ name, data: name === "manifest.json" ? manifest
        : name === "package.json" ? pkgJson
        : name === "dist/index.js" ? entry
        : name === "scripts/daily-report.mjs" ? daily
        : bundleFiles[name] }));
      writeFileSync(mcpbPath, makeZip(baseEntries));
      expect(runNode([smoke], dir).ok).toBe(true);

      // 1640: 欠落と余分（双方向）
      writeFileSync(mcpbPath, makeZip(
        baseEntries.filter((e) => e.name !== "scripts/daily-report.mjs")));
      let res = runNode([smoke], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("欠落: scripts/daily-report.mjs");
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "extra.txt", data: Buffer.from("x") },
      ]));
      res = runNode([smoke], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("余分: extra.txt");

      // 1641: ディレクトリエントリのサイズ非0・暗号化フラグ
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "dist/", data: Buffer.from("x") },
      ]));
      res = runNode([smoke], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("ディレクトリエントリのサイズが0ではありません");
      writeFileSync(mcpbPath, makeZip([
        ...baseEntries, { name: "dist/", data: Buffer.alloc(0), flags: 1 },
      ]));
      res = runNode([smoke], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("暗号化されたエントリ");

      // 1641/1648: 偽npmでtar破損とpack出力形状を注入する
      writeFileSync(mcpbPath, makeZip(baseEntries));
      const shimDir = join(dir, "shim");
      mkdirSync(shimDir, { recursive: true });
      const fakeNpm = (body: string) => {
        writeFileSync(join(shimDir, "npm"),
          `#!/usr/bin/env node\n${body}\n`);
        chmodSync(join(shimDir, "npm"), 0o755);
        return { ...process.env, PATH: `${shimDir}:${process.env.PATH}` };
      };
      const tarHeader = (mutate: (h: Buffer) => void, fixChecksum = true) => {
        const h = Buffer.alloc(512);
        h.write("package/package.json", 0);
        h.write("0000644\0", 100);
        h.write("0000000\0", 108);
        h.write("0000000\0", 116);
        h.write(`${pkgJson.length.toString(8).padStart(11, "0")}\0`, 124);
        h.write("00000000000\0", 136);
        h.write("        ", 148);
        h.write("0", 156);
        h.write("ustar\0", 257);
        h.write("00", 263);
        mutate(h);
        if (fixChecksum) {
          h.write("        ", 148);
          let sum = 0;
          for (const b of h) sum += b;
          h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
        }
        const padded = Buffer.alloc(Math.ceil(pkgJson.length / 512) * 512);
        pkgJson.copy(padded);
        return gzipSync(Buffer.concat([h, padded, Buffer.alloc(1024)]));
      };
      const packJson = JSON.stringify([{
        name: "base-mcp-jp", version,
        filename: `base-mcp-jp-${version}.tgz`,
        files: [{ path: "package.json" }],
      }]);
      const tarShim = (tgz: Buffer) => {
        writeFileSync(join(shimDir, "crafted.tgz"), tgz);
        return fakeNpm(
          "const fs=require('fs');const path=require('path');"
          + "const dest=process.argv[process.argv.indexOf('--pack-destination')+1];"
          + `fs.copyFileSync(path.join(__dirname,'crafted.tgz'),path.join(dest,'base-mcp-jp-${version}.tgz'));`
          + `console.log(${JSON.stringify(packJson)});`);
      };
      for (const [label, tgz] of [
        ["checksum", tarHeader((h) => h.write("000000\0 ", 148), false)],
        ["magic", tarHeader((h) => h.write("xxxxx\0", 257))],
        ["octal", tarHeader((h) => h.write("99999999999\0", 124))],
      ] as const) {
        res = runNode([smoke], dir, tarShim(tgz));
        expect(res.ok, `${label}: ${res.out}`).toBe(false);
        expect(res.out).toContain("tarball のヘッダが壊れています");
      }
      // 1648: 複数出力とfilename封じ込め
      res = runNode([smoke], dir, fakeNpm(
        `console.log(JSON.stringify([${packJson.slice(1, -1)},${packJson.slice(1, -1)}]));`));
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("出力形式が想定と異なります");
      res = runNode([smoke], dir, fakeNpm(
        "console.log(JSON.stringify([{name:'base-mcp-jp',"
        + `version:'${version}',filename:'../evil.tgz',files:[{path:'package.json'}]}]));`));
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("filenameは封じ込めた期待名ちょうど");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);

  it("1637/1642/1645 pack-mcpbは重複キーとZIP破損・クライアント設定混入を拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb77-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const pack = join(dir, "scripts/pack-mcpb.mjs");
      // 偽npm/npx: npm ciは成功扱い、npx packは細工したZIPを書く
      const shimDir = join(dir, "shim");
      mkdirSync(shimDir, { recursive: true });
      writeFileSync(join(shimDir, "npm"), "#!/usr/bin/env node\nprocess.exit(0);\n");
      chmodSync(join(shimDir, "npm"), 0o755);
      const env = { ...process.env, PATH: `${shimDir}:${process.env.PATH}` };
      const distFiles = readdirSync(join(root, "dist"))
        .filter((n) => n.endsWith(".js")).sort();
      const goodEntries: ZipEntry[] = [
        ...["manifest.json", "package.json", "README.md", "README.en.md",
          "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
          "icon.png", "scripts/daily-report.mjs"]
          .map((name) => ({ name, data: readFileSync(join(root, name)) })),
        ...distFiles.map((n) => ({
          name: `dist/${n}`, data: readFileSync(join(root, "dist", n)),
        })),
        { name: "node_modules/@modelcontextprotocol/sdk/package.json",
          data: Buffer.from("{}") },
        { name: "node_modules/zod/package.json", data: Buffer.from("{}") },
      ];
      const fakeNpx = (zip: Buffer) => {
        writeFileSync(join(shimDir, "crafted.zip"), zip);
        // fixtureのpackage.jsonがtype:moduleのためshimもESMで書く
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

      // 1637: package-lock の重複キーは読み込み前に止める
      writeFileSync(join(dir, "package-lock.json"),
        read("package-lock.json").replace(/"version": "[^"]+"/, (m) => `${m}, ${m}`));
      res = runNode([pack, join(dir, "out.mcpb")], dir, env);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("package-lock.json に重複キー");
      cpSync(join(root, "package-lock.json"), join(dir, "package-lock.json"));

      const cases: Array<[string, ZipEntry[], string]> = [
        ["暗号化", goodEntries.map((e) =>
          e.name === "manifest.json" ? { ...e, flags: 1 } : e), "暗号化されたエントリ"],
        ["方式", goodEntries.map((e) =>
          e.name === "manifest.json" ? { ...e, method: 99 } : e), "圧縮方式 99"],
        ["CRC", goodEntries.map((e) =>
          e.name === "manifest.json" ? { ...e, crcDelta: 1 } : e), "CRCが一致しません"],
        ["ローカル名", goodEntries.map((e) =>
          e.name === "manifest.json" ? { ...e, localName: "evil.json" } : e),
          "ローカルヘッダと中央ディレクトリの名前が一致しません"],
        ["正規化重複", [...goodEntries,
          { name: "DIST/INDEX.JS", data: Buffer.from("x") }], "重複したエントリ"],
        ["クライアント設定", [...goodEntries,
          { name: "sub/.cursor/mcp.json", data: Buffer.from("{}") }],
          "入れてはいけないファイル"],
        ["素のmcp.json", [...goodEntries,
          { name: "mcp.json", data: Buffer.from("{}") }], "入れてはいけないファイル"],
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

  it("1643 check-packはCRLF shebangを不合格にする", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-crlf77-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-pack.mjs");
      for (const f of ["scripts/daily-report.mjs", "dist/index.js"]) {
        const text = readFileSync(join(dir, f), "utf8");
        writeFileSync(join(dir, f),
          text.replace("#!/usr/bin/env node\n", "#!/usr/bin/env node\r\n"));
        const res = runNode([script, "--prebuilt"], dir);
        expect(res.ok, `${f}: ${res.out}`).toBe(false);
        expect(res.out).toContain("CRLF shebangは不合格");
        cpSync(join(root, f), join(dir, f));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("1644 CI print-configスモークは明示集合ちょうどで照合する", () => {
    const ci = read(".github/workflows/ci.yml");
    const script = ci.match(/node -e '([^']+)'/)?.[1];
    expect(script).toBeTruthy();
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-ci77-"));
    try {
      const checkConfig = (client: string, mutate: (d: any) => void) => {
        const res = runNode([join(root, "dist/index.js"), `--print-config=${client}`], root);
        expect(res.ok, res.out).toBe(true);
        const d = JSON.parse(res.out);
        mutate(d);
        const file = join(dir, "config.json");
        writeFileSync(file, JSON.stringify(d));
        return run("node", ["-e", script!, file, client], dir);
      };
      expect(checkConfig("cursor", () => {}).ok).toBe(true);
      expect(checkConfig("codex", () => {}).ok).toBe(true);
      expect(checkConfig("vscode", () => {}).ok).toBe(true);
      // --mock混入・有効化env混入・トップレベル追加キー
      expect(checkConfig("cursor", (d) => d.mcpServers.base.args.push("--mock")).ok).toBe(false);
      expect(checkConfig("cursor", (d) => { d.mcpServers.base.env.BASE_MCP_UNMASK = "1"; }).ok).toBe(false);
      expect(checkConfig("cursor", (d) => { d.extra = {}; }).ok).toBe(false);
      expect(checkConfig("codex", (d) => {
        d.config_toml = d.config_toml.replace('"--readonly"', '"--readonly","--mock"');
      }).ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  it("1645 クライアント設定の除外がignoreと禁止正規表現にそろう", () => {
    for (const f of [".gitignore", ".mcpbignore"]) {
      const lines = read(f).split(/\r?\n/);
      for (const entry of ["mcp.json", "**/mcp.json", "**/.cursor/mcp.json",
          "**/.vscode/mcp.json", "**/.mcp.json", "**/claude_desktop_config.json",
          "**/cline_mcp_settings.json", "**/.codex/config.toml",
          "**/.gemini/settings.json", "**/mcp_config.json"])
        expect(lines, `${f} に ${entry}`).toContain(entry);
    }
    expect(read("scripts/check-pack.mjs")).toContain("(\\.cursor|\\.vscode|\\.codex|\\.gemini)");
    expect(read("scripts/pack-mcpb.mjs")).toContain("(\\.cursor|\\.vscode|\\.codex|\\.gemini)");
  });

  it("1646 check-clean-treeはdetached/upstream不備を既定で失敗させる", async () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean77-"));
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
      const script = join(dir, "scripts/check-clean-tree.mjs");
      writeFileSync(join(dir, "package.json"), JSON.stringify({
        name: "base-mcp-jp", version: "0.0.0", files: ["dist", "README.md"],
      }));
      writeFileSync(join(dir, "README.md"), "readme\n");
      writeFileSync(join(dir, "docs/README.md"), "index\n");
      writeFileSync(join(dir, "src/index.ts"), "export {};\n");
      writeFileSync(join(dir, "a.txt"), "x\n");
      git(["add", "."]);
      expect(git(["commit", "-qm", "init"]).ok).toBe(true);

      // upstream未設定: 既定失敗・--allow-skipで警告スキップ
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("upstreamブランチが未設定");
      expect(runNode([script, "--allow-skip"], dir).ok).toBe(true);

      // detached HEAD
      git(["checkout", "-q", "--detach", "HEAD"]);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("detached HEAD");
      expect(runNode([script, "--allow-skip"], dir).ok).toBe(true);
      git(["checkout", "-q", "main"]);

      // リモート追跡参照が消えたupstream
      const bare = join(dir, "..", `bare77-${Date.now()}.git`);
      try {
        expect(git(["init", "-q", "--bare", "-b", "main", bare], tmpdir()).ok).toBe(true);
        git(["remote", "add", "origin", bare]);
        expect(git(["push", "-q", "origin", "main"]).ok).toBe(true);
        git(["branch", "--set-upstream-to=origin/main", "main"]);
        git(["remote", "set-url", "origin",
          "https://github.com/5himq/base-mcp-jp.git"]);
        headSha = git(["rev-parse", "HEAD"]).out.trim();
        const addr = ciServer.address() as { port: number };
        const env78 = {
          ...process.env,
          CHECK_CLEAN_TREE_CI_API_BASE: `http://127.0.0.1:${addr.port}`,
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`,
          GIT_CONFIG_VALUE_0: "https://github.com/5himq/base-mcp-jp.git",
        };
        res = await runNodeAsync([script], dir, env78);
        expect(res.ok, res.out).toBe(true);
        expect(res.out).toContain("チェック合格");

        // 古いupstream: 実リモートだけ進める
        const other = join(dir, "..", `other77-${Date.now()}`);
        try {
          expect(git(["clone", "-q", "-b", "main", bare, other], tmpdir()).ok).toBe(true);
          git(["config", "user.email", "t@example.invalid"], other);
          git(["config", "user.name", "t"], other);
          writeFileSync(join(other, "b.txt"), "y\n");
          git(["add", "."], other);
          expect(git(["commit", "-qm", "advance"], other).ok).toBe(true);
          expect(git(["push", "-q", "origin", "main"], other).ok).toBe(true);
        } finally {
          rmSync(other, { recursive: true, force: true });
        }
        res = await runNodeAsync([script], dir, env78);
        expect(res.ok, res.out).toBe(false);
        expect(res.out).toContain("古いupstream");

        // 追跡参照を消すと古い／消えたupstreamとして失敗する
        git(["update-ref", "-d", "refs/remotes/origin/main"]);
        res = await runNodeAsync([script], dir, env78);
        expect(res.ok, res.out).toBe(false);
        expect(res.out).toContain("リモート追跡参照がありません");
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    } finally {
      ciServer.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  it("1637/1647/1649/1650 check-docsは重複キー・YAML/XML破損・OGずれ・Pages除外漏れを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs77-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git|dist|test)(\/|$)/.test(src.slice(root.length)),
      });
      const script = join(dir, "scripts/check-docs.mjs");
      const restore = (f: string) => cpSync(join(root, f), join(dir, f));
      expect(runNode([script], dir).ok).toBe(true);

      // 1637: package-lock重複キー
      writeFileSync(join(dir, "package-lock.json"),
        read("package-lock.json").replace(/"version": "[^"]+"/, (m) => `${m}, ${m}`));
      let res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("package-lock.json に重複キー");
      restore("package-lock.json");

      // 1647: YAMLキー重複・タブ字下げ・括弧未閉
      writeFileSync(join(dir, ".github/workflows/ci.yml"),
        `${read(".github/workflows/ci.yml")}\nname: duplicate\n`);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("キー name が重複");
      restore(".github/workflows/ci.yml");
      writeFileSync(join(dir, ".github/dependabot.yml"),
        `${read(".github/dependabot.yml")}\n\tversion: 2\n`);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("タブ字下げ");
      restore(".github/dependabot.yml");
      writeFileSync(join(dir, "_config.yml"),
        `${read("_config.yml")}\nextra: [unclosed\n`);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("括弧が閉じていません");
      restore("_config.yml");

      // 1647: XMLタグ不対応・lastmod実在しない日付
      writeFileSync(join(dir, "sitemap.xml"),
        read("sitemap.xml").replace("</urlset>", "</url>"));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("XML構文が壊れています");
      restore("sitemap.xml");
      writeFileSync(join(dir, "sitemap.xml"),
        read("sitemap.xml").replace(/<lastmod>[^<]+<\/lastmod>/,
          "<lastmod>2026-02-30</lastmod>"));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("実在する日付ではありません");
      restore("sitemap.xml");

      // 1649: 生成元だけ変えるとハッシュ不一致
      writeFileSync(join(dir, "scripts/og-image-source.txt"),
        `${read("scripts/og-image-source.txt")} `);
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("生成元ハッシュ");
      restore("scripts/og-image-source.txt");

      // 1650: exclude漏れ
      writeFileSync(join(dir, "_config.yml"),
        read("_config.yml").replace("  - package.json\n", ""));
      res = runNode([script], dir);
      expect(res.ok, res.out).toBe(false);
      expect(res.out).toContain("exclude に package.json がありません");
      restore("_config.yml");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);

  it("1649/1650/1651 OGハッシュ・Pages公開範囲・Release文の実物がそろう", () => {
    // 1649: 埋め込みハッシュと生成元が一致する
    const png = readFileSync(join(root, "og-image.png"));
    let embedded: string | null = null;
    for (let off = 8; off + 12 <= png.length;) {
      const len = png.readUInt32BE(off);
      const type = png.toString("ascii", off + 4, off + 8);
      if (type === "tEXt") {
        const data = png.subarray(off + 8, off + 8 + len);
        const nul = data.indexOf(0);
        if (data.toString("latin1", 0, nul) === "base-mcp-jp:og-source-sha256")
          embedded = data.toString("latin1", nul + 1);
      }
      off += 12 + len;
      if (type === "IEND") break;
    }
    expect(embedded).toBe(createHash("sha256")
      .update(readFileSync(join(root, "scripts/og-image-source.txt"))).digest("hex"));
    expect(read("scripts/make-og-image.py")).toContain("og-source-sha256");

    // 1650: 公開6ファイル以外は全てexclude、404確認手順がある
    const publicFiles = ["index.html", "llms.txt", "icon.png",
      "og-image.png", "sitemap.xml", "robots.txt"];
    const exclude = [...read("_config.yml").matchAll(/^ {2}- (.+)$/gm)]
      .map((m) => m[1].trim());
    for (const f of publicFiles) expect(exclude).not.toContain(f);
    for (const entry of readdirSync(root)) {
      if (entry === ".git" || entry === "_config.yml" || publicFiles.includes(entry)
          || /\.(mcpb|tgz|log|jsonl|pem|key)$/.test(entry)
          || /^\.env(\..*)?$/.test(entry) || entry.startsWith("credentials")
          || ["mcp.json", ".cursor", ".vscode", ".codex", ".gemini",
              "coverage"].includes(entry)) continue;
      expect(exclude, `exclude に ${entry}`).toContain(entry);
    }
    expect(existsSync(join(root, "_config.yml"))).toBe(true);
    const contrib = read("CONTRIBUTING.md");
    expect(contrib).toContain("404になることを確認します");
    // 1651: 生成結果の引数を版付きへ書き換える旨
    expect(contrib).toContain(
      "引数の `base-mcp-jp` を版付きの `base-mcp-jp@<版数>` へ書き換えてください");
    expect(contrib).toContain("Release文テンプレート");
  });
});
