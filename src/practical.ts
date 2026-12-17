/** v0.0.17 候補141〜148: 実用性・安全性・導入容易性（分析の水増しではない）。 */
import { envFlag, invalidBooleanEnv } from "./env.js";
import { existsSync, accessSync, constants, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { parseShopProfiles, initialShopProfile, duplicateTokenProfiles, effectiveTokenValue } from "./profiles.js";
import { classifyWebhookUrl } from "./webhook.js";
import { verifyAuditChain } from "./dangerous.js";
import { effectiveStock, stockUnknown, hasStockValue, stockAnomalies, hasNegativeStock } from "./stock.js";
import { validNum, quantityOf, orderTotal, idKeyOf, firstIdKey, nameKeyOf, firstIdValue, idValue, charCount, truncateGraphemes, INVISIBLE_RE, hasVisibleText  , tieCmp , satAdd , firstVisibleText , codeTextOf } from "./values.js"; // 判定71
import { normalizeImageUrl } from "./images.js"; // 判定69
import { parseScheduleConfig } from "./scheduler.js";
import { isCancelled, undispatchedOrderState, pickOrderLines, orderHasLines, orderStatusKey, hasTimestamp, lookupOrderDetail, uniqueKeyOf } from "./normalize.js"; // #540 #719
import { parseTimestampMs } from "./dates.js";

export const KNOWN_ENV = [
  "BASE_ACCESS_TOKEN","BASE_API_BASE_URL","BASE_API_REFERENCE_URL", // 判定72 開発用（check-api-specの取得先差し替え。サーバー本体は読まないが未知env警告の対象にしない）"BASE_MCP_AUDIT_LOG","BASE_MCP_AUDIT_HMAC_KEY", // 判定74 監査HMAC鍵"BASE_MCP_CACHE",
  "BASE_MCP_DISABLE_ELICITATION","BASE_MCP_ENABLE_DELETE","BASE_MCP_ENABLE_DISPATCH_CANCEL",
  "BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE","BASE_MCP_ENABLE_PUBLISH","BASE_MCP_ENABLE_WRITE",
  "BASE_MCP_MASK_PII","BASE_MCP_MAX_WRITES_PER_SESSION","BASE_MCP_MOCK","BASE_MCP_PROFILES",
  "BASE_ACCESS_TOKEN_FILE","BASE_MCP_MAX_RESULT_CHARS","BASE_MCP_PROTECTED_CATEGORY_IDS","BASE_MCP_PROTECTED_ITEM_IDS","BASE_MCP_READONLY","BASE_MCP_SCHEDULE_FILE","BASE_MCP_SHOPS",
  "BASE_MCP_TOOL_PROFILE","BASE_MCP_UNMASK","BASE_MCP_WEBHOOK_SECRET","BASE_MCP_WEBHOOK_URL",
] as const;

export function buildDoctor(env: Record<string,string|undefined>, nodeVersion = process.versions.node, argv: string[] = []) {
  const findings: Array<{level:"ok"|"warn"|"error";code:string;message:string;next_action:string|null}> = [];
  const major = Number(nodeVersion.split(".")[0]);
  findings.push(major >= 20
    ? {level:"ok",code:"node_ok",message:`Node.js ${nodeVersion}（20以上）です。`,next_action:null}
    : {level:"error",code:"node_old",message:`Node.js ${nodeVersion} は古すぎます（20以上が必要）。`,next_action:"Node.js 20以上へ更新してください。"});
  // #586 defaultプロファイルが別env（default=BASE_MCP_TOKEN_SUB等）の構成を解決する。
  // その場合は BASE_ACCESS_TOKEN へ倒れず、default実体のenvだけを見る（別ショップ防止）。
  let initialTokenEnv = "BASE_ACCESS_TOKEN";
  try { initialTokenEnv = initialShopProfile(env as NodeJS.ProcessEnv).tokenEnv; } catch { /* profiles_invalidで別途報告 */ }
  // トークンファイル構成（BASE_ACCESS_TOKEN_FILE）も実効トークンとして有り判定する。
  // 値は形式検査（空白・引用符・短さ）にだけ使い、出力には含めない。
  const token = env[initialTokenEnv]?.trim() ? env[initialTokenEnv]
    : initialTokenEnv === "BASE_ACCESS_TOKEN" && env.BASE_ACCESS_TOKEN_FILE
      ? (effectiveTokenValue(env as NodeJS.ProcessEnv, initialTokenEnv) ?? "file-configured-placeholder") // #408 空はファイルへ（読めない場合は下のファイル検査でエラー）
      : undefined;
  if (!token && !argv.includes("--mock") && !envFlag(env.BASE_MCP_MOCK)) findings.push({level:"error",code:"token_missing",message:`${initialTokenEnv} が未設定です（--mock なら不要）。`,next_action: initialTokenEnv==="BASE_ACCESS_TOKEN" ? "BASE Developersで最小権限トークンを発行し、MCPクライアント設定のenvへ BASE_ACCESS_TOKEN として入れるか、トークンファイルのパスを BASE_ACCESS_TOKEN_FILE に指定してください（権限0600）。値は共有しないでください。" : `BASE Developersで最小権限トークンを発行し、defaultプロファイルの環境変数 ${initialTokenEnv} へ入れてください（トークンファイルは既定トークン専用のため、この構成では使えません）。値は共有しないでください。`});
  else if (token) {
    if (token !== token.trim() || /^["'].*["']$/.test(token.trim()))
      findings.push({level:"error",code:"token_format",message:"トークンに前後空白または引用符が混入している可能性があります（値は表示しません）。",next_action:"空白・引用符を除いて設定し直してください。"});
    else if (token.trim().length < 10)
      findings.push({level:"warn",code:"token_short",message:"トークンが短く、貼り付け不足の可能性があります（値は表示しません）。",next_action:"発行画面の値を欠けなく貼り直してください。"});
    else findings.push({level:"ok",code:"token_present",message:`トークンは設定されています（${initialTokenEnv}、値は表示しません）。`,next_action:null});
  }
  const unknown = Object.keys(env).filter(k => k.startsWith("BASE_") && !(KNOWN_ENV as readonly string[]).includes(k) && !k.startsWith("BASE_MCP_TOKEN_")); // #476 BASE_全般
  if (unknown.length) findings.push({level:"warn",code:"unknown_env",message:`未知の環境変数があります（タイプミスの可能性）: ${unknown.sort().join(", ")}`,next_action:"変数名を確認してください。未知の変数は安全機能を有効化しません。"});
  const danger = ["BASE_MCP_ENABLE_DELETE","BASE_MCP_ENABLE_PUBLISH","BASE_MCP_ENABLE_DISPATCH_CANCEL","BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"].filter(k=>envFlag(env[k]));
  if (envFlag(env.BASE_MCP_ENABLE_WRITE)) findings.push({level:"warn",code:"write_enabled",message:"書き込みが有効です。",next_action:"不要なときは BASE_MCP_ENABLE_WRITE を外してください。"});
  if (danger.length) findings.push({level:"warn",code:"danger_enabled",message:`危険操作フラグが有効です: ${danger.join(", ")}`,next_action:"使うときだけ有効化してください。"});
  if (envFlag(env.BASE_MCP_UNMASK)) findings.push({level:"warn",code:"unmask_enabled",message:"個人情報マスキング解除が許可されています。",next_action:"必要な作業時だけ有効化してください。"});
  for (const k of invalidBooleanEnv(env)) findings.push({level:"error",code:"boolean_env_invalid",message:`${k} の値が不正です（安全モードが無効になっています）。`,next_action:"1/true（有効）か 0/false（無効）で指定してください。"});
  // 判定74 #1518: 相対パスは起動時の作業ディレクトリで解決されるため、
  // doctor を実行したターミナルとAIクライアント起動時で別のファイルを
  // 指し得る。絶対パスを推奨し、相対パスは警告する（起動は止めない）。
  const isAbsPath = (p: string) => isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);
  if (env.BASE_ACCESS_TOKEN_FILE && !isAbsPath(env.BASE_ACCESS_TOKEN_FILE))
    findings.push({level:"warn",code:"token_file_relative_path",message:"BASE_ACCESS_TOKEN_FILE が相対パスです。起動時の作業ディレクトリによって別のファイルを指す可能性があります。",next_action:"絶対パスで指定してください。"});
  if (env.BASE_MCP_AUDIT_LOG && !isAbsPath(env.BASE_MCP_AUDIT_LOG))
    findings.push({level:"warn",code:"audit_log_relative_path",message:"BASE_MCP_AUDIT_LOG が相対パスです。起動時の作業ディレクトリによって別のファイルへ追記される可能性があります。",next_action:"絶対パスで指定してください。"});
  if (env.BASE_ACCESS_TOKEN_FILE) {
    try { if (!existsSync(env.BASE_ACCESS_TOKEN_FILE)) throw new Error("missing"); accessSync(env.BASE_ACCESS_TOKEN_FILE, constants.R_OK); if(!readFileSync(env.BASE_ACCESS_TOKEN_FILE,"utf8").trim()) throw new Error("empty");
      if (process.platform!=="win32" && (statSync(env.BASE_ACCESS_TOKEN_FILE).mode & 0o077)) findings.push({level:"warn",code:"token_file_permissions",message:"BASE_ACCESS_TOKEN_FILE の権限が広く、他のユーザーから読める可能性があります。",next_action:"chmod 600 で本人だけが読める権限にしてください。"}); } // #498
    catch { findings.push({level:"error",code:"token_file_unreadable",message:"BASE_ACCESS_TOKEN_FILE のファイルが存在しないか読めません。",next_action:"パスと読み取り権限を確認してください。"}); }
  }
  if (env.BASE_API_BASE_URL) {
    let okUrl=false; try { const u=new URL(env.BASE_API_BASE_URL); const local=u.hostname==="localhost"||u.hostname==="127.0.0.1";
      okUrl=!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==="/"||u.pathname==="")&&((u.protocol==="https:"&&u.hostname==="apiv2.thebase.com"&&(!u.port||u.port==="443"))||local); } catch {} // #497 origin厳密化
    if (!okUrl) findings.push({level:"error",code:"base_url_invalid",message:"BASE_API_BASE_URL が不正です（https、またはローカル確認用localhostのみ）。",next_action:"送信先URLを確認してください。"});
  }
  if (env.BASE_MCP_MAX_RESULT_CHARS !== undefined && env.BASE_MCP_MAX_RESULT_CHARS.trim()!=="") {
    try { parseMaxResultChars(env.BASE_MCP_MAX_RESULT_CHARS); }
    catch { findings.push({level:"error",code:"max_result_chars_invalid",message:"BASE_MCP_MAX_RESULT_CHARS は1000〜1000000の整数で指定してください。",next_action:"例: BASE_MCP_MAX_RESULT_CHARS=20000"}); }
  }
  const budget = parseWriteBudget(env.BASE_MCP_MAX_WRITES_PER_SESSION);
  if (env.BASE_MCP_MAX_WRITES_PER_SESSION !== undefined && budget === null)
    findings.push({level:"error",code:"write_budget_invalid",message:"BASE_MCP_MAX_WRITES_PER_SESSION は1以上の整数で指定してください。",next_action:"例: BASE_MCP_MAX_WRITES_PER_SESSION=20"});
  try { parseProtectedItemIds(env.BASE_MCP_PROTECTED_ITEM_IDS); parseProtectedItemIds(env.BASE_MCP_PROTECTED_CATEGORY_IDS); }
  catch { findings.push({level:"error",code:"protected_ids_invalid",message:"保護ID設定に不正な値があります。",next_action:"正の整数をカンマ区切りで指定してください。"}); }
  const profIdx=argv.indexOf("--profile"); const rawToolProfile = (argv.find(a=>a.startsWith("--profile="))?.slice(10)) ?? (profIdx>=0?argv[profIdx+1]:undefined) ?? env.BASE_MCP_TOOL_PROFILE;
  // 判定72: 実起動（resolveToolProfile）と同じく前後空白・大文字小文字を
  // 正規化して判定する（" Orders " 等を不正と誤判定しない）。
  const toolProfile = rawToolProfile?.trim().toLowerCase();
  if (rawToolProfile !== undefined && !["all","readonly","catalog","orders","analytics","marketing"].includes(toolProfile ?? "")) findings.push({level:"error",code:"tool_profile_invalid",message:"ツールプロファイル名が不正です。",next_action:"all/readonly/catalog/orders/analytics/marketing のいずれかで指定してください。"});
  { // 判定78 実起動（index: cli.schedulerFile ?? BASE_MCP_SCHEDULE_FILE）と
    // 同じくCLI優先。--scheduler=<path> と --scheduler <path> の両形式を読む。
    const schedEq=argv.find(a=>a.startsWith("--scheduler="))?.slice(12);
    const schedIdx=argv.indexOf("--scheduler");
    const schedArg=schedEq??(schedIdx>=0?argv[schedIdx+1]:undefined);
    const schedPath=schedArg??(env.BASE_MCP_SCHEDULE_FILE||undefined); // #427 形式まで検証
    if (schedArg!==undefined && (!schedArg || schedArg.startsWith("--")))
      findings.push({level:"error",code:"schedule_file_missing",message:"--scheduler にはスケジュール設定ファイルのパスが必要です。",next_action:"--scheduler=<設定JSONファイル> で指定してください。"});
    else if (schedPath && !existsSync(schedPath)) findings.push({level:"error",code:"schedule_file_missing",message:"スケジュール設定ファイルが存在しません。",next_action:"パスを確認してください。"});
    else if (schedPath) {
      // 判定78 実起動と同じく通常ファイル・サイズ上限（100万文字）を確認してから読む
      // （ディレクトリ・FIFO等の特殊ファイルや巨大ファイルで doctor が止まらない）。
      let schedStat: ReturnType<typeof statSync>|null=null;
      try { schedStat=statSync(schedPath); } catch { /* 下の missing 扱いへ */ }
      if (!schedStat) findings.push({level:"error",code:"schedule_file_missing",message:"スケジュール設定ファイルが存在しません。",next_action:"パスを確認してください。"});
      else if (!schedStat.isFile()) findings.push({level:"error",code:"schedule_file_not_file",message:"スケジュールファイルが通常ファイルではありません。",next_action:"通常ファイルのパスを指定してください。"});
      else if (schedStat.size>1_000_000) findings.push({level:"error",code:"schedule_file_too_large",message:"スケジュール設定が大きすぎます（最大100万文字）。",next_action:"スケジュール設定を100万文字以内にしてください。"});
      else { try{parseScheduleConfig(readFileSync(schedPath,"utf8"));}catch(e){findings.push({level:"error",code:"schedule_file_invalid",message:`スケジュール設定が不正です: ${e instanceof Error?e.message:String(e)}`,next_action:"schedule記法（interval:30m / daily:09:00 / weekly:mon:09:00）とtask名を確認してください。"});} }
    } }
  for (const alias of (env.BASE_MCP_SHOPS??"").split(",").map(s=>s.trim()).filter(Boolean)) { const k=`BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g,"_")}`; if(!env[k]) findings.push({level:"error",code:"shop_token_missing",message:`店舗 ${alias} のトークン環境変数 ${k} が未設定です。`,next_action:"店舗ごとにトークンを設定してください。"}); }
  if (env.BASE_MCP_WEBHOOK_URL) { let okHook=false; try{classifyWebhookUrl(env.BASE_MCP_WEBHOOK_URL);okHook=true;}catch{} if(!okHook) findings.push({level:"error",code:"webhook_url_invalid",message:"BASE_MCP_WEBHOOK_URL が不正です（Slack/Discord公式ホストのhttps・公式パス・userinfo/クエリ/非443ポートなし）。",next_action:"Slack/DiscordのIncoming Webhook URLを確認してください。"}); } // #497 本体と同判定
  if (env.BASE_MCP_WEBHOOK_SECRET!==undefined && env.BASE_MCP_WEBHOOK_SECRET.trim()==="") findings.push({level:"error",code:"webhook_secret_empty",message:"BASE_MCP_WEBHOOK_SECRET が空です（無認証に倒れる設定）。",next_action:"空でない値を設定するか、変数自体を外してください。"}); // #497
  try { const profs=parseShopProfiles(env as NodeJS.ProcessEnv); // #497 プロファイル定義不正・トークン欠落
    if(!argv.includes("--mock")&&!envFlag(env.BASE_MCP_MOCK)) for(const pr of profs) if(!effectiveTokenValue(env as NodeJS.ProcessEnv, pr.tokenEnv)) // トークンファイル経由（BASE_ACCESS_TOKEN）も有り判定
      findings.push({level:"error",code:"profile_token_missing",message:`プロファイル ${pr.name} のトークン環境変数 ${pr.tokenEnv} が未設定です。`,next_action:"店舗ごとにトークンを設定してください（値は共有しないでください）。"});
    for (const group of duplicateTokenProfiles(env as NodeJS.ProcessEnv)) // #585 値は出さず名前の組だけ
      findings.push({level:"warn",code:"duplicate_token_profiles",message:`プロファイル ${group.join(" / ")} が同一のトークン値を共有しています（同じショップとして二重計上・誤ラベルの原因になります。値は表示しません）。`,next_action:"店舗ごとに別のトークンを設定するか、不要なプロファイル定義を外してください。"});
  } catch(e){ findings.push({level:"error",code:"profiles_invalid",message:`プロファイル定義が不正です: ${e instanceof Error?e.message:String(e)}`,next_action:"BASE_MCP_PROFILES / BASE_MCP_SHOPS の形式を確認してください。"}); }
  if (env.BASE_MCP_AUDIT_LOG) { const ap=env.BASE_MCP_AUDIT_LOG; const dir=dirname(ap)||"."; // #497 監査ログ先の検出
    if(!existsSync(dir)) findings.push({level:"error",code:"audit_log_dir_missing",message:"BASE_MCP_AUDIT_LOG の親ディレクトリが存在しません。",next_action:"親ディレクトリを作成するか、パスを見直してください。"});
    else { try{accessSync(dir,constants.W_OK);}catch{findings.push({level:"error",code:"audit_log_not_writable",message:"BASE_MCP_AUDIT_LOG の親ディレクトリへ書き込めません。",next_action:"書き込み権限を確認してください。"});} }
    if(existsSync(ap)) { const v=verifyAuditChain(ap); if(!v.ok) findings.push({level:"error",code:"audit_log_invalid",message:`監査ログの検証に失敗しました: ${v.error??"不正"}`,next_action:"--verify-audit で確認し、改変・削除がないか調べてください。危険操作は追記を拒否します。"});
      if(process.platform!=="win32"&&(statSync(ap).mode&0o077)) findings.push({level:"warn",code:"audit_log_permissions",message:"監査ログファイルの権限が広く、他のユーザーから読める可能性があります。",next_action:"chmod 600 で本人だけが読める権限にしてください（新規追記時は自動で0600へ寄せます）。"}); } }
  return {
    ok: !findings.some(f=>f.level==="error"),
    network_checked: false,
    token_value_disclosed: false,
    configuration: {
      write_enabled: envFlag(env.BASE_MCP_ENABLE_WRITE),
      // 判定72: --readonly の値付き形式とCLI優先（=0/falseはenvを上書き）を実起動とそろえる
      readonly: toolProfile==="readonly" || (argv.some(a=>a==="--readonly"||a==="--readonly=1"||a==="--readonly=true")
        ? true
        : argv.some(a=>a==="--readonly=0"||a==="--readonly=false") ? false : envFlag(env.BASE_MCP_READONLY)),
      mask_pii: argv.includes("--mask-pii") || envFlag(env.BASE_MCP_MASK_PII),
      mock: argv.includes("--mock") || envFlag(env.BASE_MCP_MOCK),
      danger_flags_enabled: danger,
      protected_item_count: (()=>{try{return parseProtectedItemIds(env.BASE_MCP_PROTECTED_ITEM_IDS).size;}catch{return 0;}})(),
      max_writes_per_session: budget,
    },
    findings,
    next_steps: findings.filter(f=>f.next_action).map(f=>f.next_action as string),
  };
}

export type ConfigClient = "claude-desktop"|"cursor"|"vscode"|"generic"|"codex"|"gemini-cli"|"cline"|"windsurf";
export function buildClientConfig(client: ConfigClient, readonly = true, platform: string = process.platform) { // #381
  const baseArgs = ["-y","--ignore-scripts","base-mcp-jp",...(readonly?["--readonly"]:[])];
  const server = platform==="win32" ? { command:"cmd", args:["/c","npx",...baseArgs], env:{ BASE_ACCESS_TOKEN:"ここに発行したトークン" } }
    : { command:"npx", args:baseArgs, env:{ BASE_ACCESS_TOKEN:"ここに発行したトークン" } };
  const dest:Record<string,string>={"claude-desktop":"_noteを除くこのJSONを claude_desktop_config.json の設定として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。",cursor:"_noteを除くこのJSONを .cursor/mcp.json の設定として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。",vscode:"_noteを除くこのJSONを .vscode/mcp.json の設定として使ってください（settings.jsonではありません。既存設定がある場合は servers.base だけを移してください）。","gemini-cli":"_noteを除くこのJSONを ~/.gemini/settings.json の設定として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。",cline:"_noteを除くこのJSONをClineのMCP設定（cline_mcp_settings.json）として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。",windsurf:"_noteを除くこのJSONを ~/.codeium/windsurf/mcp_config.json の設定として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。",generic:"_noteを除くこのJSONをMCPクライアント設定として使ってください（既存設定がある場合は mcpServers.base だけを移してください）。"}; // #399/#428 _note自体は貼らない
  if (client === "vscode") return { _note:dest.vscode, servers:{ base:{ type:"stdio", ...server } } };
  if (client === "codex") return { _note:"config_toml の文字列だけを ~/.codex/config.toml へ貼ってください（_note と mcpServers は貼りません。mcpServersは他クライアント向けの参考です）。", config_toml:`[mcp_servers.base]\ncommand = "${server.command}"\nargs = ${JSON.stringify(server.args)}\n\n[mcp_servers.base.env]\nBASE_ACCESS_TOKEN = "ここに発行したトークン"\n`, mcpServers:{ base:server } };
  return { _note:dest[client]??dest.generic, mcpServers:{ base:server } };
}

export const csvCell = (v: unknown) => { // #293 全CSV共通
  let s = v === null || v === undefined ? "" : String(v);
  const numeric = typeof v === "number" || /^-?\d+(\.\d+)?$/.test(s);
  // #493 ゼロ幅・不可視文字・全角記号を前置した数式迂回も検出する
  const stripped=s.replace(/^[\s\u0000-\u0020\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]+/,"");
  if (!numeric && (/^[=+\-@|%]/.test(stripped)||/^[\t\r]/.test(s)||/^[＝＋－＠]/.test(stripped))) s = `'${s}`; // #268/#293 数式化防止、負数は数値のまま
  // 判定70/74 文字列の先行ゼロ・指数・日付/時刻・%・真偽・通貨様文字列を
  // 表計算で数値/日付/時刻/真偽へ変換させない（商品コード等の保持。数値型は対象外）
  else if (typeof v === "string") {
    const t = s.trim().normalize("NFKC").replace(INVISIBLE_RE, "");
    const dateLike = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.test(t)
      || /^\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?$/.test(t)
      || /^\d{4}[-/.]\d{1,2}$/.test(t) // 判定77 年月だけ（2026-12/2026/12）も日付化させない
      || /^\d{1,2}[-/.]\d{4}$/.test(t) // 判定78 月/年（12/2026）も日付化させない
      || /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[- ]\d{2,4}$/i.test(t) // 判定78 Jan-26 等の月名-年
      || /^\d{2,4}[- ](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/i.test(t) // 判定78 26-Jan 形式
      || /^\d{4}年\d{1,2}月\d{1,2}日$/.test(t);
    const timeLike = /^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?$/.test(t); // 判定77 小数秒付き時刻も保護
    const percentLike = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/.test(t);
    const boolLike = /^(?:true|false)$/i.test(t);
    const currencyLike = /^(?:[¥$€£]|JPY|USD|EUR)\s*[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/i.test(t)
      || /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:円|¥|JPY|USD|EUR)$/i.test(t);
    const groupedLike = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t);
    // 判定77 先頭ドット（.50）・末尾ドット（5.）・ドット指数（.5e3/1.e3）も数値化させない
    if (/^-?0\d/.test(t) || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(t)
      || /^[+-]?(?:\.\d+|\d+\.)$/.test(t)
      || /^[+-]?\d+\.\d*0$/.test(t) // 判定78 "100.0"/"1000.00" 等の末尾ゼロ小数は文字列として保持（100へ変換させない）
      || dateLike || timeLike || percentLike || boolLike || currencyLike || groupedLike) s = `'${s}`;
  }
  return `"${s.replace(/"/g,'""')}"`;
};
export function catalogToCsv(items: any[]): string {
  const head = ["id","name","price","stock","visible","identifier","categories","stock_unknown"];
  const str=(v:any)=>typeof v==="string"?v:(typeof v==="number"&&Number.isFinite(v)?v:""); // 判定61 非文字列名・コードを"[object Object]"にしない
  const catText=(i:any):string=>{ // #960 category_name/category単独・要素別名もカテゴリとして出す
    // 判定64 categories が不正要素だけの場合は category_name/category/category_id へ倒し、空カテゴリにしない
    if(Array.isArray(i.categories)&&i.categories.length){
      const labels=i.categories.map((c:any)=>c&&typeof c==="object"&&!Array.isArray(c)?(firstVisibleText(c.name,c.category_name)||(firstIdKey(c.id,c.category_id)!==null?(idKeyOf(i.category_id)!==null&&firstIdKey(c.id,c.category_id)===idKeyOf(i.category_id)&&hasVisibleText(i.category_name)?firstVisibleText(i.category_name):String(firstIdValue(c.id,c.category_id))):"")):"").filter((x:any)=>x!==""); /* 判定74 */ // 判定65 category_id一致時のcategory_nameで補完
      if(labels.length)return [...new Map(labels.map((x:string)=>[nameKeyOf(x),x])).values()].join(" / "); // 判定69 同一カテゴリ重複要素を二重表示しない
    }
    const flatCat=firstVisibleText(i.category_name,i.category); if(flatCat)return flatCat; // 判定74
    if(i.category&&typeof i.category==="object"&&!Array.isArray(i.category)){
      const nm=firstVisibleText(i.category.name,i.category.category_name); // 判定74
      if(nm)return nm;
      if(firstIdKey(i.category.id,i.category.category_id)!==null)return String(firstIdValue(i.category.id,i.category.category_id));
    }
    if(idKeyOf(i.category_id)!==null)return String(idValue(i.category_id)); // 判定74 表示ID正規化 // 判定64 category_id単独形状
    return ""; };
  const rows = items.map(i=>[firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */??"",firstVisibleText(i.name,i.title) /* 判定66/74 */,validNum(i.price)??"",effectiveStock(i),i.visible===true?true:i.visible===false?false:"",codeTextOf(i.identifier,i.code,i.sku) /* 判定77 sku別名 */, /* 判定74 表示識別子 */
    catText(i),stockUnknown(i)]); // #597/#609 nullカテゴリ要素で例外にしない
  return [head,...rows].map(r=>r.map(csvCell).join(",")).join("\n");
}

export function cloneDraftPayload(item: any, opts:{new_name?:string;copy_stock?:boolean;new_identifier?:string}={}) {
  // #967 非文字列名を "[object Object]（コピー）" にしない。負価格・小数/負/不明在庫は複製先へ持ち込まない
  const baseName = firstVisibleText(item?.name,item?.title)||"商品"; // 判定74
  const name = truncateGraphemes(firstVisibleText(opts.new_name)||`${baseName}（コピー）`,255); // 判定74 // 判定69 書記素で切り詰めサロゲートを分断しない
  const price = validNum(item?.price);
  const anom = stockAnomalies(item);
  const copyableStock = !stockUnknown(item) && !anom.decimal && !anom.negative && !hasNegativeStock(item)
    && Number.isInteger(effectiveStock(item)) && effectiveStock(item) >= 0;
  return {
    name,
    price: price!==null&&price>0?price:0, // #601 price:true等を1円に化けさせない #967 負価格も持ち込まない
    stock: opts.copy_stock && copyableStock ? effectiveStock(item) : 0, // #529 種類合計 #967 異常・不明在庫は0（プレビューで確認可能）
    ...(firstVisibleText(item?.detail,item?.description) ? {detail:firstVisibleText(item?.detail,item?.description)} : {}), // 判定52/74
    ...(codeTextOf(opts.new_identifier) ? {identifier:codeTextOf(opts.new_identifier)} : {}), // 判定74 不可視のみコードを持ち込まない
    // 実測2026-12-14: 作成APIは type / item_tax_type 必須、visible は未認識キー。
    type:"normal",
    item_tax_type: item?.item_tax_type==="reduced" ? "reduced" : "standard",
    visible:false,
  };
}

export function currentStock(item:any, variationId?:number): number|null {
  if (variationId !== undefined) {
    // 判定76 小数ID（1.5）・巨大ID（1e21）も idKeyOf の正規キーで照合する
    // （String(1e21)="1e+21" では正規キーと一致せず在庫不明に化ける）。
    // 同一種類IDの重複行では在庫が取れる行を優先する（先行の欠落行で不明にしない）。
    const vk = idKeyOf(variationId);
    const rows = Array.isArray(item.variations) ? item.variations.filter((x:any)=>x&&typeof x==="object"&&!Array.isArray(x)&&vk!==null&&firstIdKey(x.id,x.variation_id)===vk) : []; // #961/#973
    const v = rows.find((x:any)=>hasStockValue(x.stock)) ?? rows[0];
    return hasStockValue(v?.stock) ? validNum(v.stock) : null; // #598 空白/非数値/真偽値/配列は不明
  }
  return hasStockValue(item.stock) ? validNum(item.stock) : null; // #598
}
export function adjustedStock(current:number, expected:number, delta:number): number {
  // 判定70 NaN・小数の在庫/増減を通して NaN・小数在庫を書き込ませない
  if (!Number.isInteger(current) || !Number.isInteger(expected) || !Number.isInteger(delta))
    throw new Error("現在在庫・想定在庫・増減はすべて整数で指定してください。実行しませんでした。");
  if (current !== expected) throw new Error(`在庫が想定と違います（現在${current}、想定${expected}）。注文等で動いた可能性があるため実行しませんでした。再確認してください。`);
  const next = current + delta;
  if (next < 0) throw new Error(`在庫がマイナスになります（現在${current}、増減${delta}）。実行しませんでした。`);
  if (next > 100000) throw new Error("在庫上限100000を超えます。実行しませんでした。");
  return next;
}

export function parseProtectedItemIds(value:string|undefined): Set<number> {
  if (!value) return new Set();
  const out=new Set<number>();
  for(const s of value.split(/[,\s]+/).filter(Boolean)){
    if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<=0)
      throw new Error("保護ID設定に不正な値があります。正の整数をカンマ区切りで指定してください（保護漏れ防止のため実行しません）。"); // #271 fail-closed / #574 不正値は再掲しない
    out.add(Number(s));
  }
  return out;
}
export function parseWriteBudget(value:string|undefined): number|null {
  if (value === undefined || value.trim()==="") return null;
  if (!/^\d+$/.test(value.trim())) return null; // #728 1e3/0x10/+5/5.0等を整数指定として通さない
  const n = Number(value.trim());
  return Number.isInteger(n) && n>=1 && n<=100000 ? n : null;
}

/** 引用符・改行入りセルに対応する最小CSVパーサ。#294 物理行番号つき版が正。 */
export function parseCsvWithLines(text:string): Array<{row:string[];line:number}> {
  const rows:Array<{row:string[];line:number}>=[]; let row:string[]=[], cell="", quoted=false, cellStarted=false, afterQuote=false;
  let line=1, recordLine=1, recordQuoted=false;
  const pushRow=()=>{ row.push(cell); cell=""; cellStarted=false; afterQuote=false;
    // 判定74 区切り・引用符のある空レコード（,, / ""）は黙殺せず残す。真の空行だけ飛ばす
    if (row.length>1 || recordQuoted || row.some(x=>x.trim()!=="")) rows.push({row,line:recordLine});
    row=[]; recordQuoted=false; };
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (quoted) {
      if (c==='"' && text[i+1]==='"') { cell+='"'; i++; }
      else if (c==='"') { quoted=false; afterQuote=true; }
      else { if (c==="\n" || (c==="\r" && text[i+1]!=="\n")) line++; cell+=c; } // 判定69 引用符内CR単独改行も行数に数える
    } else if (afterQuote) {
      if (c===" "||c==="\t") { /* 判定68 閉じ引用符後の空白は区切り前の空白として許容する */ }
      else if (c===",") { row.push(cell); cell=""; cellStarted=false; afterQuote=false; }
      else if (c==="\n" || c==="\r") { if (c==="\r" && text[i+1]==="\n") i++; line++; pushRow(); recordLine=line; }
      else throw new Error(`CSVの閉じ引用符の直後に不正な文字があります（${line}行目）。`);
    }
    else if (c==='"' && (!cellStarted || cell.trim()==="")) { cell=""; quoted=true; cellStarted=true; recordQuoted=true; } // 判定69 開き引用符前の空白も区切り前の空白として許容する
    else if (c===",") { row.push(cell); cell=""; cellStarted=false; }
    else if (c==="\n" || c==="\r") {
      if (c==="\r" && text[i+1]==="\n") i++; line++; pushRow(); recordLine=line;
    } else { cell+=c; cellStarted=true; }
  }
  if (quoted) throw new Error("CSVの引用符が閉じていません。");
  pushRow();
  return rows;
}
export function parseCsv(text:string): string[][] { return parseCsvWithLines(text).map(r=>r.row); }
function parseCsvLegacy(text:string): string[][] {
  const rows:string[][]=[]; let row:string[]=[], cell="", quoted=false, cellStarted=false;
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (quoted) {
      if (c==='"' && text[i+1]==='"') { cell+='"'; i++; }
      else if (c==='"') quoted=false;
      else cell+=c;
    } else if (c==='"' && !cellStarted) { quoted=true; cellStarted=true; } // #268 セル途中の引用符は通常文字
    else if (c===",") { row.push(cell); cell=""; cellStarted=false; }
    else if (c==="\n" || c==="\r") {
      if (c==="\r" && text[i+1]==="\n") i++;
      row.push(cell); cell=""; cellStarted=false;
      if (row.some(x=>x.trim()!=="")) rows.push(row);
      row=[];
    } else { cell+=c; cellStarted=true; }
  }
  if (quoted) throw new Error("CSVの引用符が閉じていません。"); // #268
  row.push(cell);
  if (row.some(x=>x.trim()!=="")) rows.push(row);
  return rows;
}

export function validateItemCsv(text:string) {
  let parsed:Array<{row:string[];line:number}>;
  try { parsed = parseCsvWithLines(text.replace(/^\uFEFF/,"")); }
  catch(e){ const msg=(e as Error).message; const m=/（(\d+)行目）/.exec(msg);
    return {ok:false,total_rows:0,valid_rows:0,errors:[{row:m?Number(m[1]):1,message:msg}],drafts:[]}; } // 判定74
  const rows = parsed.map(x=>x.row); const lineOf = (r:number)=>parsed[r]?.line ?? r+1;
  const headerLine = lineOf(0); // 判定74 先行空行がある場合もヘッダー実物理行で報告する
  try { /* legacy catch互換 */ }
  catch(e){ return {ok:false,total_rows:0,valid_rows:0,errors:[{row:1,message:(e as Error).message}],drafts:[]}; }
  if (!rows.length) { const nl=text.replace(/\r\n?/g,"\n"); const rowNo=Math.max(1,nl.split("\n").length-(nl.endsWith("\n")?1:0));
    return {ok:false,total_rows:0,valid_rows:0,errors:[{row:rowNo,message:"CSVが空です"}],drafts:[]}; } // 判定74
  const alias:Record<string,string>={name:"name","商品名":"name",price:"price","価格":"price",stock:"stock","在庫":"stock","在庫数":"stock",detail:"detail","説明":"detail","商品説明":"detail",identifier:"identifier","商品コード":"identifier"};
  // 判定78 catalogToCsv（export_catalog format=csv）の出力ヘッダー
  // id/visible/categories/stock_unknown は往復取込で許容する。ただし
  // 下書き作成には使わず（ID・公開状態・カテゴリ・在庫不明フラグを持ち込まない）、
  // ignored_headers と note で明示する。
  const ignoredAlias:Record<string,string>={id:"id",item_id:"id","商品ID":"id",visible:"visible","公開":"visible","公開状態":"visible",categories:"categories",category:"categories","カテゴリ":"categories",stock_unknown:"stock_unknown","在庫不明":"stock_unknown"};
  const ignoredHeaders:string[]=[];
  const headers = rows[0].map(h=>{const c=h.normalize("NFKC").replace(INVISIBLE_RE,"").trim();
    const a=alias[c.toLowerCase()] ?? alias[c];
    if(a)return a;
    const ig=ignoredAlias[c.toLowerCase()] ?? ignoredAlias[c];
    if(ig){ if(!ignoredHeaders.includes(ig))ignoredHeaders.push(ig); return `__ignored_${ig}`; }
    return "";}); // 判定68/74 全角・不可視混入ヘッダーも読む
  const errors:Array<{row:number;message:string}>=[]; // 判定78
  rows[0].forEach((h,i)=>{ if(!headers[i]) errors.push({row:headerLine,message:hasVisibleText(h)?`未知のヘッダーです: ${h.replace(INVISIBLE_RE,"").trim()}（使えるのは name/price/stock/detail/identifier と日本語名です）`:"ヘッダーが空の列があります"}); }); // #572 未知ヘッダーを黙って捨てない // 判定72 不可視のみヘッダーは空
  if (!headers.includes("name") || !headers.includes("price")) errors.push({row:headerLine,message:"ヘッダーに name（商品名）と price（価格）が必要です"});
  const dupHeader=headers.filter((h,i)=>h&&headers.indexOf(h)!==i);
  if (dupHeader.length) errors.push({row:headerLine,message:`ヘッダーが重複しています: ${[...new Set(dupHeader)].join(",")}`}); // #268
  const drafts:any[]=[]; const seenId=new Map<string,number>();
  for (let r=1;r<rows.length && r<=100;r++) {
    const o:any={}; headers.forEach((h,i)=>{ if(h) o[h]=(rows[r][i]??"").replace(INVISIBLE_RE,"").trim(); }); // 判定74 取込値の不可視文字を除去する
    // 判定78 catalogToCsv の文字列保護（先頭シングルクォート）を往復取込で
    // 外す（'00123 / '2026-12 / '100.0 等を元の文字列として取り込む）。
    const unprotect=(v:any)=>{ if(typeof v!=="string"||!v.startsWith("'"))return v;
      const t=v.slice(1);
      return (/^-?0\d/.test(t)||/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(t)
        ||/^[+-]?(?:\.\d+|\d+\.|\d+\.\d*0)$/.test(t)
        ||/^\d{4}[-/.]\d{1,2}([-/ .]\d{1,2})?$/.test(t)||/^\d{1,2}[-/.](\d{1,2}([-/ .]\d{2,4})?|\d{4})$/.test(t)
        ||/^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[- ]\d{2,4}$/i.test(t)
        ||/^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)||/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/.test(t)
        ||/^(?:true|false)$/i.test(t))?t:v; };
    o.name=unprotect(o.name); o.detail=unprotect(o.detail); o.identifier=unprotect(o.identifier);
    const rowNo=lineOf(r); let valid=true; // #294
    if (rows[r].length>headers.length) { errors.push({row:rowNo,message:`列数がヘッダー（${headers.length}列）より多いです（余分な列があります）`}); valid=false; } // #572 余分列を黙って捨てない
    if (!hasVisibleText(o.name)) { errors.push({row:rowNo,message:"商品名が空です"}); valid=false; } // 判定72 不可視のみの商品名は空
    // 判定69 桁区切りは正しい3桁区切りだけ受理し、内部空白・不正なカンマ位置を黙って除去して別金額にしない
    const priceText=String(o.price??"").replace(/[０-９，￥]/g,(c:string)=>"0123456789,¥"["０１２３４５６７８９，￥".indexOf(c)]).replace(/^[¥]\s*/,"").replace(/\s*円$/,"");
    const priceRaw=/^\d{1,3}(,\d{3})+$/.test(priceText)?priceText.replace(/,/g,""):priceText;
    const price=/^\d+$/.test(priceRaw)?Number(priceRaw):NaN; // #268 空欄/16進/指数を0円等に化けさせない
    if (!Number.isInteger(price)||price<0||price>100_000_000) { errors.push({row:rowNo,message:"価格は0以上の整数（円）で指定してください（空欄不可）"}); valid=false; }
    const stockText=String(o.stock??"").replace(/[０-９，]/g,(c:string)=>"0123456789,"["０１２３４５６７８９，".indexOf(c)]); // 判定68 全角在庫も読む
    const stockRaw=/^\d{1,3}(,\d{3})+$/.test(stockText)?stockText.replace(/,/g,""):stockText; // 判定69 在庫の桁区切りも価格と同基準
    const stock=o.stock===undefined||o.stock===""?0:(/^\d+$/.test(stockRaw)?Number(stockRaw):NaN);
    if (!Number.isInteger(stock)||stock<0||stock>1_000_000) { errors.push({row:rowNo,message:"在庫は0以上の整数で指定してください"}); valid=false; }
    if (o.name && charCount(o.name)>255) { errors.push({row:rowNo,message:"商品名は255文字以内です"}); valid=false; } // 判定69 書記素で数え絵文字名を水増ししない
    // 判定72 不可視文字を除いてから判定する。不可視のみのコードは欠落として扱い、
    // 重複判定にも入れない（空コード同士を重複にしない）
    if (o.identifier) { o.identifier=o.identifier.normalize("NFKC").replace(INVISIBLE_RE,"").trim(); if(!o.identifier) delete o.identifier; } // 判定69 全角英数字コードも半角へ寄せる（ヘッダー・価格と同基準）
    if (o.identifier && !/^[a-zA-Z0-9_-]{1,50}$/.test(o.identifier)) { errors.push({row:rowNo,message:"商品コードは英数字・ハイフン・アンダースコアで50文字以内です"}); valid=false; } // #702
    if (o.identifier) {
      if (seenId.has(o.identifier)) { errors.push({row:rowNo,message:`商品コードが${seenId.get(o.identifier)}行目と重複しています`}); valid=false; }
      else seenId.set(o.identifier,rowNo);
    }
    if (valid) drafts.push({name:o.name,price,stock,...(hasVisibleText(o.detail)?{detail:o.detail}:{}),...(o.identifier?{identifier:o.identifier}:{})}); // 判定72 不可視のみの説明は持ち込まない
  }
  if (rows.length-1>100) errors.push({row:lineOf(101),message:"一度に検証できるのは100行までです。分割してください"});
  return {ok:errors.length===0,total_rows:rows.length-1,valid_rows:drafts.length,errors,drafts,
    ...(ignoredHeaders.length?{ignored_headers:ignoredHeaders}:{}), // 判定78 往復用に許容したが取り込まない列を明示
    note:"検証のみで作成はしません。問題なければ bulk_create_item_drafts（最大20件・非公開固定）へ渡してください。"
      +(ignoredHeaders.length?`catalog CSVの列（${ignoredHeaders.join(", ")}）は検証では許容しましたが、下書きには取り込みません（ID・公開状態・カテゴリ・在庫不明フラグは引き継がれません。stock_unknown=true の行は stock が既知分の下限の可能性があります）。`:"")};
}

/** v0.0.18 候補153〜160 */
export function diffCatalog(current:any[], previous:any[]) {
  // #543/#610 identifier優先、なければid。数値IDは先行ゼロ・型違いを同一視する。
  // 判定71 商品コードの全角・不可視文字ゆれで追加+削除に分裂させない（duplicateIdentifiersと統一）
  // 判定72 identifier が空・空白・不可視のみなら欠落として code へフォールバックする
  const codeOf=(i:any)=>{for(const raw of [i?.identifier,i?.code,i?.sku]){ // 判定76 数値identifier・sku別名もコードとして読む（123 と "123" を変更にしない）
      const code=codeTextOf(raw); if(code)return code; } return null;};
  // 判定78 第2別名（identifier の後ろの code/sku/barcode 等）の変更も検知する。
  // 主コードと同値の別名・別名同士の入替は変更にせず、主コード以外の
  // 相異なるコード値の集合で比べる（{identifier:A,code:B}→{identifier:A,sku:C} を検知）。
  const codeExtrasOf=(i:any):string[]=>{const primary=codeOf(i);
    return [...new Set([i?.identifier,i?.code,i?.sku,i?.barcode].map((raw:any)=>codeTextOf(raw)).filter((c:string)=>c&&c!==primary))].sort();};
  const codeSigOf=(i:any)=>[codeOf(i),...codeExtrasOf(i)];
  const keyOf=(i:any)=>{ const code=codeOf(i);
    if(code)return `code:${code}`; const k=firstIdKey(i?.id,i?.item_id); /* 判定77 item_id別名 */ return k!==null?`id:${k}`:null; };
  const dup=(arr:any[])=>{const m=new Map<string,number>();for(const i of arr){const k=keyOf(i);if(k)m.set(k,satAdd(m.get(k)??0,1));}return [...m].filter(([,n])=>n>1).map(([k])=>k);}; // #403
  const duplicate_keys={current:dup(current),previous:dup(previous)};
  const missing_keys={current:current.filter(i=>!keyOf(i)).length,previous:previous.filter(i=>!keyOf(i)).length};
  const displayName=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:null); // 判定73 不可視のみは欠落
  // 判定58: identifier 一致を優先しつつ、同一IDで identifier が変わった商品も
  // 追加＋削除ではなく changed として対応付ける（ID一致で残りを結ぶ）。
  const prevByCode=new Map<string,number[]>(); const prevById=new Map<string,number[]>();
  previous.forEach((p,idx)=>{ const code=codeOf(p); if(code)prevByCode.set(code,[...(prevByCode.get(code)??[]),idx]);
    const ik=firstIdKey(p?.id,p?.item_id); /* 判定77 */ if(ik!==null)prevById.set(ik,[...(prevById.get(ik)??[]),idx]); });
  const matchedPrev=new Set<number>();
  const pairs:Array<{key:string,c:any,o:any}>=[]; const added:any[]=[];
  current.forEach((c,idx)=>{
    const code=codeOf(c); const ik=firstIdKey(c?.id,c?.item_id); /* 判定77 */
    let prevIdx:number|undefined; let matchKey:string|null=null;
    if(code){ prevIdx=(prevByCode.get(code)??[]).find(i=>!matchedPrev.has(i)); if(prevIdx!==undefined)matchKey=`code:${code}`; }
    if(prevIdx===undefined&&ik!==null){ prevIdx=(prevById.get(ik)??[]).find(i=>!matchedPrev.has(i)); if(prevIdx!==undefined)matchKey=`id:${ik}`; }
    if(prevIdx===undefined){ added.push({key:keyOf(c)??`missing:current:${idx}`,name:displayName(c)}); return; }
    matchedPrev.add(prevIdx);
    pairs.push({key:matchKey!,c,o:previous[prevIdx]});
  });
  const removed=previous.map((p,idx)=>({p,idx})).filter(({idx})=>!matchedPrev.has(idx))
    .map(({p,idx})=>({key:keyOf(p)??`missing:previous:${idx}`,name:displayName(p)}));
  const changed:any[]=[];
  for(const {key:k,c,o} of pairs){
    const fields:any[]=[];
    if(codeOf(c)!==codeOf(o))fields.push({field:"identifier",before:codeOf(o),after:codeOf(c)}); // 判定58
    else if(JSON.stringify(codeExtrasOf(c))!==JSON.stringify(codeExtrasOf(o)))
      fields.push({field:"identifier",before:codeSigOf(o),after:codeSigOf(c)}); // 判定78 第2別名の変更
    // 判定66 identifier 一致で対応付けた場合も商品IDの変化を黙って見逃さない
    if(firstIdKey(c?.id,c?.item_id)!==firstIdKey(o?.id,o?.item_id))fields.push({field:"id",before:firstIdValue(o?.id,o?.item_id),after:firstIdValue(c?.id,c?.item_id)}); /* 判定77 */
    // #610 name/title は同じ表示名の別名。入替だけでは変更と判定しない
    // 判定77 不可視文字・前後空白だけの差も変更としない
    const normText=(x:string|null)=>x===null?null:x.replace(INVISIBLE_RE,"").trim();
    if(normText(displayName(c))!==normText(displayName(o)))fields.push({field:"name",before:displayName(o),after:displayName(c)});
    const cp=validNum(c.price),op=validNum(o.price);
    if(cp!==op)fields.push({field:"price",before:op,after:cp});
    const cpp=validNum(c.proper_price),opp=validNum(o.proper_price); // 判定77 定価の変更も検出する
    if(cpp!==opp)fields.push({field:"proper_price",before:opp,after:cpp});
    const cv=c.visible===true?true:c.visible===false?false:null, ov=o.visible===true?true:o.visible===false?false:null;
    if(cv!==ov)fields.push({field:"visible",before:ov,after:cv});
    const eff=(i:any)=>effectiveStock(i);
    // 判定78 親stockの変更を種類合計（effectiveStock）で隠さない。
    // 種類合計が同じでも親stock（欠落/不正/数値の区別込み）が変われば変更として出す。
    const parentStockSig=(i:any)=>{const n=validNum(i?.stock); if(n!==null)return `num:${n}`;
      if(i?.stock===null||i?.stock===undefined||(typeof i?.stock==="string"&&i.stock.replace(INVISIBLE_RE,"").trim()===""))return "missing";
      return `invalid:${Array.isArray(i.stock)?"array":typeof i.stock}`;};
    if(eff(c)!==eff(o)||stockUnknown(c)!==stockUnknown(o)||parentStockSig(c)!==parentStockSig(o))
      fields.push({field:"stock",before:eff(o),after:eff(c),before_stock_unknown:stockUnknown(o),after_stock_unknown:stockUnknown(c),
        before_parent_stock:validNum(o.stock),after_parent_stock:validNum(c.stock)}); // 判定78
    // #968 カテゴリ付け替え・説明変更・種類在庫の再配分（合計不変）も変更として出す。
    // 順序だけの違いは変更にしない（ソートして比較）。detail/description は別名として寄せる。
    const catSig=(i:any):string[]=>{
      // 判定64 署名にカテゴリ名・親IDも含める（改名・親変更を検出する）。
      // categories が不正要素だけなら category_name/category/category_id 単独形状へ倒す。
      const sigOf=(id:any,nm:string,parentId:any,parentName="")=>JSON.stringify([idKeyOf(id),nm,idKeyOf(parentId),parentName]); // 判定71 親カテゴリ名だけの変更も検出する
      const parentNameOf=(c:any)=>{ // 判定73 parent_nameフラット形状も親名として署名に含める
        if(c?.parent&&typeof c.parent==="object"){const n=hasVisibleText(c.parent.name)?c.parent.name.trim():(hasVisibleText(c.parent.category_name)?c.parent.category_name.trim():""); if(n)return n;}
        return hasVisibleText(c?.parent_name)?c.parent_name.trim():""; };
      const parentIdOf=(c:any)=>firstIdValue(c?.parent&&typeof c.parent==="object"?firstIdValue(c.parent.id,c.parent.category_id):null,c?.parent_id); // 判定67
      const nameOfCat=(c:any)=>hasVisibleText(c?.name)?c.name.trim():(hasVisibleText(c?.category_name)?c.category_name.trim():""); // 判定73
      if(Array.isArray(i?.categories)&&i.categories.length){
        const sigs=[...new Set<string>(i.categories.filter((x:any)=>x&&typeof x==="object"&&!Array.isArray(x)
            &&(firstIdKey(x.id,x.category_id)!==null||nameOfCat(x)!==""))
          .map((x:any)=>sigOf(firstIdValue(x.id,x.category_id),nameOfCat(x),parentIdOf(x),parentNameOf(x))))].sort(); // 判定63 同一カテゴリの重複要素は変更にしない
        if(sigs.length)return sigs;
      }
      const nm=hasVisibleText(i?.category_name)?i.category_name.trim()
        :(hasVisibleText(i?.category)?i.category.trim():""); // 判定73
      if(nm||idKeyOf(i?.category_id)!==null)return [sigOf(i?.category_id,nm,i?.parent_id,parentNameOf(i))]; // 判定64 category_id単独形状 / 判定73 親名変更も検出
      if(i?.category&&typeof i.category==="object"&&!Array.isArray(i.category))
        return [sigOf(firstIdValue(i.category.id,i.category.category_id),nameOfCat(i.category),parentIdOf(i.category),parentNameOf(i.category))];
      return []; };
    const cCats=catSig(c),oCats=catSig(o);
    if(JSON.stringify(cCats)!==JSON.stringify(oCats))fields.push({field:"categories",before:oCats,after:cCats});
    const desc=(i:any):string|null=>hasVisibleText(i?.detail)?i.detail:(hasVisibleText(i?.description)?i.description:null); // 判定73
    if(normText(desc(c))!==normText(desc(o)))fields.push({field:"detail",before:desc(o),after:desc(c)}); // 判定77 不可視・前後空白だけの差は変更にしない
    // 判定72 種類の在庫・価格は数値／欠落／不正を区別する（不正→欠落の変化も検出する）
    const numSig=(x:any)=>{const n=validNum(x); if(n!==null)return ["num",n];
      if(x===null||x===undefined||(typeof x==="string"&&x.replace(INVISIBLE_RE,"").trim()===""))return ["missing"];
      return ["invalid",Array.isArray(x)?"array":typeof x,typeof x==="string"||typeof x==="number"||typeof x==="boolean"||typeof x==="bigint"?String(x):""];};
    const varSig=(i:any):string[]=>Array.isArray(i?.variations)?[...new Set<string>(i.variations.filter((v:any)=>v&&typeof v==="object"&&!Array.isArray(v))
      .map((v:any)=>JSON.stringify([firstIdKey(v.id,v.variation_id),
        firstVisibleText(v.name,v.variation_name,v.title), /* 判定77 */ /* 判定74 */
        numSig(v.stock),numSig(v.price),codeSigOf(v)])))].sort():[]; /* 判定77 barcodeだけの変更も検出 判定78 第2別名の変更も検出 */ // 判定63 同一種の重複要素は変更にしない // 判定71 種類コードだけの変更も検出する
    const cVars=varSig(c),oVars=varSig(o);
    if(JSON.stringify(cVars)!==JSON.stringify(oVars))fields.push({field:"variations",before:oVars,after:cVars});
    // 判定63 画像の差し替え・増減も変更として出す（images/img/image_url等の形状を寄せ、順序・重複は変更にしない）
    const imgSig=(i:any):string[]=>{const out=new Set<string>();
      // 判定68 深いネストでも再帰で落ちないよう明示スタックで走査し、image_id別名も読む
      const stack:any[]=["images","img","image_url","img_url","image_urls","image"].map(k=>i?.[k]);
      const visited=new Set<any>(); // 判定77 循環ネストで止まらない
      while(stack.length){const v=stack.pop();
        if(v&&typeof v==="object"){if(visited.has(v))continue;visited.add(v);}
        if(typeof v==="string"){const t=v.trim(); if(t)out.add("url:"+normalizeImageUrl(t)); continue;} // 判定69 URL表記ゆれを変更にしない
        if(Array.isArray(v)){for(const e of v)stack.push(e); continue;}
        if(v&&typeof v==="object"){const id=firstIdKey(v.id,v.image_id,v.imageId);
          // 判定77 {image:{url:...}} / {image:"..."} 等のネスト形状も辿り、差し替えを検知する
          for(const kk of ["image","img","images"]) if(typeof v[kk]==="string"||(v[kk]&&typeof v[kk]==="object"))stack.push(v[kk]);
          for(const kk of ["url","src","href","image_url","img_url"]) if(v[kk]&&typeof v[kk]==="object")stack.push(v[kk]); // 判定78 {image_url:{url}} も辿る
          const nestedUrl=[v.image,v.img,v.image_url,v.img_url].map((x:any)=>typeof x==="string"?x:(x&&typeof x==="object"?[x.url,x.src,x.href,x.image_url,x.img_url].find((y:any)=>hasVisibleText(y)):undefined)); // 判定78
          const url=[v.url,v.src,v.href,v.image_url,v.img_url,...nestedUrl].find((x:any)=>hasVisibleText(x)); // 判定74
          // 判定66 同一画像IDでもURL差し替えを検出する（IDだけ・URLだけの形状は従来どおり）
          if(id!==null&&url)out.add(`id:${id}|url:${normalizeImageUrl(String(url))}`);
          else if(id!==null)out.add("id:"+id);
          else if(url)out.add("url:"+normalizeImageUrl(String(url)));}}
      // 判定67 ID付き要素と同一URLの裸URLは同じ画像として署名から除く（追加でない差分にしない）
      const idUrls=new Set([...out].filter(x=>x.includes("|url:")).map(x=>x.slice(x.indexOf("|url:")+5)));
      return [...out].filter(x=>!(x.startsWith("url:")&&idUrls.has(x.slice(4)))).sort();};
    const cImgs=imgSig(c),oImgs=imgSig(o);
    if(JSON.stringify(cImgs)!==JSON.stringify(oImgs))fields.push({field:"images",before:oImgs,after:cImgs});
    if(fields.length) changed.push({key:k,name:displayName(c),fields});
  }
  return {added,removed,changed,duplicate_keys,missing_keys,counts:{current:current.length,previous:previous.length,added:added.length,removed:removed.length,changed:changed.length},
    note:"差分プレビューのみで、復元・削除・更新はしません。identifier一致を優先し、同一IDでidentifierが変わった商品はchangedとして対応付けます（数値IDの先行ゼロ・型違いは同一視、name/title入替は変更に数えません）。"};
}
export function pickingList(orders:any[], details:Record<string,any>={}) {
  let quantityUnknownLines=0; let negativeQuantityLines=0,negativeQuantityUnits=0; // #849
  const unknownStatusOrders=orders.filter(o=>undispatchedOrderState(o)==="unknown").length; // #965 未知ステータスを黙って落とさない
  const rows=orders.filter(o=>undispatchedOrderState(o)==="pending") // #963 detail.status/shipped_at含む統一判定
    .sort((a,b)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)) // #726 実時刻順
    .map(o=>{ const d=lookupOrderDetail(details,o.unique_key)??{}; // 判定66/68 前後空白付きキーでも詳細を引く（両方向）
      // #602 詳細明細が空なら一覧側明細を残す。lines 形状も明細として読む（判定58 整合）
      // 判定65 無効要素だけの詳細明細で一覧明細を隠さない（packing/allocationと統一）
      const lines=orderHasLines(d)?pickOrderLines(d):pickOrderLines(o);
      let orderNegativeLines=0,orderNegativeUnits=0; // #849
      const mappedItems=lines.filter((x:any)=>!isCancelled(x)).map((raw:any)=>{
        const x=raw&&typeof raw==="object"?raw:{}; // 判定65 null明細で例外にせず数量不明として開示する
        const q=quantityOf(x); // #601 数量不明を1に捏造しない
        if(q===null)quantityUnknownLines++;
        if(q!==null&&q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);orderNegativeLines++;orderNegativeUnits=satAdd(orderNegativeUnits,q);}
        const variationId=firstIdValue(x.variation_id,(x.variation&&typeof x.variation==="object"?x.variation.id:undefined),(x.variation&&typeof x.variation==="object"?x.variation.variation_id:undefined)); // 判定58 判定67 空白・無効な variation_id で種類オブジェクトIDを隠さない
        return {item_id:firstIdValue(x.item_id,x.id), // 判定67
          name:(hasVisibleText(x.name)?x.name.trim():(hasVisibleText(x.title)?x.title.trim():(hasVisibleText(x.item_name)?x.item_name.trim():null))), // 判定66/73
          quantity:q,
          variation:(hasVisibleText(x.variation_name)?x.variation_name.trim():(hasVisibleText(x.variation)?x.variation.trim():(x.variation&&typeof x.variation==="object"&&hasVisibleText(x.variation.name)?x.variation.name.trim():null))), // 判定61 判定66/73 種類オブジェクト名も読む（同名商品の別種類を合算しない）
          ...(idKeyOf(variationId)!==null?{variation_id:variationId}:{})};});
      const items=mappedItems.filter((x:any)=>x.quantity===null||x.quantity>0);
      const negativeItems=mappedItems.filter((x:any)=>x.quantity!==null&&x.quantity<0); // 判定155 負数量明細の特定情報を残す（対象・集計からは分離）
      // 判定66 表示も dispatch/export と統一する（空白キー・不正日時・detail.status）
      return {unique_key:uniqueKeyOf(o.unique_key), // 判定73
        status:orderStatusKey(o),
        ordered_at:hasTimestamp(o.ordered_at)?o.ordered_at:(hasTimestamp(o.created_at)?o.created_at:(o.ordered_at??o.created_at??null)),
        item_count:items.reduce((sum,x)=>satAdd(sum,(x.quantity??0)),0),
        quantity_unknown_lines:items.filter((x:any)=>x.quantity===null).length,
        negative_quantity_lines:orderNegativeLines,negative_quantity_units:orderNegativeUnits,items,
        ...(negativeItems.length?{negative_items:negativeItems}:{})};}); // 判定155 ある場合のみ開示（既存形状互換）
  const totals=new Map<string,any>();
  // 判定58: variation_id が違えば同名でも別行にする。名前だけの明細は、
  // 同一商品・同名で variation_id が一意に定まる場合のみその行へ寄せる。
  const varIdByName=new Map<string,Set<string>>();
  rows.forEach(r=>r.items.forEach((i:any)=>{
    const idk=idKeyOf(i.item_id); const vidk=idKeyOf(i.variation_id);
    if(idk!==null&&vidk!==null&&i.variation){
      const nk=`${idk}|${nameKeyOf(i.variation)}`; // 判定67
      if(!varIdByName.has(nk))varIdByName.set(nk,new Set());
      varIdByName.get(nk)!.add(vidk);
    }}));
  // #615 名前なし明細も item_totals から消さない（ID・種類で分ける。IDも無い明細は個別）
  rows.forEach((r,ri)=>r.items.forEach((i:any,ii:number)=>{
    const idk=idKeyOf(i.item_id);
    let vidk=idKeyOf(i.variation_id);
    if(vidk===null&&idk!==null&&i.variation){
      const cands=varIdByName.get(`${idk}|${nameKeyOf(i.variation)}`); // 判定67
      if(cands&&cands.size===1)vidk=[...cands][0];
    }
    const varKey=vidk!==null?`vid:${vidk}`:`vname:${nameKeyOf(i.variation??"")}`; // 判定67
    const k=idk!==null?`id:${idk}|${varKey}`:(i.name?`name:${nameKeyOf(i.name)}|${varKey}`:`missing:${ri}:${ii}`); // 判定67
    const cur=totals.get(k)??{item_id:i.item_id,name:i.name,name_missing:!i.name,variation:i.variation,
      variation_id:vidk!==null?idValue(vidk):null,quantity:0,quantity_unknown_lines:0};
    if(i.quantity===null)cur.quantity_unknown_lines++; else cur.quantity=satAdd(cur.quantity,i.quantity);
    if(!cur.name&&i.name){cur.name=i.name;cur.name_missing=false;}
    if(!cur.variation&&i.variation)cur.variation=i.variation;
    totals.set(k,cur);}));
  const itemTotals=[...totals.values()].map((t:any)=>{const out:any={item_id:t.item_id,name:t.name,variation:t.variation,quantity:t.quantity};
    if(t.variation_id!==null&&t.variation_id!==undefined)out.variation_id=t.variation_id; // 判定58 ある場合のみ（既存形状互換）
    if(t.name_missing)out.name_missing=true; // #615 名前なしのときだけ開示（既存形状互換）
    if(t.quantity_unknown_lines)out.quantity_unknown_lines=t.quantity_unknown_lines; return out;});
  return {order_count:rows.length,unknown_status_orders:unknownStatusOrders,orders:rows,item_totals:itemTotals.sort((a,b)=>b.quantity-a.quantity||tieCmp(a,b)), // 判定73
    quantity_unknown_lines:quantityUnknownLines,
    negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits, // #849
    note:"個人情報（氏名・住所・メール）は含みません。明細が取れない注文はitemsが空です。名前なし明細もitem_totalsに含みます（name_missing）。"
      +(negativeQuantityLines?`数量が負数の明細${negativeQuantityLines}件はピッキング対象・item_totalsから分離し negative_quantity_* と注文ごとの negative_items に開示しています。`:"")
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")};
}
export function parseMaxResultChars(v:string|undefined):number|null{
  if(v===undefined||v.trim()==="")return null;
  if(!/^\d+$/.test(v.trim())) throw new Error("BASE_MCP_MAX_RESULT_CHARS は1000〜1000000の整数で指定してください（不正値を無制限に倒しません）。"); // #271
  const n=Number(v.trim());
  if(!(n>=1000&&n<=1000000)) throw new Error("BASE_MCP_MAX_RESULT_CHARS は1000〜1000000の整数で指定してください。");
  return n;
}
export function capResultText(text:string,max:number|null):string{ // #377 エスケープ膨張込みで上限内
  if(max===null||text.length<=max)return text;
  let n=Math.max(0,max-300);
  for(let i=0;i<40;i++){ const out=JSON.stringify({truncated:true,original_chars:text.length,max_chars:max,
    note:"結果が上限を超えたため切り詰めました。limit/compact/fieldsで絞って再取得してください。",preview:text.slice(0,n)});
    if(out.length<=max)return out; n=Math.max(0,n-(out.length-max)-1); if(n===0)return out.slice(0,max); }
  return JSON.stringify({truncated:true,original_chars:text.length,max_chars:max});
}
export function selfTestReport(version:string){
  const run=(name:string,fn:()=>boolean)=>{try{return{name,ok:!!fn()};}catch{return{name,ok:false};}};
  const checks=[run("config_generation",()=>JSON.stringify(buildClientConfig("cursor")).includes("base-mcp-jp")),
    run("csv_cell",()=>csvCell("=1+1").includes("'=")&&csvCell(-5)==='"-5"'),
    run("result_cap",()=>capResultText("x".repeat(5000),1000).length<=1100),
    run("doctor",()=>buildDoctor({BASE_MCP_MOCK:"1"}).ok===true),
    run("protected_ids",()=>parseProtectedItemIds("1,2").size===2)];
  return {ok:checks.every(c=>c.ok),version,network_checked:false,token_required:false,checks,
    note:"実API・トークンには触れていません。設定確認は --doctor（ネットワーク接続なし）、実API接続確認は setup_diagnosis を使ってください。"};
}
