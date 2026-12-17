/** 判定99（候補1801）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";

const root = new URL("..", import.meta.url).pathname;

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

const envFor = (base: string) => ({
  BASE_ACCESS_TOKEN: "dummy-token", BASE_API_BASE_URL: base,
  BASE_MCP_WEBHOOK_URL: "", BASE_MCP_PROFILES: "", BASE_MCP_SHOPS: "",
});

describe("判定99", () => {
  it("1801 空応答は生SyntaxErrorでなくJSONでない応答として止まる", async () => {
    await withServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end();
    }, async (base) => {
      const r = await spawnNode([join(root, "scripts/daily-report.mjs"), "--days", "1"], envFor(base));
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("BASE API がJSONでない応答を返しました（HTTP 200）");
      expect(r.out).not.toContain("SyntaxError");
      expect(r.out).not.toContain("Unexpected end of JSON input");
    });
  });

  it("1801 非JSON応答も同じ形式異常として止まる", async () => {
    await withServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>maintenance</html>");
    }, async (base) => {
      const r = await spawnNode([join(root, "scripts/daily-report.mjs"), "--days", "1"], envFor(base));
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("BASE API がJSONでない応答を返しました（HTTP 200）");
      expect(r.out).not.toContain("SyntaxError");
    });
  });
});
