/** 判定69 配布・文書の回帰テスト（実欠陥の再現＋check-docs変異検出）。 */
import { describe, it, expect } from "vitest";
import {
  chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { execFile, execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  try {
    return {
      ok: true, status: 0,
      out: execFileSync("node", args, { cwd, encoding: "utf8", stdio: "pipe", env }),
    };
  } catch (e: any) {
    return { ok: false, status: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

describe("判定69 配布・文書", () => {
  it("daily-reportの失敗はスタックトレースなしの理由1行で終了する", () => {
    // 旧形: トップレベルawaitの拒否が未処理例外としてソース行・
    // 内部パス付きスタックトレースを cron ログへ出していた。
    const res = runNode([join(root, "scripts/daily-report.mjs")], root, {
      ...process.env,
      BASE_ACCESS_TOKEN: "dummy",
      BASE_API_BASE_URL: "https://example.com",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(1);
    expect(res.out).toContain("エラー: BASE_API_BASE_URL は");
    expect(res.out).not.toContain("at api (");
    expect(res.out).not.toContain("Node.js v");
    expect(res.out.trim().split("\n")).toHaveLength(1);
    // 受け付ける短縮形 -h / -v も help に明記する。
    const help = runNode([join(root, "scripts/daily-report.mjs"), "--help"], root);
    expect(help.ok).toBe(true);
    expect(help.out).toContain("-h / -v も可");
  });

  it("integration-testはcategoriesが配列でない形でも件数を数える", async () => {
    // 旧形: validate は item_categories 側で合格するのに count は
    // categories（{}）側を見て count=undefined と表示していた。
    const server = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/user") res.end(JSON.stringify({ shop: { name: "x" } }));
      else if (req.url?.startsWith("/api/items")) res.end(JSON.stringify({ items: [] }));
      else if (req.url === "/api/item_categories")
        res.end(JSON.stringify({ categories: {}, item_categories: [{ id: 1 }, { id: 2 }] }));
      else if (req.url === "/api/orders/search") res.end(JSON.stringify({ orders: [] }));
      else { res.statusCode = 404; res.end("{}"); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const out = await new Promise<string>((resolve, reject) => {
        execFile("node", [join(root, "scripts/integration-test.mjs")], {
          cwd: root, encoding: "utf8",
          env: {
            ...process.env,
            BASE_ACCESS_TOKEN: "dummy",
            BASE_API_BASE_URL: `http://127.0.0.1:${port}`,
          },
        }, (err, stdout, stderr) => err ? reject(new Error(`${stdout}${stderr}`)) : resolve(stdout));
      });
      expect(out).toContain("PASS GET /api/item_categories");
      expect(out).toContain("count=2");
      expect(out).not.toContain("undefined");
    } finally {
      server.close();
    }
  });

  it("空Secret・Webhook通知・書き込みゲートの文書が実態と一致する", () => {
    // 空文字で正常終了するのはWebhook側だけで、トークン側はエラー。
    const sched = read("docs/scheduled-report.md");
    expect(sched).toContain("空文字のまま正常終了するのは `BASE_MCP_WEBHOOK_URL` 側だけ");
    expect(sched).toContain("`BASE_ACCESS_TOKEN` が空文字・未登録の場合は未設定エラーで終了します");
    expect(read("docs/examples/github-actions-daily-report.yml"))
      .toContain("トークン用Secretが空の場合は未設定エラーで終了します");
    // Webhook受信のCLI通知は標準エラーへの種別ログだけ。
    const webhook = read("docs/webhook-receiver.md");
    expect(webhook).toContain("標準エラーへイベント種別を1行ログするだけです");
    expect(webhook).not.toContain("受信時にコールバックで通知できます");
    // api-coverage の安全な書き込み第2群も同じゲート必須。
    expect(read("docs/api-coverage.md"))
      .toContain("上の群と同じく `BASE_MCP_ENABLE_WRITE=1`＋`confirm: true` が必須");
    // direnv の .envrc は両除外に入っている。
    expect(read(".gitignore").split(/\r?\n/)).toContain(".envrc");
    expect(read(".mcpbignore").split(/\r?\n/)).toContain(".envrc");
  });

  it("pack-mcpbは重複エントリの束を拒否し既存の束を上書きしない", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-mcpb-dup-"));
    try {
      const bin = join(dir, "bin");
      cpSync(root, join(dir, "repo"), {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      // manifest.json が重複するZIPを fake npx の pack 出力として渡す。
      // 実ネットワークには触れない。判定70でZIP構造自体の厳密検証が
      // 入ったため、ローカルヘッダ・中央サイズ／開始位置まで実ZIP形式にする。
      const names = ["manifest.json", "manifest.json"];
      const locals: Buffer[] = [];
      const centrals: Buffer[] = [];
      let offset = 0;
      for (const name of names) {
        const local = Buffer.alloc(30 + name.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(name.length, 26);
        local.write(name, 30, "utf8");
        locals.push(local);
        const central = Buffer.alloc(46 + name.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        central.write(name, 46, "utf8");
        centrals.push(central);
        offset += local.length;
      }
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(names.length, 8);
      eocd.writeUInt16LE(names.length, 10);
      eocd.writeUInt32LE(centrals.reduce((a, b) => a + b.length, 0), 12);
      eocd.writeUInt32LE(offset, 16);
      const dupZip = join(dir, "dup.zip");
      writeFileSync(dupZip, Buffer.concat([...locals, ...centrals, eocd]));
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
      const out = join(dir, "existing.mcpb");
      writeFileSync(out, "previous-good-bundle");
      const env = {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_ZIP: dupZip,
      };
      const res = runNode([join(dir, "repo/scripts/pack-mcpb.mjs"), out], join(dir, "repo"), env);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("重複したエントリがあります");
      expect(readFileSync(out, "utf8")).toBe("previous-good-bundle");
      expect(readdirSync(dir).filter((f) => f.endsWith(".tmp.mcpb"))).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);

  it("check-docsは判定69の後戻り（FAQ不一致・文字化け含む）を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs69-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);
      const mutations: Array<[string, string, string, string]> = [
        ["daily-report 1行エラーの後戻り", "scripts/daily-report.mjs",
          'process.on("uncaughtException",failOneLine)', ""],
        ["integration-test件数の後戻り", "scripts/integration-test.mjs",
          "Array.isArray(d.categories) ? d.categories : d.item_categories",
          "d.categories ?? d.item_categories"],
        ["空Secret区別の後戻り", "docs/scheduled-report.md",
          "空文字のまま正常終了するのは `BASE_MCP_WEBHOOK_URL` 側だけ",
          "空文字だと正常終了します"],
        ["Webhook通知実態の後戻り", "docs/webhook-receiver.md",
          "標準エラーへイベント種別を1行ログするだけです",
          "受信時にコールバックで通知できます"],
        ["api-coverage第2群ゲートの後戻り", "docs/api-coverage.md",
          "上の群と同じく `BASE_MCP_ENABLE_WRITE=1`＋`confirm: true` が必須",
          "上の群と同じです"],
        ["pack-mcpb重複拒否の後戻り", "scripts/pack-mcpb.mjs",
          "new Set(list).size !== list.length", "false"],
        [".envrc除外の後戻り", ".gitignore", "\n.envrc\n", "\n"],
        ["FAQ構造化データだけの言い換え", "index.html",
          "プログラミングは不要ですが", "プログラミングは不要ですが（変更）"],
        ["置換文字の混入", "README.md",
          "MITライセンスです", "MITライセンスです\uFFFD"],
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
