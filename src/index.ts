#!/usr/bin/env node
/**
 * base-mcp-jp エントリポイント（stdio トランスポート）。
 * ログは標準エラーにのみ出す（標準出力は MCP の JSON-RPC 専用）。
 *
 * --mock（または環境変数 BASE_MCP_MOCK=1）で、実APIなし・トークン不要の
 * モックモードで起動できる（#49）。返るデータは全て架空のサンプル。
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BaseClient } from "./client.js";
import { createMockClient, isMockMode } from "./mock.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.error(
      `${SERVER_NAME} v${SERVER_VERSION}\n` +
        "使い方: base-mcp-jp [--mock]\n" +
        "  --mock  実APIなし・トークン不要のモックモードで起動します（環境変数 BASE_MCP_MOCK=1 でも可）。\n" +
        "          返るデータは全て架空のサンプルです。書き込みゲートは通常どおり維持されます。\n" +
        "通常起動には環境変数 BASE_ACCESS_TOKEN が必要です。",
    );
    return;
  }
  const mock = isMockMode(argv, process.env);
  const client = mock ? createMockClient() : new BaseClient();
  const server = createServer(client, {
    mock,
    // モックモードではプロファイル切替先もモックに固定し、実APIへ出ない。
    ...(mock ? { clientFactory: () => createMockClient() } : {}),
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    mock
      ? `${SERVER_NAME} v${SERVER_VERSION} を stdio で起動しました（モックモード: 実APIには接続せず、架空データだけを返します）。`
      : `${SERVER_NAME} v${SERVER_VERSION} を stdio で起動しました（読み取り専用）。`,
  );
}

main().catch((e) => {
  console.error(`起動に失敗しました: ${(e as Error).message}`);
  process.exit(1);
});
