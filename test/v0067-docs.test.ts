/** 判定70 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { execFile, execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const run = (cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  try {
    return {
      ok: true, status: 0,
      out: execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: "pipe", env }),
    };
  } catch (e: any) {
    return { ok: false, status: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};
const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) =>
  run("node", args, cwd, env);

/** ローカル／中央ヘッダを持つ最小ZIPを作る（declaredCountで件数を偽れる）。 */
const makeZip = (entries: Array<[string, string]>, declaredCount?: number) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.from(data, "utf8");
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, dataBuf);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + dataBuf.length;
  }
  const centralSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(declaredCount ?? entries.length, 8);
  eocd.writeUInt16LE(declaredCount ?? entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
};

describe("判定70 配布・文書", () => {
  it("pack-mcpbは件数を偽った隠しエントリと複写元symlinkを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb70-"));
    try {
      const repo = join(dir, "repo");
      cpSync(root, repo, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const out = join(dir, "existing.mcpb");
      writeFileSync(out, "previous-good-bundle");

      // 複写元README.mdがリポジトリ外へのsymlinkなら、pack前に止める。
      const secret = join(dir, "outside-secret.txt");
      writeFileSync(secret, "outside-secret-content");
      rmSync(join(repo, "README.md"));
      symlinkSync(secret, join(repo, "README.md"));
      const sym = runNode([join(repo, "scripts/pack-mcpb.mjs"), out], repo);
      expect(sym.ok).toBe(false);
      expect(sym.out).toContain("通常ファイルではありません（シンボリックリンクは拒否します）");
      expect(sym.out).not.toContain("outside-secret-content");
      expect(sym.out).not.toContain("at copyRegularFile");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");
      rmSync(join(repo, "README.md"));
      writeFileSync(join(repo, "README.md"), read("README.md"));

      // 終端レコードの件数だけ2件に偽り、中央ディレクトリには
      // .envを含む3件がある束は拒否する（判定77/78の事前走査が
      // 件数不一致より先に .env を検出する）。
      const bin = join(dir, "bin");
      mkdirSync(bin, { recursive: true });
      const hiddenZip = join(dir, "hidden.zip");
      writeFileSync(hiddenZip, makeZip(
        [["manifest.json", "{}"], ["package.json", "{}"], [".env", "SECRET"]], 2));
      writeFileSync(join(bin, "npm"), "#!/usr/bin/env node\nprocess.exit(0);\n");
      writeFileSync(join(bin, "npx"), [
        "#!/usr/bin/env node",
        "const fs = require('node:fs');",
        "const args = process.argv.slice(2);",
        "if (args.includes('pack')) fs.copyFileSync(process.env.FAKE_ZIP, args[args.length - 1]);",
        "process.exit(0);",
        "",
      ].join("\n"));
      chmodSync(join(bin, "npm"), 0o755);
      chmodSync(join(bin, "npx"), 0o755);
      const env = {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_ZIP: hiddenZip,
      };
      const res = runNode([join(repo, "scripts/pack-mcpb.mjs"), out], repo, env);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("入れてはいけないファイルがあります: .env");
      expect(res.out).not.toContain("at listZipEntries");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("daily-reportは未知引数の値を出さず、応答形状異常を0件に倒さない", async () => {
    const unknown = runNode(
      [join(root, "scripts/daily-report.mjs"), "SECRET-TOKEN-XYZ"], root);
    expect(unknown.ok).toBe(false);
    expect(unknown.out).toContain("未知の引数です（値は表示しません）");
    expect(unknown.out).not.toContain("SECRET-TOKEN-XYZ");

    let ordersBody: unknown = { orders: {} };
    let itemsBody: unknown = { items: [] };
    const server = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/orders/search") res.end(JSON.stringify(ordersBody));
      else if (req.url?.startsWith("/api/items")) res.end(JSON.stringify(itemsBody));
      else { res.statusCode = 404; res.end("{}"); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const invoke = () => new Promise<{ status: number; out: string }>((resolve) => {
        execFile("node", [join(root, "scripts/daily-report.mjs")], {
          cwd: root, encoding: "utf8",
          env: {
            ...process.env,
            BASE_ACCESS_TOKEN: "dummy-token",
            BASE_API_BASE_URL: `http://127.0.0.1:${port}`,
          },
        }, (err: any, stdout, stderr) =>
          resolve({ status: err?.code ?? 0, out: `${stdout}${stderr}` }));
      });
      const badOrders = await invoke();
      expect(badOrders.status).toBe(1);
      expect(badOrders.out).toContain("形式が想定と異なります（orders）");
      expect(badOrders.out).not.toContain("filter is not a function");
      expect(badOrders.out.trim().split("\n")).toHaveLength(1);

      ordersBody = { orders: [] };
      itemsBody = { items: {} };
      const badItems = await invoke();
      expect(badItems.status).toBe(1);
      expect(badItems.out).toContain("形式が想定と異なります（items）");
      expect(badItems.out).not.toContain("在庫僅少");
    } finally {
      server.close();
    }
  });

  it("check-api-specは空文字の取得先を未設定扱いにしない", () => {
    const res = runNode([join(root, "scripts/check-api-spec.mjs")], root, {
      ...process.env, BASE_API_REFERENCE_URL: "  ",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(2);
    expect(res.out).toContain("BASE_API_REFERENCE_URL が空文字です");
    expect(res.out).not.toContain("差分なし");
  });

  it("check-server-json単独でmanifest_version・Node互換・icon実寸を見る", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-sj70-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      for (const f of ["package.json", "server.json", "manifest.json", "icon.png"])
        writeFileSync(join(dir, f), readFileSync(join(root, f)));
      writeFileSync(join(dir, "scripts/check-server-json.mjs"),
        read("scripts/check-server-json.mjs"));
      const script = join(dir, "scripts/check-server-json.mjs");
      expect(runNode([script], dir).ok).toBe(true);

      const manifest = JSON.parse(read("manifest.json"));
      const writeManifest = (m: unknown) =>
        writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));

      writeManifest({ ...manifest, manifest_version: "0.4" });
      expect(runNode([script], dir).out).toContain("manifest_version は現行の 0.3");
      writeManifest({
        ...manifest,
        compatibility: { runtimes: { node: ">=18" } },
      });
      expect(runNode([script], dir).out).toContain("compatibility.runtimes.node");
      writeManifest(manifest);

      // 1x1 PNG（宣言は512x512のまま）へ差し替えると実寸で落ちる。
      writeFileSync(join(dir, "icon.png"), Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
        "base64"));
      const iconRes = runNode([script], dir);
      expect(iconRes.ok).toBe(false);
      expect(iconRes.out).toContain("icon.png の実寸");
      expect(iconRes.out).toContain("1x1");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("check-packはnpm失敗の出力を失わず、--json形状異常も1行で止める", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack70-"));
    try {
      const repo = join(dir, "repo");
      cpSync(root, repo, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const bin = join(dir, "bin");
      mkdirSync(bin, { recursive: true });
      const env = {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      };
      writeFileSync(join(bin, "npm"), [
        "#!/usr/bin/env node",
        "console.error('fake npm boom');",
        "process.exit(3);",
        "",
      ].join("\n"));
      chmodSync(join(bin, "npm"), 0o755);
      const failed = runNode(
        [join(repo, "scripts/check-pack.mjs"), "--prebuilt"], repo, env);
      expect(failed.ok).toBe(false);
      expect(failed.out).toContain("fake npm boom");
      expect(failed.out).toContain("エラー: npm pack --dry-run が失敗しました");
      expect(failed.out).not.toContain("node:internal");

      writeFileSync(join(bin, "npm"), [
        "#!/usr/bin/env node",
        "console.log(JSON.stringify([{ files: 'nope' }]));",
        "",
      ].join("\n"));
      chmodSync(join(bin, "npm"), 0o755);
      const shaped = runNode(
        [join(repo, "scripts/check-pack.mjs"), "--prebuilt"], repo, env);
      expect(shaped.ok).toBe(false);
      expect(shaped.out).toContain("出力形式が想定と異なります");
      expect(shaped.out).not.toContain("node:internal");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("秘密ファイル派生の除外とOG生成の探索・原子的保存がそろっている", () => {
    const gi = read(".gitignore").split(/\r?\n/);
    expect(gi).toContain("*.env.*");
    expect(gi.indexOf("*.env.*")).toBeLessThan(gi.indexOf("!.env.example"));
    expect(read(".mcpbignore").split(/\r?\n/)).toContain("*.env.*");
    const og = read("scripts/make-og-image.py");
    expect(og.indexOf("if len(sys.argv) > 1:"))
      .toBeLessThan(og.indexOf("from PIL import"));
    expect(og).toContain("ヒラギノ角ゴシック W6.ttc");
    expect(og).toContain("C:/Windows/Fonts/YuGothB.ttc");
    expect(og).toContain("os.replace(tmp_path, ROOT / \"og-image.png\")");
    // Pillowが無い環境でも未知引数は使い方表示で終わる。
    const res = run("python3",
      [join(root, "scripts/make-og-image.py"), "--bogus"], root);
    expect(res.ok).toBe(false);
    expect(res.out).toContain("使い方: python3 scripts/make-og-image.py");
  });

  it("check-docsは判定70の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs70-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["ZIP厳密検証の後戻り", "scripts/pack-mcpb.mjs",
          "centralOffset + centralSize !== eocd", "false"],
        ["複写元symlink拒否の後戻り", "scripts/pack-mcpb.mjs",
          "st.isSymbolicLink()", "false"],
        ["未知引数非表示の後戻り", "scripts/daily-report.mjs",
          "未知の引数です（値は表示しません）", "未知の引数です"],
        ["応答形状検査の後戻り", "scripts/daily-report.mjs",
          "BASE API応答の形式が想定と異なります（orders）", "応答異常"],
        ["空文字取得先エラーの後戻り", "scripts/check-api-spec.mjs",
          "BASE_API_REFERENCE_URL が空文字です", "取得先が不正です"],
        ["icon実寸検査の後戻り", "scripts/check-server-json.mjs",
          "icon.png の実寸が server.json icons.sizes（512x512）と一致しません",
          "icon.png が不正です"],
        ["npm失敗表示の後戻り", "scripts/check-pack.mjs",
          "エラー: npm pack --dry-run が失敗しました", "エラー: 失敗しました"],
        ["*.env.*除外の後戻り", ".gitignore", "\n*.env.*\n", "\n"],
        ["OGフォント探索の後戻り", "scripts/make-og-image.py",
          "C:/Windows/Fonts/YuGothB.ttc", "C:/Windows/Fonts/unknown.ttc"],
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
