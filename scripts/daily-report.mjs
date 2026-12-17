#!/usr/bin/env node
/**
 * 定期レポート（cron / タスクスケジューラ / GitHub Actions 用）。
 * 環境変数: BASE_ACCESS_TOKEN（必須。無い場合は BASE_ACCESS_TOKEN_FILE のトークンファイルを読む。defaultプロファイルが別envの場合はそのenvで、トークンファイルは使えない。default解決のためだけに BASE_MCP_PROFILES / BASE_MCP_SHOPS も読む）、BASE_MCP_WEBHOOK_URL（通知先、任意）、BASE_API_BASE_URL（送信先上書き、公式ホストとlocalhostのみ許可）
 * 使い方: node scripts/daily-report.mjs [--dry-run] [--days 7|--days=7] [--help] [--version]（-h / -v も可。--help / --version は単独指定）
 * 個人情報は出力・通知しません。トークンの値は表示しません。
 */
import { readFileSync, statSync } from "node:fs";
// 判定69: 利用者向けbinの失敗はスタックトレース（ソース行・内部パス）を
// 出さず、理由1行で終了する。応答本文の断片を含み得るJSON解析エラーは
// 一般化し、本文をログへ漏らさない。
const failOneLine=(e)=>{
  const causeCode=e instanceof Error&&e.cause&&typeof e.cause==="object"&&"code" in e.cause?e.cause.code:null;
  const cause=causeCode?`（${causeCode}）`:"";
  const msg=e instanceof SyntaxError?"応答の解析に失敗しました。"
    :e instanceof Error?`${e.message}${cause}`:String(e);
  console.error(`エラー: ${msg}`); process.exit(1);
};
// トップレベルawaitの拒否は uncaughtException として届くため両方に付ける。
process.on("unhandledRejection",failOneLine);
process.on("uncaughtException",failOneLine);
const args=process.argv.slice(2);
let days=7,dryRun=false; const seen=new Set();
for(let i=0;i<args.length;i++){const a=args[i];
 const key=a.startsWith("--days")?"--days":a; if(seen.has(key)){console.error(`引数が重複しています: ${key}`);process.exit(1);} seen.add(key);
 if(a==="--help"||a==="-h"){ if(args.length>1){console.error("--help は単独で指定してください。");process.exit(1);} console.log("使い方: base-mcp-jp-daily-report [--dry-run] [--days 7|--days=7] [--help] [--version]（-h / -v も可。リポジトリ内では node scripts/daily-report.mjs。--help / --version は単独指定）\nトークンは環境変数 BASE_ACCESS_TOKEN、または BASE_ACCESS_TOKEN_FILE で指定したトークンファイルのパスから読みます（defaultプロファイルが別envの場合はそのenv。default解決のためだけに BASE_MCP_PROFILES / BASE_MCP_SHOPS も読みます）。通知先は BASE_MCP_WEBHOOK_URL（任意、秘密情報）。--dry-run はトークン不要です。");process.exit(0);}
 else if(a==="--version"||a==="-v"){ if(args.length>1){console.error("--version は単独で指定してください。");process.exit(1);} let v="unknown"; try{v=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8")).version;}catch{} console.log(`base-mcp-jp-daily-report ${v}`);process.exit(0);} // #521 表記統一
 else if(a==="--dry-run")dryRun=true;
 else if(a==="--days"||a.startsWith("--days=")){const v=a==="--days"?args[++i]:a.slice(7); if(!/^\d+$/.test(v??"")||Number(v)<1||Number(v)>365){console.error("--days は1〜365の整数で指定してください。");process.exit(1);} days=Number(v);}
 else{console.error("未知の引数です（値は表示しません）。--help で使い方を確認してください。");process.exit(1);}} // 判定70 本体CLIと同方針。トークンを誤って引数に渡してもログへ出さない
let token;
// #586 defaultプロファイルが別env（BASE_MCP_PROFILES=default=BASE_MCP_TOKEN_SUB、
// BASE_MCP_SHOPS=default）の構成では、そのenvのトークンを使う。欠落時に
// BASE_ACCESS_TOKEN へ倒れない（別ショップの集計防止）。本体profiles.tsと同解決。
// #866 本体 profiles.ts parseShopProfiles と同判定で不正定義をエラー終了する
// （Default衝突・重複・空定義・不正な名前/環境変数名・トークンenv衝突）。
function profileError(msg){ console.error(msg); process.exit(1); }
function parseProfiles(){
  const profiles=[];
  const raw=process.env.BASE_MCP_PROFILES?.trim();
  if(raw){
    const entries=raw.split(",").map(x=>x.trim());
    if(entries.some(e=>!e)) profileError("BASE_MCP_PROFILES に空の定義があります（値は表示しません）。空要素・末尾カンマを取り除いてください。");
    for(const entry of entries){
      const eq=entry.indexOf("=");
      if(eq<=0) profileError("BASE_MCP_PROFILES の形式が正しくありません（値は表示しません）。「名前=トークンの環境変数名」をカンマ区切りで指定してください（例: main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB）。");
      const name=entry.slice(0,eq).trim(), tokenEnv=entry.slice(eq+1).trim();
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) profileError("プロファイル名が不正です（値は表示しません）。英数字・ハイフン・アンダースコア（64文字以内）で指定してください。");
      if(!/^[A-Z][A-Z0-9_]*$/.test(tokenEnv)||!(tokenEnv==="BASE_ACCESS_TOKEN"||/^BASE_MCP_TOKEN_[A-Z0-9][A-Z0-9_]*$/.test(tokenEnv)))
        profileError(`プロファイル "${name}" のトークン環境変数名が不正です（値は表示しません）。大文字英数字・アンダースコアの環境変数名を指定してください（トークンの値そのものは書かないでください）。`);
      profiles.push({name,tokenEnv});
    }
  }else{
    const shopsRaw=process.env.BASE_MCP_SHOPS?.trim();
    const aliases=shopsRaw?shopsRaw.split(",").map(x=>x.trim()):[];
    if(aliases.some(a=>!a)) profileError("BASE_MCP_SHOPS に空の定義があります（値は表示しません）。空要素・末尾カンマを取り除いてください。");
    for(const alias of aliases){
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(alias)) profileError("BASE_MCP_SHOPS の店舗名が不正です（値は表示しません）。英数字・ハイフン・アンダースコア（64文字以内）で指定してください。");
      const suffix=alias.toUpperCase().replace(/[^A-Z0-9]/g,"_");
      if(!/[A-Z0-9]/.test(suffix)) profileError("店舗名からトークン環境変数名を作れません（英数字を含む名前を指定してください）。");
      profiles.push({name:alias,tokenEnv:`BASE_MCP_TOKEN_${suffix}`});
    }
  }
  const seen=new Set(), seenEnv=new Set();
  for(const p of profiles){
    const folded=p.name.toLowerCase();
    if(folded==="default"&&p.name!=="default")
      profileError(`プロファイル名 "${p.name}" は暗黙の "default" と重複して衝突します。既定プロファイルとして定義する場合は小文字の "default" で指定してください。`);
    if(seen.has(folded)) profileError(`プロファイル名が重複しています: "${p.name}"（大文字小文字違いも重複として扱います）。`);
    seen.add(folded);
    if(seenEnv.has(p.tokenEnv)) profileError(`トークン環境変数名が衝突しています: "${p.tokenEnv}"。別店舗が同じトークンになるため定義を見直してください。`);
    seenEnv.add(p.tokenEnv);
  }
  return profiles;
}
const definedProfiles=parseProfiles(); // #866 dry-runでも不正定義はエラー終了
function defaultTokenEnv(){
  const def=definedProfiles.find(p=>p.name==="default");
  if(def) return def.tokenEnv;
  // 明示プロファイルが BASE_ACCESS_TOKEN を使う場合はそれがdefault実体（本体同判定）
  return "BASE_ACCESS_TOKEN";
}
const tokenEnvName = dryRun ? "BASE_ACCESS_TOKEN" : defaultTokenEnv(); // #866 定義検証はdry-runでも実施済み
if (!dryRun) { // #426 dry-runはトークン有無によらず実APIを呼ばない（トークンファイルも読まない）
  token = process.env[tokenEnvName]?.trim();
  if(!token && tokenEnvName==="BASE_ACCESS_TOKEN" && process.env.BASE_ACCESS_TOKEN_FILE){ try{ const st=statSync(process.env.BASE_ACCESS_TOKEN_FILE); if(!st.isFile()||st.size>65536) throw new Error("not a regular file or too large"); /* 判定71 FIFO等の特殊ファイルで読み取りが止まらないよう通常ファイルだけ読む */ token=readFileSync(process.env.BASE_ACCESS_TOKEN_FILE,"utf8").trim();}catch{console.error("BASE_ACCESS_TOKEN_FILE を読めませんでした。");process.exit(1);} } // #409 本体と同解決／判定60 64KB上限
}
if (!token && !dryRun) {
  console.error(tokenEnvName==="BASE_ACCESS_TOKEN" ? "BASE_ACCESS_TOKEN が未設定です（トークンファイルを使う場合は BASE_ACCESS_TOKEN_FILE にそのパスを指定してください）。" : `${tokenEnvName} が未設定です（トークンファイルは既定トークン専用のため、この構成では使えません）。`);
  process.exit(1);
}
// 判定78: 通知先（BASE_MCP_WEBHOOK_URL）はAPI取得前に検証する。
// 取得後に検証すると、通知先の設定ミスでもAPIを叩いてから失敗する。
// 空白のみは未設定扱いに統一する（空文字＝未登録Secretで無通知正常
// 終了、というGitHub Actions例の前提とそろえる）。
const webhookRaw = process.env.BASE_MCP_WEBHOOK_URL;
const webhook = webhookRaw?.trim() ? webhookRaw.trim() : undefined;
let webhookIsDiscord = false;
if (webhook && !dryRun) {
  let wu; try{wu=new URL(webhook);}catch{throw new Error("BASE_MCP_WEBHOOK_URL が不正です。");}
  // #785 本体webhook.ts classifyWebhookUrlと同判定（余分なパス・%2f等の符号化区切りを拒否）
  const isDiscord = (wu.hostname==="discord.com"||wu.hostname==="discordapp.com"||wu.hostname==="canary.discord.com"||wu.hostname==="ptb.discord.com") && /^\/api\/webhooks\/\d{1,32}\/[A-Za-z0-9_-]{1,256}\/?$/.test(wu.pathname); // 判定60 既知ホストのみ（本体と同判定）
  const isSlack = wu.hostname==="hooks.slack.com" && /^\/services\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/?$/.test(wu.pathname);
  if(wu.protocol!=="https:"||(!isDiscord&&!isSlack)||wu.username||wu.password||(wu.port&&wu.port!=="443")||wu.search||wu.hash) throw new Error("BASE_MCP_WEBHOOK_URL は Slack/Discord公式ホストのhttpsのみ許可します。"); // #409 点検B: 本体webhook.tsと同判定
  webhookIsDiscord = isDiscord;
}
const to = new Date();
const from = new Date(to.getTime() - (days - 1) * 86400000);
// 判定75 #1558: en-CA の日付書式（YYYY-MM-DD）に依存すると、small-icu
// ビルドやロケール書式変更で API へ渡す日付が崩れる。部品から組み立てる。
const fmt = (d) => { const p = Object.fromEntries(
  new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"})
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`; }; // JST

async function api(path, body) {
  const base=(process.env.BASE_API_BASE_URL??"https://apiv2.thebase.com").replace(/\/+$/,"");
  let bu; try{bu=new URL(base);}catch{throw new Error("BASE_API_BASE_URL が不正です。");}
  if(!((bu.protocol==="https:"&&bu.hostname==="apiv2.thebase.com"&&(!bu.port||bu.port==="443"))||((bu.protocol==="http:"||bu.protocol==="https:")&&(bu.hostname==="localhost"||bu.hostname==="127.0.0.1"))) /* 判定71 localhostでもhttp/https以外は許可しない（integration-testと同判定） */ ||bu.username||bu.password||bu.search||bu.hash||(bu.pathname!=="/"&&bu.pathname!=="")) throw new Error("BASE_API_BASE_URL は https://apiv2.thebase.com（ポートなし／443のみ）か localhost／127.0.0.1 のみ許可します。");
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(15000), redirect: "manual",
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`BASE API ${res.status}: ${path}`);
  // 応答サイズ上限は本文を全量読む前に効かせる（content-length無しの
  // chunked応答でも、上限を超えた時点で読み取りを打ち切る）。
  const declared=Number(res.headers.get("content-length")??0);
  if(declared>20_000_000) throw new Error("BASE API応答が大きすぎます。");
  const chunks=[]; let total=0;
  if(res.body){ const reader=res.body.getReader();
    for(;;){ const {done,value}=await reader.read(); if(done)break;
      total+=value.byteLength;
      if(total>20_000_000){ await reader.cancel().catch(()=>{}); throw new Error("BASE API応答が大きすぎます。"); }
      chunks.push(value); } }
  const merged=new Uint8Array(total); let off=0;
  for(const c of chunks){ merged.set(c,off); off+=c.byteLength; }
  // 判定99: 空・非JSON応答（res.body欠如含む）は生のSyntaxErrorでなく、
  // 本体client.tsと同文面の形式異常として止める（サイズ超過と区別する）。
  try{ return JSON.parse(new TextDecoder().decode(merged)); }
  catch{ throw new Error(`BASE API がJSONでない応答を返しました（HTTP ${res.status}）: ${path}`); }
}

let text;
if (dryRun) { // #426 トークンがあっても見本のみ・実API/通知なし
  text = `売上レポート（dry-run見本）: 直近${days}日 ${fmt(from)}〜${fmt(to)}\n見本表示のため実データは取得していません（トークン有無によらず実API・通知は行いません）。`;
} else {
  const data = await api("/api/orders/search", { ordered_from_date: fmt(from), ordered_to_date: fmt(to), limit: 200, page: 1, sort: "ordered_desc" });
  // #597-#601 本体（stock.ts/values.ts/normalize.ts）と同判定に統一
  // 判定76: 本体（values.ts/normalize.ts）の判定へ追随する。全角数字・
  // 不可視文字・末尾ドットの金額、detail配下のキャンセル証拠、
  // shipped系の発送証拠、状態の空白・大小・全角ゆれを本体と同判定にする
  // （定期レポートだけ売上・未発送件数が本体と食い違わないため）。
  const INVISIBLE_RE=/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u206a-\u206f\ufeff\ufe00-\ufe0f\ufff9-\ufffb\u115f\u1160\u3164\uffa0\u{E0000}-\u{E007F}]/gu; // 判定85 本体values.ts INVISIBLE_REと同集合（判定76拡張への追随漏れ是正。単体配布のため複製を維持し、乖離はtest/limit-loop-85.test.tsで検出）
  const validNum=(v)=>{ if(typeof v==="number")return Number.isFinite(v)?v:null;
    if(typeof v==="string"){const t=v.replace(INVISIBLE_RE,"").trim()
      .replace(/[０-９＋－．−]/g,(c)=>"0123456789+-.-"["０１２３４５６７８９＋－．−".indexOf(c)]);
      return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)&&Number.isFinite(Number(t))?Number(t):null;} return null; };
  const falseWord=(v)=>typeof v==="string"&&["","false","0","no","null","undefined","none"].includes(v.trim().toLowerCase());
  const hasTimestamp=(v)=>{ if(typeof v==="number")return Number.isFinite(v)&&v>0;
    if(typeof v!=="string"||falseWord(v))return false;
    return !isNaN(Date.parse(v.replace(INVISIBLE_RE,"").trim())); };
  const statusKey=(v)=>{ if(typeof v!=="string")return null;
    const s=v.normalize("NFKC").replace(INVISIBLE_RE,"").trim().toLowerCase();
    return s||null; };
  const isCancelled=(o)=>{const sts=[o?.status,o?.detail?.status].map(statusKey);
    return sts.some(st=>st==="cancelled"||st==="canceled")
      ||o?.cancelled===true||o?.canceled===true
      ||o?.detail?.cancelled===true||o?.detail?.canceled===true
      ||hasTimestamp(o?.cancelled_at)||hasTimestamp(o?.canceled_at)
      ||hasTimestamp(o?.detail?.cancelled_at)||hasTimestamp(o?.detail?.canceled_at);}; // #601 cancelled_at:"false"をキャンセル扱いしない
  const isDispatched=(o)=>{
    const dispatchStatuses=new Set(["dispatched","shipped","delivered","fulfilled"]);
    return o?.dispatched===true||o?.shipped===true||o?.fulfilled===true
      ||o?.detail?.dispatched===true||o?.detail?.shipped===true||o?.detail?.fulfilled===true
      ||o?.delivery?.dispatched===true||o?.delivery?.shipped===true
      ||[o?.status,o?.detail?.status,o?.dispatch_status,o?.fulfillment_status,o?.delivery_status,
          o?.detail?.dispatch_status,o?.detail?.fulfillment_status,o?.detail?.delivery_status]
          .some((v)=>dispatchStatuses.has(statusKey(v)??""))
      ||hasTimestamp(o?.dispatched_at)||hasTimestamp(o?.shipped_at)
      ||hasTimestamp(o?.delivery?.dispatched_at)||hasTimestamp(o?.delivery?.shipped_at)
      ||hasTimestamp(o?.detail?.dispatched_at)||hasTimestamp(o?.detail?.shipped_at); };
  const isUndispatched=(o)=>!isDispatched(o)
    &&["ordered","unpaid","unshippable","shipping"]
      .includes(statusKey(o?.status)??statusKey(o?.detail?.status)??"");
  // 判定70: 応答形状が想定と違う場合は、TypeErrorの生文や0件集計で
  // ごまかさず、形式異常として1行エラーで止める（件数の数え方は不変）。
  const isRow=(v)=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  if(!isRow(data)||!Array.isArray(data.orders)||!data.orders.every(isRow))
    throw new Error("BASE API応答の形式が想定と異なります（orders）。集計せず終了します。");
  const orders = data.orders.filter((o) => !isCancelled(o));
  const orderTotal=(o)=>{for(const v of [o.amounts?.total,o.total,o.total_price]){const n=validNum(v); if(n!==null)return n;} return null;}; // #600 小計代用なし
  const sales = orders.reduce((a, o) => a + (orderTotal(o) ?? 0), 0);
  const totalMissing = orders.filter((o) => orderTotal(o)===null).length; // #599 欠落を0円に混ぜず開示
  const undispatched = orders.filter(isUndispatched).length;
  const items = await api("/api/items?limit=100&offset=0");
  const hasStock=(v)=>validNum(v)!==null; // #598 空白/非数値/真偽値/配列在庫を既知扱いしない
  const eff=(i)=>{const vars=Array.isArray(i.variations)?i.variations:[];const known=vars.filter(v=>hasStock(v?.stock));
    if(known.length){ if(vars.every(v=>hasStock(v?.stock)))return known.reduce((s,v)=>s+validNum(v.stock),0);
      if(hasStock(i.stock))return validNum(i.stock); return known.reduce((s,v)=>s+validNum(v.stock),0); }
    return hasStock(i.stock)?validNum(i.stock):0;}; // 判定52 本体effectiveStockと同判定（一部欠落は親フォールバック）
  const stockUnknown=(i)=>{const vars=Array.isArray(i.variations)?i.variations:[];const known=vars.filter(v=>hasStock(v?.stock));
    if(known.length&&vars.length&&!vars.every(v=>hasStock(v?.stock)))return !hasStock(i.stock);
    return !known.length&&!hasStock(i.stock);}; // 判定52 在庫不明を僅少確定しない
  const itemRows=Array.isArray(items)?items:(isRow(items)&&Array.isArray(items.items)?items.items:null);
  if(itemRows===null||!itemRows.every(isRow))
    throw new Error("BASE API応答の形式が想定と異なります（items）。集計せず終了します。"); // 判定70 形状異常を在庫僅少0件に倒さない
  const low = itemRows.filter((i) => !stockUnknown(i) && eff(i) <= 5).length;
  const unknownStock = itemRows.filter((i) => stockUnknown(i)).length;
  const ordersTruncated=(data.pagination?.has_next===true||(data.pagination?.has_next===undefined&&(data.orders?.length??0)>=200));
  text = `売上レポート（直近${days}日）: ${sales.toLocaleString("ja-JP")}円 / ${orders.length}件${totalMissing?`（合計金額が欠落した注文${totalMissing}件は売上に含めていません）`:""}${ordersTruncated ? "（途中集計：200件上限）" : ""}\n未発送: ${undispatched}件（直近${days}日に注文分${ordersTruncated?"・200件上限のため途中集計":""}。期間より前の未発送は含みません） / 在庫僅少（先頭100商品）: ${low}件${unknownStock?`（在庫不明${unknownStock}件は僅少に数えていません）`:""}`;
}
console.log(text);
if (webhook && !dryRun) {
  const res = await fetch(webhook, { signal: AbortSignal.timeout(10000), redirect: "manual",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(webhookIsDiscord ? { content: text, allowed_mentions: { parse: [] } } : { text }), // 判定60 本体webhook.tsと同じくメンション無効化
  });
  if (!res.ok) throw new Error(`Webhook送信失敗: ${res.status}${res.status===429?"（レート制限のため打ち切りました。時間をおいて再送してください）":""}`); // #593
  console.log("Webhookへ通知しました。");
}
