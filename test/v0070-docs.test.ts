/** 判定73 文書・配布の回帰テスト（候補番号は親が割り当てる）。 */
import { describe, it, expect } from "vitest";
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, spawnSync } from "node:child_process";
import { createServer } from "node:http";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const run = (cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env });
  return { ok: r.status === 0, status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const runNode = (args: string[], cwd: string, env?: NodeJS.ProcessEnv) =>
  run("node", args, cwd, env);

describe("判定73 文書・配布", () => {
  it("READMEのshell例プレースホルダは引用され構文エラーにならない", () => {
    expect(read("README.md")).toContain('--print-config="<クライアント>"');
    expect(read("README.en.md")).toContain('--print-config="<client>"');
    for (const f of ["README.md", "README.en.md"]) {
      for (const m of read(f).matchAll(/```(?:bash|sh)\n([\s\S]*?)```/g))
        expect(m[1], f).not.toMatch(/--print-config=<[^>]+>/);
    }
    if (process.platform !== "win32") {
      const line = read("README.md").split("\n")
        .find((l) => l.includes("--print-config="))!;
      const r = spawnSync("bash", ["-n"], { input: line, encoding: "utf8" });
      expect(r.status).toBe(0);
    }
  });

  it("prepackはpublish時に再ビルドせず、未知引数を拒否する", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.prepack).toBe("node scripts/prepack.mjs");
    const pub = runNode([join(root, "scripts/prepack.mjs")], root,
      { ...process.env, npm_command: "publish" });
    expect(pub.ok).toBe(true);
    expect(pub.out).toContain("再ビルドしません");
    const bad = runNode([join(root, "scripts/prepack.mjs"), "--bogus"], root,
      { ...process.env, npm_command: "publish" });
    expect(bad.ok).toBe(false);
    expect(read("CONTRIBUTING.md")).toContain("scripts/prepack.mjs");
  });

  it("配布物スモークは展開安全性と束の同一性を検査する", () => {
    const smoke = read("scripts/check-distribution-smoke.mjs");
    for (const needle of ["seenFiles", "seenNames", "crc32", "uncompSize",
      "installedPkg.name !== pkg.name", "cleanEnv", "NODE_OPTIONS/NODE_PATH",
      "lstatSync(src).isDirectory()", "maxBuffer: 16 * 1024 * 1024"])
      expect(smoke).toContain(needle);
    expect(smoke).toContain("manifest.json（名前・版数・entry_point");
  });

  it("pack-mcpb単独でもmanifest不一致をpack前に止め、--helpは壊れたpackage.jsonでも出る", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-pack73-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/pack-mcpb.mjs"), join(dir, "scripts/pack-mcpb.mjs"));
      cpSync(join(root, "package.json"), join(dir, "package.json"));
      const manifest = JSON.parse(read("manifest.json"));
      manifest.version = "0.0.0";
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
      const mismatch = runNode([join(dir, "scripts/pack-mcpb.mjs")], dir);
      expect(mismatch.ok).toBe(false);
      expect(mismatch.out).toContain("manifest.json");
      expect(mismatch.out).toContain("一致しません");

      writeFileSync(join(dir, "package.json"), "{broken");
      const help = runNode([join(dir, "scripts/pack-mcpb.mjs"), "--help"], dir);
      expect(help.ok).toBe(true);
      expect(help.out).toContain("使い方");
      const broken = runNode([join(dir, "scripts/pack-mcpb.mjs")], dir);
      expect(broken.ok).toBe(false);
      expect(broken.out).toContain("package.json を読めません");
      expect(broken.out).not.toMatch(/\n\s+at /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("前提JSONの読込失敗は理由1行で終わる", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-json73-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      writeFileSync(join(dir, "package.json"), "{broken");
      for (const f of ["check-pack.mjs", "check-server-json.mjs",
        "check-distribution-smoke.mjs"]) {
        cpSync(join(root, `scripts/${f}`), join(dir, `scripts/${f}`));
        const res = runNode([join(dir, `scripts/${f}`)], dir);
        expect(res.ok, f).toBe(false);
        expect(res.out, f).toContain("package.json を読めません");
        expect(res.out, f).not.toMatch(/\n\s+at /);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("秘密ファイル・一時ファイルの除外がignoreと同梱禁止の両方にある", () => {
    for (const f of [".gitignore", ".mcpbignore"]) {
      const lines = read(f).split(/\r?\n/);
      for (const pat of ["*.p12", "*.pfx", "*.keystore", "id_rsa*",
        "id_ed25519*", ".netrc", "auth.json", ".og-image-*.tmp.png"])
        expect(lines, `${f} ${pat}`).toContain(pat);
    }
    for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"]) {
      expect(read(f)).toContain("p12|pfx|keystore");
      expect(read(f)).toContain("auth\\.json");
      expect(read(f)).toContain("id_(rsa|ed25519|ecdsa|dsa)");
    }
  });

  it("check-clean-treeは表示を上限化し件数を示す", () => {
    expect(read("scripts/check-clean-tree.mjs"))
      .toContain("maxBuffer: 16 * 1024 * 1024");
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-clean73-"));
    try {
      const git = (args: string[]) => run("git", args, dir);
      expect(git(["init", "-q", "-b", "main"]).ok).toBe(true);
      mkdirSync(join(dir, "scripts"), { recursive: true });
      cpSync(join(root, "scripts/check-clean-tree.mjs"),
        join(dir, "scripts/check-clean-tree.mjs"));
      for (let i = 0; i < 60; i++)
        writeFileSync(join(dir, `untracked-${String(i).padStart(2, "0")}.txt`), "x");
      const res = runNode([join(dir, "scripts/check-clean-tree.mjs")], dir);
      expect(res.ok).toBe(false);
      expect(res.out).toContain("61件");
      expect(res.out).toContain("ほか 11件");
      expect(res.out.split("\n").length).toBeLessThan(60);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check-api-specは許可ホスト内のリダイレクトだけ追随する", async () => {
    const server = createServer((req, res) => {
      if (req.url === "/old/") {
        res.writeHead(302, { location: "/reference/" });
        res.end();
      } else if (req.url === "/escape/") {
        res.writeHead(302, { location: "https://example.com/reference/" });
        res.end();
      } else if (req.url === "/loop/") {
        res.writeHead(302, { location: "/loop/" });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "text/html" });
        // 判定77 #1639: 半数未満は解析失敗になるため実装済み全件＋HEADを返す
        const implemented = [...read("scripts/check-api-spec.mjs")
          .matchAll(/"((?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE) \/api\/[^"]+)"/g)]
          .map((m) => `<p>${m[1]}</p>`).join("");
        res.end(implemented + "<p>HEAD /api/items</p>");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const runSpec = (path: string) => new Promise<{ status: number; out: string }>(
      (resolve) => {
        const port = (server.address() as any).port;
        execFile("node", [join(root, "scripts/check-api-spec.mjs")],
          { cwd: root, encoding: "utf8",
            env: { ...process.env,
              BASE_API_REFERENCE_URL: `http://127.0.0.1:${port}${path}` } },
          (err: any, stdout, stderr) =>
            resolve({ status: err?.code ?? 0, out: `${stdout}${stderr}` }));
      });
    try {
      const followed = await runSpec("/old/");
      expect(followed.status).toBe(1); // 差分あり（追随できている）
      expect(followed.out).toContain("+ HEAD /api/items");
      const escaped = await runSpec("/escape/");
      expect(escaped.status).toBe(2);
      expect(escaped.out).toContain("許可されていないリダイレクト先");
      expect(escaped.out).not.toContain("example.com");
      const looped = await runSpec("/loop/");
      expect(looped.status).toBe(2);
      expect(looped.out).toContain("リダイレクトが多すぎる");
    } finally {
      server.close();
    }
  });

  it("check-docsは判定73の後戻りと実欠陥を検出する", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-mcp-docs73-"));
    try {
      cpSync(root, dir, {
        recursive: true,
        filter: (src) => !/(^|\/)(node_modules|dist|\.git)(\/|$)/.test(src.slice(root.length)),
      });
      const docs = join(dir, "scripts/check-docs.mjs");
      expect(runNode([docs], dir).ok).toBe(true);

      // .mcpbignore のglob除外済みファイルが実在しても誤判定しない
      for (const f of [".env.local", "credentials.json", "foo.env.local"])
        writeFileSync(join(dir, f), "dummy");
      expect(runNode([docs], dir).ok, "glob除外の誤判定").toBe(true);
      for (const f of [".env.local", "credentials.json", "foo.env.local"])
        rmSync(join(dir, f));
      // 除外されていない未知のルートファイルは検出する
      writeFileSync(join(dir, "mystery.txt"), "x");
      expect(runNode([docs], dir).ok, "未知ルートファイル").toBe(false);
      rmSync(join(dir, "mystery.txt"));

      const mutations: Array<[string, string, string, string]> = [
        ["アンカーなし相対リンク切れ", "README.md",
          "](docs/tools.md)", "](docs/tools-missing.md)"],
        ["shell例の未引用化", "README.md",
          '--print-config="<クライアント>"', "--print-config=<クライアント>"],
        ["prepack後戻り", "package.json",
          '"prepack": "node scripts/prepack.mjs"', '"prepack": "npm run build"'],
      ];
      for (const [label, file, from, to] of mutations) {
        const original = read(file);
        expect(original, label).toContain(from);
        writeFileSync(join(dir, file), original.replace(from, to));
        expect(runNode([docs], dir).ok, label).toBe(false);
        writeFileSync(join(dir, file), original);
      }

      // 新しいスクリプトの環境変数は記載漏れとして検出する
      writeFileSync(join(dir, "scripts/extra73.mjs"),
        "console.log(process.env.BASE_MCP_NEW_THING73);\n");
      const ignore = read(".mcpbignore");
      writeFileSync(join(dir, ".mcpbignore"), `${ignore}scripts/extra73.mjs\n`);
      const envRes = runNode([docs], dir);
      expect(envRes.ok, "scripts環境変数の記載漏れ").toBe(false);
      expect(envRes.out).toContain("BASE_MCP_NEW_THING73");
      rmSync(join(dir, "scripts/extra73.mjs"));
      writeFileSync(join(dir, ".mcpbignore"), ignore);

      // 切り詰めたPNGは例外でなく寸法エラーになる
      const icon = readFileSync(join(root, "icon.png"));
      writeFileSync(join(dir, "icon.png"), icon.subarray(0, 10));
      const pngRes = runNode([docs], dir);
      expect(pngRes.ok, "切り詰めたPNG").toBe(false);
      expect(pngRes.out).toContain("icon.png 寸法が512x512ではありません");
      expect(pngRes.out).not.toContain("RangeError");
      writeFileSync(join(dir, "icon.png"), icon);

      expect(runNode([docs], dir).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
