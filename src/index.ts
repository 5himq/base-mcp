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
import { resolveToolProfile, TOOL_PROFILES } from "./tool-profiles.js";
import { isMaskPiiMode } from "./pii.js";
import { startWebhookReceiver } from "./webhook-receiver.js";
import { Scheduler, parseScheduleConfig } from "./scheduler.js";
import { readFileSync } from "node:fs";
import { parseCliArgs } from "./cli.js";
import { buildDoctor, buildClientConfig, selfTestReport, type ConfigClient } from "./practical.js";
import { verifyAuditChain } from "./dangerous.js";
import { assertBooleanEnv } from "./env.js";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cli = parseCliArgs(argv); // #91: 未知引数はfail-closed
  if (cli.selfTest) { console.log(JSON.stringify(selfTestReport(SERVER_VERSION), null, 2)); return; }
  if (cli.doctor) { const r=buildDoctor(process.env, process.versions.node, argv); console.log(JSON.stringify(r, null, 2)); if(!r.ok) process.exitCode=1; return; }
  if (cli.printConfig) { console.log(JSON.stringify(buildClientConfig(cli.printConfig as ConfigClient, true), null, 2)); return; }
  if (cli.verifyAudit) { const r = verifyAuditChain(cli.verifyAudit); console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 1; return; }
  if (cli.version) {
    console.log(`${SERVER_NAME} ${SERVER_VERSION}`);
    return;
  }
  if (cli.help) {
    console.log(
      `${SERVER_NAME} v${SERVER_VERSION}\n` +
        "使い方: base-mcp-jp [--mock] [--profile=<名前>] [--readonly] [--mask-pii] [--webhook-receiver] [--scheduler=<設定JSON>] [--doctor] [--self-test] [--print-config=<クライアント>] [--verify-audit=<ファイル>] [--version]\n" +
        "  --mock  実APIなし・トークン不要のモックモードで起動します（環境変数 BASE_MCP_MOCK=1|true でも可）。\n" +
        "          返るデータは全て架空のサンプルです。書き込みゲートは通常どおり維持されます。\n" +
        `  --profile=<名前>  業務別ツールプロファイル（${TOOL_PROFILES.join(" / ")}）。環境変数 BASE_MCP_TOOL_PROFILE でも可。\n` +
        "  --readonly  読み取り専用ツールだけを登録する安全モード（BASE_MCP_READONLY=1|true でも可）。\n" +
        "  --mask-pii  全出力の個人情報を自動マスキングします（BASE_MCP_MASK_PII=1|true でも可）。\n" +
        "  --webhook-receiver  Webhook受信を 127.0.0.1 で併走させます（--webhook-port=<番号>、既定8787）。\n" +
        "  --scheduler=<設定JSON>  時間駆動の自律実行を併走させます（読み取り・集計・通知のみ、書き込み不可）。\n" +
        "  --doctor  設定を診断して終了します（ネットワーク接続なし、トークン値は表示しません）。\n" +
        "  --print-config=<claude-desktop|cursor|vscode|generic|codex|gemini-cli|cline|windsurf>  読み取り専用の設定JSONを表示して終了します。\n" +
        "  --self-test  実API・トークンなしで自己診断して終了します。\n" +
        "  --verify-audit=<ファイル>  監査ログのハッシュチェーンを検証して終了します。\n" +
        "  --version  バージョンを表示して終了します。Node.js 20以上が必要です。\n" +
        "通常起動には環境変数 BASE_ACCESS_TOKEN が必要です。",
    );
    return;
  }
  assertBooleanEnv(process.env); // #291 実起動時のみ（doctor/version/helpは除外）
  const mock = isMockMode(argv, process.env);
  const toolProfile = resolveToolProfile(argv, process.env);
  const maskPii = isMaskPiiMode(argv, process.env);
  const client = mock ? createMockClient() : new BaseClient();
  const server = createServer(client, {
    mock,
    toolProfile,
    maskPii,
    // モックモードではプロファイル切替先もモックに固定し、実APIへ出ない。
    ...(mock ? { clientFactory: () => createMockClient() } : {}),
  });
  let receiver: Awaited<ReturnType<typeof startWebhookReceiver>> | undefined;
  if (cli.webhookReceiver) {
    receiver = await startWebhookReceiver({
      port: cli.webhookPort ?? 8787,
      secret: process.env.BASE_MCP_WEBHOOK_SECRET,
      onEvent: (e) => console.error(`Webhookイベント受信: type=${e.type}`),
    });
    console.error(`Webhook受信を 127.0.0.1:${receiver.port()} で開始しました（外部公開はしません）。`);
  }
  const scheduleFile = cli.schedulerFile ?? process.env.BASE_MCP_SCHEDULE_FILE;
  if (scheduleFile) {
    const jobs = parseScheduleConfig(readFileSync(scheduleFile, "utf8"));
    const scheduler = new Scheduler(
      client,
      jobs,
      (r) => console.error(`[scheduler] ${r.job}: ${r.summary}`),
      (job, e) => console.error(`[scheduler] ${job.name} 失敗: ${e.message}`),
    );
    scheduler.start();
    console.error(`スケジューラを開始しました（${jobs.length}件、読み取り・集計のみ、外部公開はしません）。`);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const shutdown=async()=>{ try{await receiver?.close();}catch{} process.exit(0); }; // #331 切断・シグナルで孤児化防止
  process.stdin.on("end",()=>setTimeout(shutdown,250)); // #347 応答flush待ち
  process.on("SIGTERM",shutdown); process.on("SIGINT",shutdown); // #371 コメントに飲まれていた登録を復活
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
