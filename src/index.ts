#!/usr/bin/env node
/**
 * base-mcp-jp エントリポイント（stdio トランスポート）。
 * ログは標準エラーにのみ出す（標準出力は MCP の JSON-RPC 専用）。
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BaseClient } from "./client.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

async function main(): Promise<void> {
  const client = new BaseClient();
  const server = createServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`${SERVER_NAME} v${SERVER_VERSION} を stdio で起動しました（読み取り専用）。`);
}

main().catch((e) => {
  console.error(`起動に失敗しました: ${(e as Error).message}`);
  process.exit(1);
});
