/** 判定71 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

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

/** Unix形式（作成元OS=3）・外部属性付きの最小ZIPを作る。 */
const makeZip = (entries: Array<[string, string, number?]>) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data, mode] of entries) {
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
    central.writeUInt16LE((3 << 8) | 20, 4); // 作成元OS=Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(((mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + dataBuf.length;
  }
  const centralSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
};

describe("判定71 配布・文書", () => {
  it("cron例は秘密情報ファイルをset -aで読み込み子プロセスへ渡す", () => {
    const doc = read("docs/scheduled-report.md");
    expect(doc).toContain("set -a\n. /path/to/base-daily-report.env\nset +a");
    expect(doc).toContain("代入だけでは子プロセスへ渡らない");
  });

  it("daily-reportはFIFOトークンファイルで止まらず、localhostの非http/httpsを拒否する", () => {
    if (process.platform !== "win32") {
      const dir = mkdtempSync(join(tmpdir(), "base-mcp-fifo71-"));
      try {
        const fifo = join(dir, "token.fifo");
        execFileSync("mkfifo", [fifo]);
        const res = spawnSync("node", [join(root, "scripts/daily-report.mjs")], {
          cwd: root, encoding: "utf8", timeout: 5000,
          env: { ...process.env, BASE_ACCESS_TOKEN: "", BASE_ACCESS_TOKEN_FILE: fifo },
        });
        expect(res.error).toBeUndefined(); // タイムアウトで止まらない
        expect(res.status).toBe(1);
        expect(`${res.stdout}${res.stderr}`).toContain("BASE_ACCESS_TOKEN_FILE を読めませんでした");
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    const ftp = runNode([join(root, "scripts/daily-report.mjs")], root, {
      ...process.env,
      BASE_ACCESS_TOKEN: "dummy-token",
      BASE_API_BASE_URL: "ftp://127.0.0.1",
    });
    expect(ftp.ok).toBe(false);
    expect(ftp.out).toContain("のみ許可します");
    expect(ftp.out).not.toContain("dummy-token");
  });

  it("check-packは同梱元シンボリックリンクを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack71-"));
    try {
      const repo = join(dir, "repo");
      cpSync(root, repo, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const secret = join(dir, "outside-secret.txt");
      writeFileSync(secret, "outside-secret-content");
      rmSync(join(repo, "README.md"));
      symlinkSync(secret, join(repo, "README.md"));
      const res = runNode([join(repo, "scripts/check-pack.mjs"), "--prebuilt"], repo);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("README.md が通常ファイルではありません（シンボリックリンクは拒否します）");
      expect(res.out).not.toContain("outside-secret-content");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("pack-mcpbは特殊エントリと依存配下の.envrcを拒否する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb71-"));
    try {
      const repo = join(dir, "repo");
      cpSync(root, repo, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const out = join(dir, "existing.mcpb");
      writeFileSync(out, "previous-good-bundle");
      const bin = join(dir, "bin");
      mkdirSync(bin, { recursive: true });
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
      };

      // 許可名 dist/index.js でもシンボリックリンクなら拒否する。
      const linkZip = join(dir, "link.zip");
      writeFileSync(linkZip, makeZip([
        ["manifest.json", "{}"],
        ["dist/index.js", "/etc/passwd", 0o120777],
      ]));
      const link = runNode([join(repo, "scripts/pack-mcpb.mjs"), out], repo,
        { ...env, FAKE_ZIP: linkZip });
      expect(link.ok).toBe(false);
      expect(link.out).toContain("通常ファイルでないエントリがあります");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");

      // 本番依存配下でも .envrc は混入禁止。
      const envrcZip = join(dir, "envrc.zip");
      writeFileSync(envrcZip, makeZip([
        ...["manifest.json", "package.json", "README.md", "README.en.md",
          "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
          "icon.png", "scripts/daily-report.mjs",
          "node_modules/@modelcontextprotocol/sdk/package.json",
          "node_modules/zod/package.json"]
          .map((n) => [n, "{}"] as [string, string]),
        ...readdirSync(join(root, "src")).filter((n) => n.endsWith(".ts"))
          .map((n) => [`dist/${n.replace(/\.ts$/, ".js")}`, ""] as [string, string]),
        ["node_modules/zod/.envrc", "SECRET"],
      ]));
      const envrc = runNode([join(repo, "scripts/pack-mcpb.mjs"), out], repo,
        { ...env, FAKE_ZIP: envrcZip });
      expect(envrc.ok).toBe(false);
      expect(envrc.out).toContain("入れてはいけないファイルがあります: node_modules/zod/.envrc");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("Windows向けnpm/npx起動経路がcheck-packとpack-mcpbにある", () => {
    expect(read("scripts/check-pack.mjs")).toContain('"npm-cli.js"');
    expect(read("scripts/check-pack.mjs")).toContain('process.platform === "win32"');
    expect(read("scripts/pack-mcpb.mjs")).toContain("`${name}-cli.js`");
    expect(read("scripts/pack-mcpb.mjs")).toContain('process.platform === "win32"');
  });

  it("check-docsは判定71の後戻りを検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs71-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["set -aの後戻り", "docs/scheduled-report.md",
          "代入だけでは子プロセスへ渡らない", "代入で渡る"],
        ["通常ファイル検査の後戻り", "scripts/daily-report.mjs",
          "!st.isFile()||st.size>65536", "st.size>65536"],
        ["Windows起動経路の後戻り", "scripts/check-pack.mjs",
          '"npm-cli.js"', '"npm.cmd"'],
        ["同梱元symlink拒否の後戻り", "scripts/check-pack.mjs",
          "が通常ファイルではありません（シンボリックリンクは拒否します）",
          "が不正です"],
        ["特殊エントリ拒否の後戻り", "scripts/pack-mcpb.mjs",
          ".mcpb に通常ファイルでないエントリがあります", ".mcpb が不正です"],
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
