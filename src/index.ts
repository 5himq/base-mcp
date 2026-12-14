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
import { existsSync, readFileSync, statSync } from "node:fs";
import { parseCliArgs } from "./cli.js";
import { buildDoctor, buildClientConfig, selfTestReport, type ConfigClient } from "./practical.js";
import { verifyAuditChain } from "./dangerous.js";
import { initialShopProfile, parseShopProfiles } from "./profiles.js"; // #558/#559
import { assertBooleanEnv, envFlag } from "./env.js";
import { InFlightWrites, trackClientWrites } from "./shutdown.js"; // 判定75 終了時の書き込み完了待ち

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
      `${SERVER_NAME} ${SERVER_VERSION}\n` + // #521 表記統一
        "使い方: base-mcp-jp [--mock] [--profile=<名前>] [--readonly[=1|true|0|false]] [--mask-pii] [--webhook-receiver [--webhook-port=<番号>]] [--scheduler=<設定JSONファイル>]\n" +
        "単発モード（1つだけ指定。単発モード同士・サーバー系フラグとは併用不可。--doctorのみ --mock/--readonly/--mask-pii/--profile と併用可）: base-mcp-jp [--doctor] [--self-test] [--print-config=<クライアント>] [--verify-audit=<ファイル>] [--help] [--version]\n" + // #476 単発排他を明示
        "  --mock  実APIなし・トークン不要のモックモードで起動します（環境変数 BASE_MCP_MOCK=1|true でも可）。\n" +
        "          返るデータは全て架空のサンプルです。書き込みゲートは通常どおり維持されます。\n" +
        `  --profile=<名前>  業務別ツールプロファイル（${TOOL_PROFILES.join(" / ")}）。環境変数 BASE_MCP_TOOL_PROFILE でも可。\n` +
        "  --readonly[=1|true|0|false]  読み取り専用ツールだけを登録する安全モード（値なし・=1・=trueで有効、=0・=falseで無効。それ以外の値はエラー。BASE_MCP_READONLY=1|true でも可で、CLIの明示指定が環境変数より優先されます）。\n" +
        "  --mask-pii  全出力の個人情報を自動マスキングします（BASE_MCP_MASK_PII=1|true でも可）。\n" +
        "  --webhook-receiver  Webhook受信を 127.0.0.1 で併走させます（--webhook-port=<番号>、既定8787）。\n" +
        "  --scheduler=<設定JSON>  時間駆動の自律実行を併走させます（読み取り・集計のみ（要約は標準エラーへ出力、Webhook通知はしません）、書き込み不可）。\n" +
        "  --doctor  設定を診断して終了します（ネットワーク接続なし、トークン値は表示しません）。\n" +
        "  --print-config=<claude-desktop|cursor|vscode|generic|codex|gemini-cli|cline|windsurf>  読み取り専用の設定を表示して終了します（codexはTOML文字列を含みます）。\n" +
        "  --self-test  実API・トークンなしで自己診断して終了します。\n" +
        "  --verify-audit=<ファイル>  監査ログのハッシュチェーンを検証して終了します。\n" +
        "  --help / -h  この使い方を表示して終了します。\n" +
        `  --version / -v  バージョンを表示して終了します。Node.js 20以上が必要です。定期レポートは npx -y --package base-mcp-jp@${SERVER_VERSION} base-mcp-jp-daily-report [--dry-run] [--days 7] です。\n` + // #476
        "通常起動には既定トークンが必要です（環境変数 BASE_ACCESS_TOKEN、または BASE_ACCESS_TOKEN_FILE で指定したトークンファイルのパス。defaultプロファイルを別環境変数で定義した場合はその環境変数）。--mock の場合は不要です。",
    );
    return;
  }
  assertBooleanEnv(process.env); // #291 実起動時のみ（doctor/version/helpは除外）
  const mock = isMockMode(argv, process.env);
  const toolProfile = resolveToolProfile(argv, process.env);
  const maskPii = isMaskPiiMode(argv, process.env);
  // #558: defaultプロファイルが別env（例 BASE_MCP_PROFILES=default=BASE_MCP_TOKEN_SUB）
  // の単独定義でも起動できるよう、初期クライアントはdefault実体のトークンで作る。
  // BASE_ACCESS_TOKEN未設定を理由に落とさず、逆に別ショップのトークンへ倒れない。
  // #559: スケジューラ用も同じ解決結果で別クライアントを作り、サーバー側の
  // プロファイル切替（activeProfile）に引きずられて別ショップを集計しない。
  let profileError: Error | null = null;
  let initialTokenEnv = "BASE_ACCESS_TOKEN";
  if (!mock) {
    try { parseShopProfiles(process.env); initialTokenEnv = initialShopProfile(process.env).tokenEnv; }
    catch (e) { profileError = e instanceof Error ? e : new Error(String(e)); }
  }
  const makeInitialClient = (): BaseClient => {
    if (initialTokenEnv === "BASE_ACCESS_TOKEN") return new BaseClient();
    const token = process.env[initialTokenEnv]?.trim();
    if (!token) throw new Error(`defaultプロファイルのトークン環境変数 ${initialTokenEnv} が未設定です。設定してから起動してください（別ショップのトークンでは起動しません）。`);
    return new BaseClient({ token });
  };
  let client: BaseClient;
  try { client = mock ? createMockClient() : makeInitialClient(); }
  catch (e) {
    // プロファイル定義不正時は、サーバー側のdefaultProfileError（読み取り停止＋
    // list/switchでの復旧案内）に委ねるため、既定トークンがあれば起動だけはする。
    // 既定トークンも無い場合は定義不正の方を原因として示す。
    if (profileError && !process.env.BASE_ACCESS_TOKEN?.trim() && !process.env.BASE_ACCESS_TOKEN_FILE) throw profileError;
    throw e;
  }
  // #663 監査チェーンの全件検証は起動時（と --verify-audit）に行う。
  // 追記・危険操作ゲートでは末尾アンカー＋直近行だけを見る。
  if (!mock && process.env.BASE_MCP_AUDIT_LOG && existsSync(process.env.BASE_MCP_AUDIT_LOG)) {
    const auditCheck = verifyAuditChain(process.env.BASE_MCP_AUDIT_LOG);
    if (!auditCheck.ok) console.error(`警告: 監査ログの全件検証に失敗しました（${auditCheck.error ?? "不正"}）。危険操作は監査ログを直すまで実行できません。--verify-audit で確認してください。`);
  }
  // 判定75: 実行中書き込みを追跡し、終了時に完了を待てるようにする
  // （初期クライアントとプロファイル切替先の両方を包む）。
  const inflightWrites = new InFlightWrites();
  trackClientWrites(client, inflightWrites);
  const server = createServer(client, {
    mock,
    toolProfile,
    maskPii,
    // モックモードではプロファイル切替先もモックに固定し、実APIへ出ない。
    clientFactory: mock
      ? () => trackClientWrites(createMockClient(), inflightWrites)
      : (token: string) => trackClientWrites(new BaseClient({ token }), inflightWrites),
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
  let scheduler: Scheduler | undefined;
  if (scheduleFile) {
    if (profileError) throw new Error(`プロファイル定義が不正なためスケジューラを開始しません（別ショップの集計防止）: ${profileError.message}`); // #559
    // 判定74: スケジュールファイルは通常ファイル・上限サイズを確認してから読む
    // （FIFO等の特殊ファイルで起動が停止しない）。
    const scheduleStat = statSync(scheduleFile);
    if (!scheduleStat.isFile()) throw new Error("スケジュールファイルが通常ファイルではありません。");
    if (scheduleStat.size > 1_000_000) throw new Error("スケジュール設定が大きすぎます（最大100万文字）。");
    const jobs = parseScheduleConfig(readFileSync(scheduleFile, "utf8"));
    scheduler = new Scheduler(
      // #559 初期解決したdefault実体に固定（切替に追随しない・混線しない）
      mock ? createMockClient() : makeInitialClient(),
      jobs,
      (r) => console.error(`[scheduler] ${r.job}: ${r.summary}`),
      (job, e) => console.error(`[scheduler] ${job.name} 失敗: ${e.message}`),
    );
    scheduler.start();
    console.error(`スケジューラを開始しました（${jobs.length}件、読み取り・集計のみ、外部公開はしません）。`);
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // 判定75: 終了時は実行中書き込みの完了をタイムアウト付きで待ってから出る
  // （書き込み途中で切って結果不明にしない）。二度目のシグナルで強制終了する。
  let shuttingDown=false;
  const shutdown=async()=>{ if(shuttingDown){ process.exit(0); } shuttingDown=true;
    try{scheduler?.stop();}catch{}
    const rawTimeout=Number(process.env.BASE_MCP_SHUTDOWN_TIMEOUT_MS);
    const timeoutMs=Number.isFinite(rawTimeout)&&rawTimeout>=0?Math.min(rawTimeout,300_000):30_000;
    if(inflightWrites.count>0){ console.error(`実行中の書き込み${inflightWrites.count}件の完了を待っています（最大${Math.round(timeoutMs/1000)}秒）。`);
      const drained=await inflightWrites.wait(timeoutMs);
      if(!drained) console.error("警告: 実行中書き込みがタイムアウトまでに完了しませんでした。結果不明の可能性があるため、再実行前に状態を確認してください。"); }
    try{await receiver?.close();}catch{} process.exit(0); }; // #331/#577 スケジューラも止める
  process.stdin.on("end",()=>setTimeout(shutdown,250)); // #347 応答flush待ち
  process.on("SIGTERM",shutdown); process.on("SIGINT",shutdown); // #371 コメントに飲まれていた登録を復活
  console.error(
    mock
      ? `${SERVER_NAME} ${SERVER_VERSION} を stdio で起動しました（モックモード: 実APIには接続せず、架空データだけを返します）。`
      : `${SERVER_NAME} ${SERVER_VERSION} を stdio で起動しました（プロファイル=${toolProfile.profile}${toolProfile.readonly?"・読み取り専用":envFlag(process.env.BASE_MCP_ENABLE_WRITE)?"・書き込み有効":"・書き込み無効（読み取り既定）"}）。`, // #407 実効モード表示
  );
}

main().catch((e) => {
  console.error(`起動に失敗しました: ${(e as Error).message}`);
  process.exit(1);
});
