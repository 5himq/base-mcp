/** v0.0.17 候補141〜148: 実用性・安全性・導入容易性（分析の水増しではない）。 */
import { envFlag, invalidBooleanEnv } from "./env.js";
import { existsSync, accessSync, constants, readFileSync } from "node:fs";

export const KNOWN_ENV = [
  "BASE_ACCESS_TOKEN","BASE_API_BASE_URL","BASE_MCP_AUDIT_LOG","BASE_MCP_CACHE",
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
  const token = env.BASE_ACCESS_TOKEN ?? (env.BASE_ACCESS_TOKEN_FILE ? "file-configured-placeholder" : undefined);
  if (!token && !argv.includes("--mock") && !envFlag(env.BASE_MCP_MOCK)) findings.push({level:"error",code:"token_missing",message:"BASE_ACCESS_TOKEN が未設定です（--mock なら不要）。",next_action:"BASE Developersで最小権限トークンを発行し、MCPクライアント設定のenvへ入れてください。値は共有しないでください。"});
  else if (token) {
    if (token !== token.trim() || /^["'].*["']$/.test(token.trim()))
      findings.push({level:"error",code:"token_format",message:"トークンに前後空白または引用符が混入している可能性があります（値は表示しません）。",next_action:"空白・引用符を除いて設定し直してください。"});
    else if (token.trim().length < 10)
      findings.push({level:"warn",code:"token_short",message:"トークンが短く、貼り付け不足の可能性があります（値は表示しません）。",next_action:"発行画面の値を欠けなく貼り直してください。"});
    else findings.push({level:"ok",code:"token_present",message:"トークンは設定されています（値は表示しません）。",next_action:null});
  }
  const unknown = Object.keys(env).filter(k => k.startsWith("BASE_MCP_") && !(KNOWN_ENV as readonly string[]).includes(k) && !k.startsWith("BASE_MCP_TOKEN_"));
  if (unknown.length) findings.push({level:"warn",code:"unknown_env",message:`未知の環境変数があります（タイプミスの可能性）: ${unknown.sort().join(", ")}`,next_action:"変数名を確認してください。未知の変数は安全機能を有効化しません。"});
  const danger = ["BASE_MCP_ENABLE_DELETE","BASE_MCP_ENABLE_PUBLISH","BASE_MCP_ENABLE_DISPATCH_CANCEL","BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"].filter(k=>envFlag(env[k]));
  if (envFlag(env.BASE_MCP_ENABLE_WRITE)) findings.push({level:"warn",code:"write_enabled",message:"書き込みが有効です。",next_action:"不要なときは BASE_MCP_ENABLE_WRITE を外してください。"});
  if (danger.length) findings.push({level:"warn",code:"danger_enabled",message:`危険操作フラグが有効です: ${danger.join(", ")}`,next_action:"使うときだけ有効化してください。"});
  if (envFlag(env.BASE_MCP_UNMASK)) findings.push({level:"warn",code:"unmask_enabled",message:"個人情報マスキング解除が許可されています。",next_action:"必要な作業時だけ有効化してください。"});
  for (const k of invalidBooleanEnv(env)) findings.push({level:"error",code:"boolean_env_invalid",message:`${k} の値が不正です（安全モードが無効になっています）。`,next_action:"1/true（有効）か 0/false（無効）で指定してください。"});
  if (env.BASE_ACCESS_TOKEN_FILE) {
    try { if (!existsSync(env.BASE_ACCESS_TOKEN_FILE)) throw new Error("missing"); accessSync(env.BASE_ACCESS_TOKEN_FILE, constants.R_OK); if(!readFileSync(env.BASE_ACCESS_TOKEN_FILE,"utf8").trim()) throw new Error("empty"); }
    catch { findings.push({level:"error",code:"token_file_unreadable",message:"BASE_ACCESS_TOKEN_FILE のファイルが存在しないか読めません。",next_action:"パスと読み取り権限を確認してください。"}); }
  }
  if (env.BASE_API_BASE_URL) {
    let okUrl=false; try { const u=new URL(env.BASE_API_BASE_URL); okUrl=(u.protocol==="https:"&&u.hostname==="apiv2.thebase.com")||u.hostname==="localhost"||u.hostname==="127.0.0.1"; } catch {}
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
  const profIdx=argv.indexOf("--profile"); const toolProfile = (argv.find(a=>a.startsWith("--profile="))?.slice(10)) || (profIdx>=0?argv[profIdx+1]:undefined) || env.BASE_MCP_TOOL_PROFILE?.trim(); // #332 CLI優先・空白形式
  if (toolProfile && !["all","readonly","catalog","orders","analytics","marketing"].includes(toolProfile)) findings.push({level:"error",code:"tool_profile_invalid",message:"ツールプロファイル名が不正です。",next_action:"all/readonly/catalog/orders/analytics/marketing のいずれかで指定してください。"});
  if (env.BASE_MCP_SCHEDULE_FILE && existsSync(env.BASE_MCP_SCHEDULE_FILE)) { try{JSON.parse(readFileSync(env.BASE_MCP_SCHEDULE_FILE,"utf8"));}catch{findings.push({level:"error",code:"schedule_file_invalid",message:"BASE_MCP_SCHEDULE_FILE が不正なJSONです。",next_action:"JSON形式を確認してください。"});} }
  if (env.BASE_MCP_SCHEDULE_FILE && !existsSync(env.BASE_MCP_SCHEDULE_FILE)) findings.push({level:"error",code:"schedule_file_missing",message:"BASE_MCP_SCHEDULE_FILE のファイルが存在しません。",next_action:"パスを確認してください。"});
  for (const alias of (env.BASE_MCP_SHOPS??"").split(",").map(s=>s.trim()).filter(Boolean)) { const k=`BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g,"_")}`; if(!env[k]) findings.push({level:"error",code:"shop_token_missing",message:`店舗 ${alias} のトークン環境変数 ${k} が未設定です。`,next_action:"店舗ごとにトークンを設定してください。"}); }
  if (env.BASE_MCP_WEBHOOK_URL) { let okHook=false; try{const u=new URL(env.BASE_MCP_WEBHOOK_URL); okHook=u.protocol==="https:"&&["hooks.slack.com","discord.com","discordapp.com"].includes(u.hostname);}catch{} if(!okHook) findings.push({level:"error",code:"webhook_url_invalid",message:"BASE_MCP_WEBHOOK_URL が不正です（https URLのみ）。",next_action:"Slack/DiscordのIncoming Webhook URLを確認してください。"}); }
  return {
    ok: !findings.some(f=>f.level==="error"),
    network_checked: false,
    token_value_disclosed: false,
    configuration: {
      write_enabled: envFlag(env.BASE_MCP_ENABLE_WRITE),
      readonly: argv.includes("--readonly") || envFlag(env.BASE_MCP_READONLY),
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
  const baseArgs = ["-y","base-mcp-jp",...(readonly?["--readonly"]:[])];
  const server = platform==="win32" ? { command:"cmd", args:["/c","npx",...baseArgs], env:{ BASE_ACCESS_TOKEN:"ここに発行したトークン" } }
    : { command:"npx", args:baseArgs, env:{ BASE_ACCESS_TOKEN:"ここに発行したトークン" } };
  const dest:Record<string,string>={"claude-desktop":"claude_desktop_config.json の mcpServers へ貼ってください。",cursor:".cursor/mcp.json へ貼ってください。",vscode:".vscode/mcp.json へ貼ってください（settings.jsonではありません）。","gemini-cli":"~/.gemini/settings.json の mcpServers へ貼ってください。",cline:"ClineのMCP設定（cline_mcp_settings.json）の mcpServers へ貼ってください。",windsurf:"~/.codeium/windsurf/mcp_config.json の mcpServers へ貼ってください。",generic:"MCPクライアント設定の mcpServers へ貼ってください。"}; // #399
  if (client === "vscode") return { _note:dest.vscode, servers:{ base:{ type:"stdio", ...server } } };
  if (client === "codex") return { _note:"config_toml の内容を ~/.codex/config.toml へ貼ってください。", config_toml:`[mcp_servers.base]\ncommand = "${server.command}"\nargs = ${JSON.stringify(server.args)}\n\n[mcp_servers.base.env]\nBASE_ACCESS_TOKEN = "ここに発行したトークン"\n`, mcpServers:{ base:server } };
  return { _note:dest[client]??dest.generic, mcpServers:{ base:server } };
}

export const csvCell = (v: unknown) => { // #293 全CSV共通
  let s = v === null || v === undefined ? "" : String(v);
  const numeric = typeof v === "number" || /^-?\d+(\.\d+)?$/.test(s);
  if (!numeric && (/^\s*[=+\-@]/.test(s)||/^[\t\r]/.test(s))) s = `'${s}`; // #268/#293 数式化防止、負数は数値のまま
  return `"${s.replace(/"/g,'""')}"`;
};
export function catalogToCsv(items: any[]): string {
  const head = ["id","name","price","stock","visible","identifier","categories"];
  const rows = items.map(i=>[i.id,i.name??i.title??"",i.price,i.stock,i.visible,i.identifier??"",
    Array.isArray(i.categories)?i.categories.map((c:any)=>c.name??c.id).join(" / "):""]);
  return [head,...rows].map(r=>r.map(csvCell).join(",")).join("\n");
}

export function cloneDraftPayload(item: any, opts:{new_name?:string;copy_stock?:boolean;new_identifier?:string}={}) {
  const name = (opts.new_name ?? `${item.name ?? item.title ?? "商品"}（コピー）`).slice(0,255);
  return {
    name,
    price: Number(item.price ?? 0),
    stock: opts.copy_stock ? Number(item.stock ?? 0) : 0,
    ...(typeof item.detail === "string" && item.detail ? {detail:item.detail} : {}),
    ...(opts.new_identifier ? {identifier:opts.new_identifier} : {}),
    visible:false,
  };
}

export function currentStock(item:any, variationId?:number): number|null {
  if (variationId !== undefined) {
    const v = Array.isArray(item.variations) ? item.variations.find((x:any)=>Number(x.id)===variationId) : undefined;
    return typeof v?.stock === "number" ? v.stock : null;
  }
  return typeof item.stock === "number" ? item.stock : null;
}
export function adjustedStock(current:number, expected:number, delta:number): number {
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
      throw new Error(`保護ID設定に不正な値があります: "${s}"。正の整数をカンマ区切りで指定してください（保護漏れ防止のため実行しません）。`); // #271 fail-closed
    out.add(Number(s));
  }
  return out;
}
export function parseWriteBudget(value:string|undefined): number|null {
  if (value === undefined || value.trim()==="") return null;
  const n = Number(value);
  return Number.isInteger(n) && n>=1 && n<=100000 ? n : null;
}

/** 引用符・改行入りセルに対応する最小CSVパーサ。#294 物理行番号つき版が正。 */
export function parseCsvWithLines(text:string): Array<{row:string[];line:number}> {
  const rows:Array<{row:string[];line:number}>=[]; let row:string[]=[], cell="", quoted=false, cellStarted=false, afterQuote=false;
  let line=1, recordLine=1;
  const pushRow=()=>{ row.push(cell); cell=""; cellStarted=false; afterQuote=false;
    if (row.some(x=>x.trim()!=="")) rows.push({row,line:recordLine}); row=[]; };
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (quoted) {
      if (c==='"' && text[i+1]==='"') { cell+='"'; i++; }
      else if (c==='"') { quoted=false; afterQuote=true; }
      else { if (c==="\n") line++; cell+=c; }
    } else if (afterQuote) {
      if (c===",") { row.push(cell); cell=""; cellStarted=false; afterQuote=false; }
      else if (c==="\n" || c==="\r") { if (c==="\r" && text[i+1]==="\n") i++; line++; pushRow(); recordLine=line; }
      else throw new Error(`CSVの閉じ引用符の直後に不正な文字があります（${line}行目）。`);
    }
    else if (c==='"' && !cellStarted) { quoted=true; cellStarted=true; }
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
  catch(e){ return {ok:false,total_rows:0,valid_rows:0,errors:[{row:1,message:(e as Error).message}],drafts:[]}; }
  const rows = parsed.map(x=>x.row); const lineOf = (r:number)=>parsed[r]?.line ?? r+1;
  try { /* legacy catch互換 */ }
  catch(e){ return {ok:false,total_rows:0,valid_rows:0,errors:[{row:1,message:(e as Error).message}],drafts:[]}; }
  if (!rows.length) return {ok:false,total_rows:0,valid_rows:0,errors:[{row:1,message:"CSVが空です"}],drafts:[]};
  const alias:Record<string,string>={name:"name","商品名":"name",price:"price","価格":"price",stock:"stock","在庫":"stock","在庫数":"stock",detail:"detail","説明":"detail","商品説明":"detail",identifier:"identifier","商品コード":"identifier"};
  const headers = rows[0].map(h=>alias[h.trim().toLowerCase()] ?? alias[h.trim()] ?? "");
  const errors:Array<{row:number;message:string}>=[];
  if (!headers.includes("name") || !headers.includes("price")) errors.push({row:1,message:"ヘッダーに name（商品名）と price（価格）が必要です"});
  const dupHeader=headers.filter((h,i)=>h&&headers.indexOf(h)!==i);
  if (dupHeader.length) errors.push({row:1,message:`ヘッダーが重複しています: ${[...new Set(dupHeader)].join(",")}`}); // #268
  const drafts:any[]=[]; const seenId=new Map<string,number>();
  for (let r=1;r<rows.length && r<=100;r++) {
    const o:any={}; headers.forEach((h,i)=>{ if(h) o[h]=(rows[r][i]??"").trim(); });
    const rowNo=lineOf(r); let valid=true; // #294
    if (!o.name) { errors.push({row:rowNo,message:"商品名が空です"}); valid=false; }
    const priceRaw=String(o.price??"").replace(/[,¥円\s]/g,"");
    const price=/^\d+$/.test(priceRaw)?Number(priceRaw):NaN; // #268 空欄/16進/指数を0円等に化けさせない
    if (!Number.isInteger(price)||price<0||price>100_000_000) { errors.push({row:rowNo,message:"価格は0以上の整数（円）で指定してください（空欄不可）"}); valid=false; }
    const stock=o.stock===undefined||o.stock===""?0:(/^\d+$/.test(String(o.stock))?Number(o.stock):NaN);
    if (!Number.isInteger(stock)||stock<0||stock>1_000_000) { errors.push({row:rowNo,message:"在庫は0以上の整数で指定してください"}); valid=false; }
    if (o.name && o.name.length>255) { errors.push({row:rowNo,message:"商品名は255文字以内です"}); valid=false; }
    if (o.identifier && o.identifier.length>255) { errors.push({row:rowNo,message:"商品コードは255文字以内です"}); valid=false; }
    if (o.identifier) {
      if (seenId.has(o.identifier)) { errors.push({row:rowNo,message:`商品コードが${seenId.get(o.identifier)}行目と重複しています`}); valid=false; }
      else seenId.set(o.identifier,rowNo);
    }
    if (valid) drafts.push({name:o.name,price,stock,...(o.detail?{detail:o.detail}:{}),...(o.identifier?{identifier:o.identifier}:{})});
  }
  if (rows.length-1>100) errors.push({row:lineOf(101),message:"一度に検証できるのは100行までです。分割してください"});
  return {ok:errors.length===0,total_rows:Math.min(rows.length-1,100),valid_rows:drafts.length,errors,drafts,
    note:"検証のみで作成はしません。問題なければ bulk_create_item_drafts（最大20件・非公開固定）へ渡してください。"};
}

/** v0.0.18 候補153〜160 */
export function diffCatalog(current:any[], previous:any[]) {
  const key=(i:any)=> i.identifier ? `code:${i.identifier}` : `id:${i.id}`;
  const cur=new Map(current.map(i=>[key(i),i])), prev=new Map(previous.map(i=>[key(i),i]));
  const added=[...cur.keys()].filter(k=>!prev.has(k)).map(k=>({key:k,name:cur.get(k).name??cur.get(k).title??null}));
  const removed=[...prev.keys()].filter(k=>!cur.has(k)).map(k=>({key:k,name:prev.get(k).name??prev.get(k).title??null}));
  const changed:any[]=[];
  for(const [k,c] of cur){ const o=prev.get(k); if(!o) continue;
    const fields=["name","title","price","stock","visible"].filter(f=>String(c[f]??"")!==String(o[f]??""));
    if(fields.length) changed.push({key:k,name:c.name??c.title??null,fields:fields.map(f=>({field:f,before:o[f]??null,after:c[f]??null}))});
  }
  return {added,removed,changed,counts:{current:current.length,previous:previous.length,added:added.length,removed:removed.length,changed:changed.length},
    note:"差分プレビューのみで、復元・削除・更新はしません。identifierがあればそれを、なければidをキーにします。"};
}
export function pickingList(orders:any[], details:Record<string,any>={}) {
  const undispatched=new Set(["ordered","unpaid","unshippable","shipping"]);
  const rows=orders.filter(o=>undispatched.has(o.status)&&!o.dispatched&&!o.dispatched_at&&!o.delivery?.dispatched_at) // #327 未発送定義統一
    .sort((a,b)=>String(a.ordered_at).localeCompare(String(b.ordered_at)))
    .map(o=>{ const d=details[o.unique_key]??{}; const lines=Array.isArray(d.items)?d.items:Array.isArray(d.order_items)?d.order_items:[];
      return {unique_key:o.unique_key,status:o.status,ordered_at:o.ordered_at,item_count:lines.filter((x:any)=>x.status!=="cancelled"&&Number(x.quantity??x.count??1)>0).reduce((s:number,x:any)=>s+Number(x.quantity??x.count??1),0), // #301
        items:lines.filter((x:any)=>x.status!=="cancelled"&&Number(x.quantity??x.count??1)>0).map((x:any)=>({item_id:x.item_id??x.id??null,name:x.name??x.title??x.item_name??null,quantity:x.quantity??x.count??1,variation:x.variation_name??x.variation??null}))};}); // #301/#328
  const totals=new Map<string,any>(); // #328 種類・商品IDで分ける
  for(const r of rows) for(const i of r.items) if(i.name){const k=`${i.item_id??""}|${i.name}|${i.variation??""}`; const cur=totals.get(k)??{item_id:i.item_id,name:i.name,variation:i.variation,quantity:0}; cur.quantity+=Number(i.quantity||0); totals.set(k,cur);}
  return {order_count:rows.length,orders:rows,item_totals:[...totals.values()].sort((a,b)=>b.quantity-a.quantity),
    note:"個人情報（氏名・住所・メール）は含みません。明細が取れない注文はitemsが空です。"};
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
    note:"実API・トークンには触れていません。接続確認は --doctor と setup_diagnosis を使ってください。"};
}
