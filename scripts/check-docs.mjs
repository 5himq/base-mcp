#!/usr/bin/env node
/**
 * docs整合性チェック（#98）。
 * package.json の版数を正とし、server.ts / manifest.json / server.json /
 * README.md / README.en.md / index.html / CHANGELOG.md の版数・ツール数・
 * ツール名の記載漏れを照合する。不整合があれば exit 1。
 * 使い方: node scripts/check-docs.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

// 引数は取らない。未知の引数を黙って無視して検証へ進まない（判定61）。
if (process.argv.length > 2) {
  console.error("使い方: node scripts/check-docs.mjs（引数はありません）");
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const errors = [];
const check = (cond, message) => { if (!cond) errors.push(message); };
// 判定77 #1637: 配布JSON（package/server/manifest/package-lock）の
// 重複キーは読み込み前に検出する（JSON.parse の後勝ちを許さない）。
const findDuplicateJsonKeys = (text) => {
  const dups = []; let i = 0;
  const skipWs = () => { while (i < text.length && " \t\r\n".includes(text[i])) i++; };
  const parseString = () => {
    let out = ""; i++;
    while (i < text.length) {
      const c = text[i++];
      if (c === "\\") {
        const e = text[i++];
        if (e === "u") { out += String.fromCharCode(parseInt(text.slice(i, i + 4), 16) || 0); i += 4; }
        else out += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" })[e] ?? e;
      } else if (c === '"') break;
      else out += c;
    }
    return out;
  };
  const parseValue = (path) => {
    skipWs(); const c = text[i];
    if (c === "{") {
      i++; const seen = new Set(); skipWs();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        skipWs(); const key = parseString();
        const keyPath = path ? `${path}.${key}` : key;
        if (seen.has(key)) dups.push(keyPath);
        seen.add(key);
        skipWs(); i++; parseValue(keyPath); skipWs();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; }
        break;
      }
    } else if (c === "[") {
      i++; skipWs();
      if (text[i] === "]") { i++; return; }
      for (let idx = 0;; idx++) {
        parseValue(`${path}[${idx}]`); skipWs();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; }
        break;
      }
    } else if (c === '"') parseString();
    else while (i < text.length && !" \t\r\n,}]".includes(text[i])) i++;
  };
  try { parseValue(""); } catch { /* 構文不正はJSON.parse側で報告する */ }
  return dups;
};
const dupCheckedJson = new Set();
const readJson = (rel) => {
  const text = read(rel);
  if (["package.json", "server.json", "manifest.json", "package-lock.json"].includes(rel)
      && !dupCheckedJson.has(rel)) {
    dupCheckedJson.add(rel);
    for (const dup of findDuplicateJsonKeys(text))
      check(false, `${rel} に重複キーがあります（判定77 #1637）: ${dup}`);
  }
  return JSON.parse(text);
};
// 判定73: 前提ファイルの欠落・JSON不正等で落ちる場合も、スタック
// トレースではなく理由1行で終わる（存在確認のtry/catchは従来どおり）。
process.on("uncaughtException", (e) => {
  console.error(`エラー: check-docs を実行できません: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

const pkg = readJson("package.json");
const version = pkg.version;
const serverTs = read("src/server.ts");
const tools = [...new Set([...serverTs.matchAll(/(?:registerTool|itemTool|orderTool|practicalItemTool)\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]))].sort();
const toolCount = tools.length;
// #788 件数は固定値でなくsrcから導出する（Prompts/Resources/readonly）
const promptCount = [...serverTs.matchAll(/promptIf\("[a-z0-9_]+",\[/g)].length;
const resourceEntries = [...serverTs.match(/RESOURCE_TOOL[^=]*= \{([^}]*)\}/)[1]
  .matchAll(/(\w+):"([a-z0-9_]+)"/g)].map((m) => m[1]);
const resourceCount = resourceEntries.filter((n) => n !== "item").length;
const templateCount = resourceEntries.includes("item") ? 1 : 0;
const readonlyTools = (() => {
  const regs = [...serverTs.matchAll(/(registerTool|itemTool|orderTool|practicalItemTool)\(\s*"([a-z0-9_]+)"/g)];
  const set = new Set();
  regs.forEach((m, i) => {
    if (m[1] !== "registerTool") { set.add(m[2]); return; } // item/order/practicalラッパーは読み取り専用
    const seg = serverTs.slice(m.index + m[0].length, i + 1 < regs.length ? regs[i + 1].index : serverTs.length);
    const ann = seg.match(/annotations:\s*(readOnly|writeAnn|dangerAnn|\{\s*readOnlyHint:\s*(true|false))/);
    if (ann && (ann[1] === "readOnly" || ann[2] === "true")) set.add(m[2]);
  });
  return set;
})();
const readonlyCount = readonlyTools.size;

check(serverTs.includes(`SERVER_VERSION = "${version}"`), `src/server.ts の SERVER_VERSION が ${version} ではありません`);
check(readJson("manifest.json").version === version, `manifest.json の version が ${version} ではありません`);
check((readJson("manifest.json").server?.mcp_config?.args ?? []).includes("--readonly"), "manifest.json は --readonly 固定にしてください（.mcpb版は読み取り専用）"); // #552

const serverJson = readJson("server.json");
check(serverJson.version === version, `server.json の version が ${version} ではありません`);
check(serverJson.packages?.[0]?.version === version, `server.json packages[0].version が ${version} ではありません`);
check(typeof serverJson.description === "string" && serverJson.description.length <= 100,
  `server.json description は100文字以内です（現在${serverJson.description?.length}文字）`);
check(Boolean(serverJson.websiteUrl), "server.json に websiteUrl がありません");

// 環境変数全件（src/ と scripts/*.mjs で使う具体名。#675 走査漏れ防止。
// 判定73: daily-report だけの固定リストにせず全スクリプトを走査する。
// 新しいスクリプトが環境変数を使っても記載漏れを検出できるようにする）
// 動的名の例外は BASE_MCP_TOKEN_<ALIAS> 系のみ（接尾辞が店舗ごとに変わるため例示で宣言する）。
// BASE_MCP_TOKEN_（接尾辞なし）はプレースホルダ表記なので具体名から除く。
// 判定61: src中の例示名（BASE_MCP_TOKEN_SUB等）は具体名として数えず、
// 動的名ファミリー1件（BASE_MCP_TOKEN_<ALIAS>）へ集約する。例示が増えても
// 件数が膨らんだり、setup-guideへ例示名そのものの記載を要求したりしない。
const srcAll = [...readdirSync(join(root,"src"), { recursive: true })
    .map((n) => String(n).split("\\").join("/")).filter(f=>f.endsWith(".ts")).map((n) => read(`src/${n}`)),
  // 判定76: .py/.sh のスクリプトや Actions 例が新しい環境変数を使っても
  // setup-guide 記載漏れを検出できるよう走査範囲を広げる。
  ...readdirSync(join(root,"scripts")).filter((n) => /\.(mjs|py|sh)$/.test(n)).sort()
    .map((n) => read(`scripts/${n}`)),
  ...readdirSync(join(root,"docs","examples")).filter((n) => /\.ya?ml$/.test(n)).sort()
    .map((n) => read(`docs/examples/${n}`))].join("\n"); // #296 全src走査 + 判定73 全scripts走査
const envNamesRaw = [...new Set([...srcAll.matchAll(/\b(BASE_(?:MCP|ACCESS|API)_[A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]))]
  .filter((n) => n !== "BASE_MCP_TOKEN" && !n.endsWith("_")); // 判定63/73 接尾辞なし・末尾_は動的名の接頭辞言及であり具体名ではない
const isDynamicTokenEnv = (n) => /^BASE_MCP_TOKEN_([A-Z0-9][A-Z0-9_]*|<ALIAS>)$/.test(n); // #675 例外はこの系のみ
const envNames = [
  ...envNamesRaw.filter((n) => !isDynamicTokenEnv(n)),
  ...(envNamesRaw.some((n) => isDynamicTokenEnv(n)) ? ["BASE_MCP_TOKEN_<ALIAS>"] : []),
];
const serverEnv = new Set((serverJson.packages?.[0]?.environmentVariables ?? []).map((e) => e.name));
// #711 レジストリ導入面は必須・安全系の最小集合だけ宣言する（全件を並べない）。
// 全環境変数の正本はREADME/docs側で照合する。
for (const name of ["BASE_ACCESS_TOKEN","BASE_ACCESS_TOKEN_FILE","BASE_MCP_READONLY","BASE_MCP_MASK_PII","BASE_MCP_TOOL_PROFILE"])
  check(serverEnv.has(name), `server.json environmentVariables に ${name} がありません（#711）`);
check(serverEnv.size <= 8, `server.json environmentVariables が多すぎます（${serverEnv.size}件、#711 最小集合）`);

for (const [file, countPattern] of /** @type {[string, RegExp][]} */ ([
  ["README.md", new RegExp(`${toolCount}ツール`)],
  ["README.en.md", new RegExp(`${toolCount} tools`)],
  ["index.html", new RegExp(`${toolCount}ツール`)],
])) {
  const text = read(file);
  check(text.includes(`v${version}`) || text.includes(version), `${file} に版数 ${version} の記載がありません`);
  check(countPattern.test(text), `${file} にツール数 ${toolCount} の記載がありません`);
  check(!/npm公開準備中|npm publishing is in preparation/.test(text), `${file} に旧情報（npm公開準備中）が残っています`);
  check(/Node\.js 20|Node 20/.test(text), `${file} に Node 20 の明記がありません`);
  check(text.includes("--mock"), `${file} に --mock の明記がありません`);
}
// 全ツール名は docs/tools.md に全件、READMEは代表のみ＋全件一覧へのリンク必須
{
  const text = read("docs/tools.md");
  for (const tool of tools) {
    check(text.includes(tool), `docs/tools.md にツール ${tool} の記載がありません`);
  }
  check(text.includes(`v${version}`), `docs/tools.md に版数 ${version} の記載がありません`);
  for (const file of ["README.md", "README.en.md"]) {
    check(read(file).includes("docs/tools.md"), `${file} に全ツール一覧 docs/tools.md へのリンクがありません`);
  }
}
const profileTs = read("src/tool-profiles.ts");
for (const tool of tools) check(profileTs.includes(`"${tool}"`), `src/tool-profiles.ts にツール ${tool} のプロファイル割当がありません`);
check(read("CHANGELOG.md").includes(`## ${version}`), `CHANGELOG.md に ${version} の節がありません`);
// #296 追加検査: package-lock版数 / JSON-LD / Prompts・Resources件数 / 旧情報 / 見出し完全一致
check(readJson("package-lock.json").version === version, "package-lock.json の version が一致しません");
check(readJson("package-lock.json").packages?.[""]?.version === version, "package-lock.json packages[\"\"].version が一致しません");
const indexHtml = read("index.html");
check(indexHtml.includes(`"softwareVersion":"${version}"`), "index.html JSON-LD softwareVersion が一致しません");
for (const f of ["README.md","index.html"]) {
  const t = read(f);
  check(new RegExp(`(?<!\\d)${toolCount}ツール`).test(t), `${f} のツール数が完全一致しません`);
  check(new RegExp(`Prompts ?(?:最大)?${promptCount}件`).test(t) && new RegExp(`Resources ?(?:最大)?${resourceCount}件`).test(t),
    `${f} の Prompts/Resources 件数が実数（最大${promptCount}/最大${resourceCount}+テンプレート${templateCount}、プロファイル別件数は別検査）と一致しません`); // #788
}
for (const f of ["docs/setup-guide.md","SECURITY.md","README.md","README.en.md"]) {
  check(!/npm公開準備中|npm publishing is in preparation/.test(read(f)), `${f} に旧情報（npm公開準備中）が残っています`);
}
// 判定72: 同梱docs（tools/setup-guide/README）への相対リンクは同梱版を
// 指すため許可し、非同梱docsへの相対リンク（tarballで切れる）だけを禁止する
for (const f of ["README.md", "README.en.md"])
  for (const m of read(f).matchAll(/\]\((docs\/[^)\s]+)\)/g))
    check(["docs/tools.md", "docs/setup-guide.md", "docs/README.md"].includes(m[1].split("#")[0]),
      `${f} に非同梱docsへの相対リンク ${m[1]} があります（tarballで切れます。判定72）`);
check(!(pkg.files||[]).includes("scripts"), "package.json files に scripts 全体が含まれています（リポジトリ前提スクリプト同梱防止）");

// 内部資料の混入防止: docs/ 直下の .md は全て docs/README.md の案内に掲載必須
{
  const index = read("docs/README.md");
  for (const f of readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md") && n !== "README.md")) {
    check(index.includes(`(${f})`) || index.includes(`/docs/${f})`),
      `docs/${f} が docs/README.md の案内にありません（内部資料はリポジトリ外へ）`);
  }
}
// デモGIFは内部資料（base-mcp-internal）へ移設済み。公開側README日英・Pagesへ参照を戻さない
for (const f of ["README.md", "README.en.md", "index.html", "docs/README.md"]) {
  check(!read(f).includes("demo.gif"), `${f} にデモGIF（demo.gif）への参照が残っています（内部資料へ移設済み）`);
}
check(!readdirSync(join(root, "docs")).includes("demo.gif"), "docs/demo.gif が公開側に残っています（内部資料へ移設してください）");
// llms.txt（AIに渡す用入口）: 版数・ツール数・リンク集の陳腐化防止。README日英からも辿れること
{
  const llms = read("llms.txt");
  check(llms.startsWith("# base-mcp-jp"), "llms.txt が見出し # base-mcp-jp で始まっていません");
  check(llms.includes(`v${version}`), `llms.txt に版数 ${version} の記載がありません`);
  check(llms.includes(`${toolCount}ツール`), `llms.txt にツール数 ${toolCount} の記載がありません`);
  for (const url of [
    "https://5himq.github.io/base-mcp-jp/llms.txt",
    "https://5himq.github.io/base-mcp-jp/",
    "https://www.npmjs.com/package/base-mcp-jp",
    "https://github.com/5himq/base-mcp-jp",
  ]) {
    check(llms.includes(url), `llms.txt にリンク ${url} がありません`);
    for (const f of ["README.md", "README.en.md"]) {
      check(read(f).includes(url), `${f} のリンク集に ${url} がありません`);
    }
  }
  check(!llms.includes("demo.gif"), "llms.txt にデモGIF（demo.gif）への参照が残っています");
  check((pkg.files ?? []).includes("llms.txt"), "package.json files に llms.txt がありません（npm tarballに同梱されません）");
}
check(!/catch\{\}/.test(serverTs), "src/server.ts に失敗を握り潰す catch{} があります（#263）");
check(serverTs.includes("details_stats"), "src/server.ts に details_stats 開示がありません（#256）");
// #253: fetchOrdersのtruncatedを捨てる呼び出しを禁止（途中集計の未開示防止）
check(!/const \{ orders \} = await fetchOrders/.test(serverTs), "src/server.ts に truncated を捨てる fetchOrders 呼び出しがあります");
// 批評残件の再発防止: 実測限界明記 / 代表提示+プロファイル案内 / npm説明文・キーワード / Releaseテンプレ
{
  const ja = read("README.md"), en = read("README.en.md");
  for (const [file, text, limitHead, licHead] of [["README.md", ja, "## 検証の限界", "## ライセンス"], ["README.en.md", en, "## Verification limits", "## License"]]) {
    check(text.includes(limitHead), `${file} に検証の限界の節がありません`);
    check(text.indexOf(limitHead) > -1 && text.indexOf(limitHead) < text.indexOf(licHead),
      `${file} の検証の限界がライセンスより後ろにあります（末尾埋没防止）`);
    check(text.includes("--readonly"), `${file} に読み取り専用既定の案内がありません`);
  }
  check(ja.includes("注文0件") && ja.includes("残り7件は注文が無いため未実測"),
    "README.md の実測限界に実測範囲（注文0件）と注文系書き込み未実測の明記がありません");
  const common = [...profileTs.match(/const COMMON = \[(.*?)\]/s)[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
  for (const name of ["catalog", "orders", "analytics", "marketing"]) {
    const body = profileTs.match(new RegExp(`${name}: \\[([\\s\\S]*?)\\n  \\]`))[1];
    const count = new Set([...common, ...[...body.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1])]).size;
    check(ja.includes("\`" + name + "\` | " + count), `README.md のプロファイル ${name} 件数が実数 ${count} と一致しません`);
    check(en.includes("\`" + name + "\` " + count), `README.en.md のプロファイル ${name} 件数が実数 ${count} と一致しません`);
  }
  check(typeof pkg.description === "string" && pkg.description.length <= 100 && pkg.description.startsWith("BASE"),
    "package.json description は BASE で始まる100文字以内にしてください（npm検索で切れるため）");
  for (const kw of ["mcp", "base", "在庫管理", "在庫", "未発送", "売上集計", "ネットショップ"]) {
    check((pkg.keywords ?? []).includes(kw), `package.json keywords に必須語 ${kw} がありません`);
  }
  check(!(JSON.parse(read("manifest.json")).keywords ?? []).includes("thebase"), "manifest.json keywords に旧称由来の語 thebase が残っています");
  check(!(pkg.keywords ?? []).includes("thebase"), "package.json keywords に旧称由来の語 thebase が残っています（表記はBASEのみ）");
  const contrib = read("CONTRIBUTING.md");
  for (const head of ["### 変わったこと", "### 互換性", "### 検証", "### 既知の限界", "### 導入・更新"]) {
    check(contrib.includes(head), `CONTRIBUTING.md のRelease文テンプレートに ${head} がありません`);
  }
}
// #444-462 再発防止
check(indexHtml.includes("非公式ツール"), "index.html に非公式警告がありません");
check(read("README.md").includes("[ドキュメント案内]"), "README.md 目次にドキュメント案内がありません");
check(read("docs/tools.md").includes("daily_sales_report") && read("docs/tools.md").includes("base://items/{item_id}"), "docs/tools.md に Prompts/Resources 名がありません");
check(read("CHANGELOG.md").startsWith("# Changelog"), "CHANGELOG.md 見出しが先頭にありません");
for (const e of (serverJson.packages?.[0]?.environmentVariables ?? [])) check("isRequired" in e, `server.json ${e.name} に isRequired がありません`);

// 点検B: CHANGELOG版数見出しの重複・server.json側の陳腐化した環境変数も検出
{
  const heads=[...read("CHANGELOG.md").matchAll(/^## (\d+\.\d+\.\d+)/gm)].map(m=>m[1]);
  check(new Set(heads).size===heads.length, `CHANGELOG.md に版数見出しの重複があります: ${heads.filter((h,i)=>heads.indexOf(h)!==i).join(",")}`);
  for (const name of serverEnv) check(envNames.includes(name) || /^BASE_MCP_TOKEN_[A-Z][A-Z0-9_]*$/.test(name), `server.json environmentVariables の ${name} はsrcで使われていません（陳腐化。多店舗トークン例示 BASE_MCP_TOKEN_<ALIAS> のみ例外）`);
}
// #518 表列数・keywords他サービス名・token必須・hreflang・過剰表現・help/version表記
{
  const mdFiles=["README.md","README.en.md",...readdirSync(join(root,"docs")).filter(f=>f.endsWith(".md")).map(f=>`docs/${f}`)];
  for(const f of mdFiles){ let inFence=false,cols=null;
    read(f).split(/\r?\n/).forEach((line,i)=>{
      if(/^\s*```/.test(line)){inFence=!inFence;cols=null;return;}
      if(inFence)return;
      const s=line.trim();
      if(!s.startsWith("|")){cols=null;return;}
      const cells=s.replace(/\\\|/g,"").replace(/^\||\|$/g,"").split("|").length;
      if(/^[|:\- ]+$/.test(s)){cols=cells;return;}
      if(cols!==null)check(cells===cols,`${f}:${i+1} 表の列数が見出し（${cols}列）と一致しません（${cells}列）`);
    }); }
  for(const kw of ["claude","cursor","thebase","chatgpt","copilot"])
    check(!(pkg.keywords??[]).map(k=>String(k).toLowerCase()).includes(kw),`package.json keywords に他サービス名 ${kw} があります`);
  const tokEnv=(serverJson.packages?.[0]?.environmentVariables??[]).find(e=>e.name==="BASE_ACCESS_TOKEN");
  check(tokEnv?.isRequired===true,"server.json BASE_ACCESS_TOKEN は必須にしてください（#711 レジストリ導入で未入力起動失敗を防ぐ）");
  check(readJson("manifest.json").user_config?.base_access_token?.required===true,"manifest.json base_access_token は必須にしてください（.mcpbではモック選択肢がないため）");
  for(const lang of ["ja","x-default"])check(indexHtml.includes(`hreflang="${lang}"`),`index.html に hreflang=${lang} がありません`); check(!/<link[^>]*hreflang="en"/.test(indexHtml),"index.html link hreflang=en が等価でないGitHub blobを指しています（#709。a要素のhreflang=enは可）");
  for(const f of ["README.md","README.en.md","llms.txt","index.html","package.json","manifest.json"]){
    const body=read(f);
    check(!body.includes("stdio MCPに対応したAIクライアント")&&!body.includes("stdio MCP対応AIクライアント"),`${f} に限定表現があります。公開表現は「MCPに対応したAIならどれでも」です`);
  }
  const idx=read("src/index.ts");
  check(!idx.includes("v${SERVER_VERSION}"),"src/index.ts の版数表記は v なし（base-mcp-jp <版数>）へ統一してください");
  check(read("scripts/daily-report.mjs").includes("base-mcp-jp-daily-report ${v}"),"daily-report --version 表記がありません");
}
// #475/#476: 検査は全て末尾の合格ログより前に評価する（後続ブロックの追加は合格ログの前なら可）
{
  const setup = read("docs/setup-guide.md");
  for (const flag of ["--mock","--profile","--readonly","--mask-pii","--webhook-receiver","--webhook-port","--scheduler","--doctor","--print-config","--self-test","--verify-audit","--help","--version"])
    check(setup.includes(flag), `docs/setup-guide.md にフラグ ${flag} の記載がありません`);
  for (const name of envNames) check(setup.includes(name) || (isDynamicTokenEnv(name) && setup.includes("BASE_MCP_TOKEN_<")), `docs/setup-guide.md に環境変数 ${name} の記載がありません（動的名例外はBASE_MCP_TOKEN_系のみ）`); // #675
  check(setup.includes("base-mcp-jp-daily-report") && read("llms.txt").includes("base-mcp-jp-daily-report"), "daily-report の案内が setup-guide / llms.txt にありません");
  check(read("src/index.ts").includes("[--help]"), "--help 使い方行に [--help] がありません");
}

// 判定52監査C: 多店舗起動・プロファイル書式・token file・スコープ表・英語版例外・
// Prompts/Resourcesプロファイル別件数・版固定・recipesフィールド名・監査表現・
// server.json導線・開発導線・定期レポート・index表現の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), setup = read("docs/setup-guide.md");
  const llms = read("llms.txt"), toolsDoc = read("docs/tools.md");
  // 多店舗: 起動には既定トークン必須・横断集計に既定店舗を含む（日英・setup・llms・index）
  for (const [f, t, needle] of [
    ["README.md", ja, "起動には既定トークン"],
    ["README.en.md", en, "startup still requires the default token"],
    ["docs/setup-guide.md", setup, "起動には既定トークンが必須"],
    ["llms.txt", llms, "起動には既定トークン"],
    ["index.html", indexHtml, "起動には既定トークン"],
  ]) check(t.includes(needle), `${f} に多店舗起動時の既定トークン必須の明記がありません`);
  for (const [f, t, needle] of [
    ["README.md", ja, "defaultプロファイルの店舗＋"],
    ["README.en.md", en, "default-profile shop plus"],
    ["docs/setup-guide.md", setup, "defaultプロファイルの店舗＋定義した店舗"],
  ]) check(t.includes(needle), `${f} に横断集計へ既定店舗を含む明記がありません（二重計上防止）`);
  // プロファイル書式: 優先順位・名前衝突・環境変数名の制限
  check(setup.includes("BASE_MCP_PROFILES") && setup.includes("無視されます"),
    "docs/setup-guide.md に BASE_MCP_PROFILES 優先（SHOPS無視）の明記がありません");
  check(setup.includes("my-shop") && setup.includes("衝突"),
    "docs/setup-guide.md にプロファイル名の大文字化衝突の明記がありません");
  // token file: 優先順位・0600・既定専用（日英・setup）
  for (const [f, t] of [["README.md", ja], ["README.en.md", en], ["docs/setup-guide.md", setup]]) {
    check(t.includes("BASE_ACCESS_TOKEN_FILE") && t.includes("0600"),
      `${f} にトークンファイル（BASE_ACCESS_TOKEN_FILE・0600）の案内がありません`);
  }
  check(ja.includes("既定トークン専用") && en.includes("default token only"),
    "README日英にトークンファイルが既定トークン専用である明記がありません");
  // setup-guide スコープ表: 累積表記禁止・READMEと同一行
  check(!setup.includes("上記 ＋"), "docs/setup-guide.md スコープ表に累積表記（上記＋）が残っています");
  for (const row of ["| 商品下書き作成 | `items.create`", "| 商品のカテゴリ付け | `items.read` / `items.update` |",
                     "| 発送（危険操作） | `orders.read` / `orders.dispatch` |"]) {
    check(setup.includes(row) && ja.includes(row), `スコープ表の行がREADME/setup-guideで一致しません: ${row}`);
  }
  // 英語README: 安全例外（notify/switch/clear_cache）と readonly での非登録
  for (const needle of ["notify_*", "switch_shop_profile", "clear_cache", "not registered under `--readonly`"]) {
    check(en.includes(needle), `README.en.md の安全設計に例外・readonly明記 ${needle} がありません`);
  }
  // Prompts/Resources プロファイル別件数（srcから計算して文書表と照合）
  const common = [...profileTs.match(/const COMMON = \[(.*?)\]/s)[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
  const profileSet = (name) => {
    if (name === "all" || name === "readonly") return new Set(tools);
    const body = profileTs.match(new RegExp(`${name}: \\[([\\s\\S]*?)\\n  \\]`))[1];
    return new Set([...common, ...[...body.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1])]);
  };
  const prompts = [...serverTs.matchAll(/promptIf\("([a-z0-9_]+)",\[([^\]]*)\]/g)]
    .map((m) => ({ name: m[1], tools: [...m[2].matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1]) }));
  const resourceTool = Object.fromEntries(
    [...serverTs.match(/RESOURCE_TOOL[^=]*= \{([^}]*)\}/)[1].matchAll(/(\w+):"([a-z0-9_]+)"/g)].map((m) => [m[1], m[2]]));
  // --readonly併用時のツール数は server.ts の annotations（readOnlyHint）から実測する（#643）
  const regs = [...serverTs.matchAll(/(registerTool|itemTool|orderTool|practicalItemTool)\(\s*"([a-z0-9_]+)"/g)];
  const readOnlyTools = new Set();
  regs.forEach((m, i) => {
    if (m[1] !== "registerTool") { readOnlyTools.add(m[2]); return; } // item/order/practicalラッパーは読み取り専用
    const seg = serverTs.slice(m.index + m[0].length, i + 1 < regs.length ? regs[i + 1].index : serverTs.length);
    const ann = seg.match(/annotations:\s*(readOnly|writeAnn|dangerAnn|\{\s*readOnlyHint:\s*(true|false))/);
    check(Boolean(ann), `src/server.ts のツール ${m[2]} に annotations が見つかりません（readonly件数を実測できません）`);
    if (ann && (ann[1] === "readOnly" || ann[2] === "true")) readOnlyTools.add(m[2]);
  });
  const readonlyIn = (set) => [...set].filter((n) => readOnlyTools.has(n)).length;
  const readonlyCounts = { all: readonlyIn(new Set(tools)), catalog: 0, orders: 0, analytics: 0, marketing: 0, readonly: readonlyIn(new Set(tools)) };
  for (const name of ["catalog", "orders", "analytics", "marketing"]) readonlyCounts[name] = readonlyIn(profileSet(name));
  for (const name of ["all", "catalog", "orders", "analytics", "marketing", "readonly"]) {
    const set = profileSet(name);
    const toolN = name === "readonly" ? readonlyCounts.readonly : set.size;
    const promptN = prompts.filter((pr) => pr.tools.every((t) => set.has(t))).length;
    const resNames = Object.entries(resourceTool).filter(([, t]) => set.has(t)).map(([n]) => n);
    const resN = resNames.filter((n) => n !== "item").length;
    const tmplN = resNames.includes("item") ? 1 : 0;
    const resJa = tmplN ? `${resN}＋テンプレート1` : `${resN}（\`base://shop\` のみ）`;
    const resEn = tmplN ? `${resN} + 1 template` : `${resN} (\`base://shop\` only)`;
    check(ja.includes(`| \`${name}\`${name === "all" ? "（既定）" : ""} | ${toolN} | ${readonlyCounts[name]} | ${promptN} | ${resJa}`),
      `README.md プロファイル表 ${name} の件数（ツール${toolN}/readonly${readonlyCounts[name]}/Prompts${promptN}/Resources${resJa}）が実数と一致しません`);
    check(en.includes(`| \`${name}\`${name === "all" ? " (default)" : ""} | ${toolN} | ${readonlyCounts[name]} | ${promptN} | ${resEn}`),
      `README.en.md プロファイル表 ${name} の件数が実数と一致しません`);
    check(toolsDoc.includes(`| \`${name}\`${name === "all" ? "（既定）" : ""} | ${toolN} | ${readonlyCounts[name]} | ${promptN} |`),
      `docs/tools.md プロファイル表 ${name} の件数が実数と一致しません`);
  }
  // 版固定方針: 日英・setup・llms・index・定期レポート・CONTRIBUTING
  for (const [f, t, needle] of [
    ["README.md", ja, `base-mcp-jp@${version}`],
    ["README.en.md", en, `base-mcp-jp@${version}`],
    ["docs/setup-guide.md", setup, `base-mcp-jp@${version}`],
    ["llms.txt", llms, `base-mcp-jp@${version}`],
    ["index.html", indexHtml, `base-mcp-jp@${version}`],
    ["docs/scheduled-report.md", read("docs/scheduled-report.md"), `base-mcp-jp@${version}`],
    ["CONTRIBUTING.md", read("CONTRIBUTING.md"), "版数固定の方針"],
  ]) check(t.includes(needle), `${f} に版数固定の案内（${needle}）がありません`);
  check(read("docs/examples/github-actions-daily-report.yml").includes(`base-mcp-jp@${version}`),
    "docs/examples/github-actions-daily-report.yml の版数固定が現行版と一致しません");
  check(read("docs/mcpb-and-mock.md").includes(version),
    "docs/mcpb-and-mock.md に現行版数の記載がありません");
  // recipes フィールド名: 実在しない sample_scale 禁止・実フィールド名必須
  const recipes = read("docs/recipes.md");
  check(!recipes.includes("sample_scale"), "docs/recipes.md に実在しないフィールド名 sample_scale があります（details_estimate_scale が正）");
  for (const field of ["details_estimate_scale", "orders_truncated", "items_truncated_possible", "details_sampled"]) {
    check(recipes.includes(field), `docs/recipes.md に打ち切りフィールド ${field} の明記がありません`);
  }
  // 監査表現: 「不変」断定禁止（検知であり防げない旨を明記）
  for (const f of ["README.md", "README.en.md", "docs/security-scheduler.md", "docs/design-dangerous-ops.md", "SECURITY.md", "llms.txt"]) {
    check(!read(f).includes("不変監査") && !read(f).includes("immutable audit"),
      `${f} に監査ログの不変断定が残っています（改変検知であり不変ではない）`);
  }
  check(read("docs/security-scheduler.md").includes("丸ごと差し替え"),
    "docs/security-scheduler.md に監査ログ全差し替えは検知できない旨がありません");
  // server.json 導線: runtimeHint・送信先制限・token file優先順位
  check(serverJson.packages?.[0]?.runtimeHint === "npx", "server.json packages[0].runtimeHint が npx ではありません（レジストリ導入導線）");
  const envDesc = Object.fromEntries((serverJson.packages?.[0]?.environmentVariables ?? []).map((e) => [e.name, e.description ?? ""]));
  check(!("BASE_API_BASE_URL" in envDesc), "server.json にAPI base URL上書きを宣言しないでください（#711）");
  check((envDesc.BASE_ACCESS_TOKEN_FILE ?? "").includes("0600"),
    "server.json BASE_ACCESS_TOKEN_FILE 説明に権限0600の案内がありません");
  check((envDesc.BASE_ACCESS_TOKEN ?? "").includes("required to start"),
    "server.json BASE_ACCESS_TOKEN 説明に起動必須（既定トークン）の明記がありません");
  // 開発導線: clone・npm ci・check-docs（README日英・CONTRIBUTING）
  for (const [f, t] of [["README.md", ja], ["README.en.md", en], ["CONTRIBUTING.md", read("CONTRIBUTING.md")]]) {
    check(t.includes("git clone https://github.com/5himq/base-mcp-jp.git") && t.includes("npm ci"),
      `${f} の開発導線に clone / npm ci がありません`);
  }
  // 定期レポート: 1店舗のみ・失敗検知・トークンファイル
  const sched = read("docs/scheduled-report.md");
  check(sched.includes("1店舗のみ") && sched.includes("BASE_ACCESS_TOKEN_FILE") && sched.includes("終了コード1"),
    "docs/scheduled-report.md に1店舗のみ／トークンファイル／失敗時の明記がありません");
  // index 主張・確定表現: 公開表現への統一
  check(indexHtml.includes("MCPに対応したAIならどれでも"), "index.html に公開表現「MCPに対応したAIならどれでも」がありません");
  check(!indexHtml.includes("MCP対応AIへ") && !indexHtml.includes("MCP対応AIの設定"),
    "index.html に公開表現と異なる「MCP対応AI」表現が残っています");
}


// #622-645 文書・配布候補の再発防止（配布状態・リンク方針・メタ・テンプレート等）
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md");
  // 622 トークンファイル経路の明記（help/doctor/daily-report）
  check(read("src/index.ts").includes("BASE_ACCESS_TOKEN_FILE で指定したトークンファイルのパス"),
    "src/index.ts --help にトークンファイル経路の明記がありません");
  check(read("src/practical.ts").includes("BASE_ACCESS_TOKEN_FILE に指定してください"),
    "src/practical.ts --doctor にトークンファイル経路の明記がありません");
  check(read("scripts/daily-report.mjs").includes("BASE_ACCESS_TOKEN_FILE で指定したトークンファイルのパス"),
    "scripts/daily-report.mjs ヘッダー/--help にトークンファイル経路の明記がありません");
  // 623 server.json 多店舗トークン例示・isSecret・packageArguments
  const envList = serverJson.packages?.[0]?.environmentVariables ?? [];
  check(!envList.some((x)=>/^BASE_MCP_TOKEN_/.test(x.name)), "server.json に多店舗トークン例示を並べないでください（#711）");
  for (const e of envList) {
    if (["BASE_ACCESS_TOKEN", "BASE_MCP_WEBHOOK_URL", "BASE_MCP_WEBHOOK_SECRET"].includes(e.name) || /^BASE_MCP_TOKEN_/.test(e.name)) {
      check(e.isSecret === true, `server.json ${e.name} は isSecret: true にしてください`);
    }
  }
  check((serverJson.packages?.[0]?.packageArguments ?? []).some((a) => a.value === "--readonly"),
    "server.json packageArguments に読み取り専用既定（--readonly）がありません");
  // 624/625 配布状態・文書リンク方針（日英・index・llms）
  for (const [f, text, needles] of [
    ["README.md", ja, ["配布状態", "公式MCPレジストリにも掲載済み", "文書リンクの方針"]],
    ["README.en.md", en, ["Distribution status", "listed on the official MCP registry", "Documentation link policy"]],
    ["index.html", indexHtml, ["配布状態", "公式MCPレジストリにも掲載済み"]],
    ["llms.txt", llms, ["配布状態", "文書リンクの方針"]],
  ]) for (const n of needles) check(text.includes(n), `${f} に配布状態/リンク方針の明記（${n}）がありません`);
  // 626/636 index JSON-LD parse・OS主張・og/twitter・sitemap/robots・BASE Developersリンク
  const ldBlocks = [...indexHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  check(ldBlocks.length >= 2, "index.html に JSON-LD（SoftwareApplication＋FAQPage）がそろっていません");
  let ldParsed = [];
  for (const b of ldBlocks) { try { ldParsed.push(JSON.parse(b)); } catch { check(false, "index.html JSON-LD がparseできません"); } }
  const appLd = ldParsed.find((x) => x["@type"] === "SoftwareApplication");
  check(appLd?.softwareVersion === version, "index.html JSON-LD softwareVersion が一致しません（parse後）");
  check(!/Windows|macOS/.test(appLd?.operatingSystem ?? ""), "index.html JSON-LD operatingSystem が検証範囲（CIはLinux）を超えて主張しています");
  check(ldParsed.some((x) => x["@type"] === "FAQPage" && (x.mainEntity ?? []).length >= 3), "index.html FAQ構造化データ（FAQPage）がありません");
  for (const needle of ["og:image", "twitter:image", "twitter:card\" content=\"summary_large_image\"", "https://developers.thebase.com"]) {
    check(indexHtml.includes(needle), `index.html に ${needle} がありません`);
  }
  for (const f of ["sitemap.xml", "robots.txt", "icon.png", "og-image.png", "SUPPORT.md"]) {
    let exists = true; try { read(f); } catch { exists = false; }
    check(exists, `${f} がありません`);
  }
  check(read("sitemap.xml").includes("https://5himq.github.io/base-mcp-jp/"), "sitemap.xml に紹介ページURLがありません");
  check(!read("robots.txt").includes("\nSitemap:"), "robots.txt のSitemap行はプロジェクト配下では効きません（#707）");
  // 627/634 安全表現・表記統一
  check(!ja.includes("既定で全部止めてあります") && !en.includes("MCP-capable"), "README日英に絶対表現/旧表記（全部止めてあります・MCP-capable）が残っています");
  check(ja.includes("MCPに対応したAIならどれでも") && en.includes("supports MCP"), "README日英の公開表現が統一されていません");
  // 628 setup-guide Q5 単独起動の例外
  check(setup.includes("default=<店舗別トークンの環境変数名>"), "docs/setup-guide.md Q5にdefaultプロファイル単独起動の例外がありません");
  // 629 llms 監査の記録しない条件
  check(llms.includes("通常の書き込みは監査対象外") && llms.includes("ファイルには記録されず"), "llms.txt 監査表現に記録しない条件がありません");
  // 630 tools.md category_insights 売上集計
  check(read("docs/tools.md").includes("max_order_details") && read("docs/tools.md").includes("重複計上"), "docs/tools.md category_insights に売上集計・重複計上の説明がありません");
  // 631 api-coverage: check-api-spec の実装一覧件数と一致・リンク化
  const apiSpec = read("scripts/check-api-spec.mjs");
  const implCount = [...apiSpec.matchAll(/"(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|TRACE) \/api\//g)].length; // 判定72
  check(read("docs/api-coverage.md").includes(`${implCount}件中${implCount}件`), `docs/api-coverage.md の件数が check-api-spec 実装一覧（${implCount}件）と一致しません`);
  check(read("docs/api-coverage.md").includes("[design-dangerous-ops.md](design-dangerous-ops.md)"), "docs/api-coverage.md の設計文書リンクがありません");
  // 632/641 pack再現性・同梱物
  const pack = read("scripts/pack-mcpb.mjs");
  check(/@anthropic-ai\/mcpb@\d+\.\d+\.\d+/.test(pack), "scripts/pack-mcpb.mjs の mcpb CLI が版数固定されていません");
  check(!pack.includes('"python3"'), "scripts/pack-mcpb.mjs に python3 依存が残っています");
  check(pack.includes('"llms.txt"') && pack.includes('"icon.png"') && pack.includes('"scripts/daily-report.mjs"'), "scripts/pack-mcpb.mjs の同梱リストに llms.txt/icon.png/daily-report がありません");
  check(!read(".mcpbignore").split(/\r?\n/).includes("llms.txt"), ".mcpbignore に llms.txt の除外が残っています（同梱対象）");
  // 633 CONTRIBUTING 版上げ箇所
  check(read("CONTRIBUTING.md").includes("docs/setup-guide.md（版数固定の例）") && read("CONTRIBUTING.md").includes("docs/scheduled-report.md（版数固定の例）"),
    "CONTRIBUTING.md 版上げ箇所に setup-guide/scheduled-report がありません");
  // 635 説明文の安全前提・規模一致
  for (const [f, desc] of [["package.json", pkg.description], ["server.json", serverJson.description]]) {
    check(desc.includes("MCPに対応したAIならどれでも") && desc.includes(`${toolCount}ツール`) && desc.includes("書き込み既定無効") && desc.includes("読み取り専用設定推奨") && desc.includes("マスキング") && !desc.includes("読み取り既定"),
      `${f} description に公開表現・ツール数・安全前提（書き込み既定無効・読み取り専用設定推奨）がそろっていません`); // #679
  }
  const manifest = readJson("manifest.json");
  check(manifest.description.includes(`${toolCount}ツール`) && manifest.description.includes("読み取り専用固定"), "manifest.json description に規模・読み取り専用固定がありません");
  // 637 発見性メタ
  check(Boolean(pkg.author?.name), "package.json に author がありません");
  for (const kw of ["inventory", "sales-analytics", "注文管理"]) check((pkg.keywords ?? []).includes(kw), `package.json keywords に ${kw} がありません`);
  check(manifest.icon === "icon.png" && (manifest.keywords ?? []).includes("在庫管理"), "manifest.json icon/keywords が不足しています");
  check((serverJson.icons ?? []).some((i) => i.mimeType === "image/png" && /^https:\/\//.test(i.src)), "server.json icons（png・https）がありません");
  // 638/639 llms・docs/README 出口リンク
  for (const needle of ["docs/README.md", "SUPPORT.md", "github-actions-daily-report.yml", "server.json", "manifest.json", "https://developers.thebase.com"]) {
    check(llms.includes(needle), `llms.txt にリンク ${needle} がありません`);
  }
  const docsIndex = read("docs/README.md");
  for (const needle of ["https://www.npmjs.com/package/base-mcp-jp", "https://5himq.github.io/base-mcp-jp/", "llms.txt", "https://github.com/5himq/base-mcp-jp/issues", "examples/github-actions-daily-report.yml"]) {
    check(docsIndex.includes(needle), `docs/README.md 出口に ${needle} がありません`);
  }
  // 640 スケジューラ記法仕様＋setup-guideリンク
  check(read("docs/security-scheduler.md").includes("スケジュール記法の仕様") && read("docs/security-scheduler.md").includes("最大31日"), "docs/security-scheduler.md に記法仕様がありません");
  check(setup.includes("[security-scheduler.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/security-scheduler.md)"), "docs/setup-guide.md に security-scheduler.md へのリンクがありません（同梱版のため絶対URL、#1093）");
  // 642 代表35件の数え方（表に名前のある件数を実測）
  for (const [f, text, head] of [["README.md", ja, "## 代表ツール"], ["README.en.md", en, "## Representative tools"]]) {
    const sec = text.split(head)[1]?.split("\n## ")[0] ?? "";
    const table = sec.split("\n").filter((l) => l.startsWith("|") && l.includes("`")).slice(1);
    const named = table.flatMap((l) => [...l.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1])).filter((n) => tools.includes(n));
    check(named.length === 35, `${f} 代表ツールの表に名前のある件数が35件ではありません（実測${named.length}件）`);
  }
  // 643 相対リンク実在（docs/・ルート文書）
  const linkFiles = ["README.md", "README.en.md", "CONTRIBUTING.md", "SECURITY.md", "SUPPORT.md",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`)];
  for (const f of linkFiles) {
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const rel = target.split("#")[0];
      if (!rel) continue;
      const path = dir ? `${dir}/${rel}` : rel;
      let exists = true; try { read(path); } catch { exists = false; }
      check(exists, `${f} の相対リンク ${target} の実物がありません`);
    }
  }
  // 643 CLIフラグ照合（cli.ts の case 全件が setup-guide にある）
  const cliTs = read("src/cli.ts");
  const cliFlags = [...new Set([...cliTs.matchAll(/case "(--[a-z-]+)":/g)].map((m) => m[1]))];
  for (const flag of cliFlags) check(setup.includes(flag), `docs/setup-guide.md に CLIフラグ ${flag} の記載がありません（cli.ts照合）`);
  // 判定148 #1856 VALUE_FLAGS だけに追加された値付きフラグも検出する
  // （case 追加漏れ＝未実装フラグ、setup-guide 記載漏れの両方を不合格にする）
  const valueFlagsDecl = cliTs.match(/const VALUE_FLAGS = \[([^\]]*)\]/)?.[1] ?? "";
  const valueFlags = [...valueFlagsDecl.matchAll(/"(--[a-z-]+)"/g)].map((m) => m[1]);
  check(valueFlags.length > 0, "src/cli.ts の VALUE_FLAGS を読み取れません（cli.ts照合）");
  for (const flag of valueFlags) {
    check(cliFlags.includes(flag), `src/cli.ts の VALUE_FLAGS ${flag} に対応する case がありません（cli.ts照合）`);
    check(setup.includes(flag), `docs/setup-guide.md に値付きCLIフラグ ${flag} の記載がありません（VALUE_FLAGS照合）`);
  }
  // 判定148 #1857 BASE_MCP_READONLY=0/false だけで読み取り専用を解除できる
  // という誤記を検出する（レジストリ既定の --readonly 引数削除が必須）。
  // setup-guide には CLI 明示指定が環境変数より優先される旨の明記を要求する。
  check(setup.includes("CLIの明示指定は `BASE_MCP_READONLY` より優先"),
    "docs/setup-guide.md に CLI 明示指定が BASE_MCP_READONLY より優先される旨の明記がありません");
  const readonlyMisleading = /BASE_MCP_READONLY\s*=\s*(?:0|false)[^。\n]{0,40}(?:書き込み可能|書き込みが有効|読み取り専用(?:を|が)解除|解除(?:でき|され)ます)/;
  for (const f of ["README.md", "README.en.md", "llms.txt", "docs/setup-guide.md"])
    check(!readonlyMisleading.test(read(f)),
      `${f} に BASE_MCP_READONLY=0/false だけで読み取り専用を解除できる旨の誤記があります（--readonly 引数の削除が必要です）`);
  // 644 CI配布検証
  const ci = read(".github/workflows/ci.yml");
  for (const needle of ["check-pack", "check-server-json.mjs", "daily-report.mjs --dry-run", "--print-config=", "check-api-spec.mjs", "integration-test.mjs"]) {
    check(ci.includes(needle), `.github/workflows/ci.yml に配布検証 ${needle} がありません`);
  }
  // 645 テンプレート・SUPPORT・SECURITY代替経路
  for (const f of [".github/ISSUE_TEMPLATE/bug_report.yml", ".github/ISSUE_TEMPLATE/question.yml", ".github/ISSUE_TEMPLATE/feature_request.yml", ".github/ISSUE_TEMPLATE/config.yml", ".github/PULL_REQUEST_TEMPLATE.md"]) {
    let exists = true; try { read(f); } catch { exists = false; }
    check(exists, `${f} がありません`);
  }
  check(read("SECURITY.md").includes("代替経路は、次の手順で確定しています"), "SECURITY.md 代替経路の確定表現がありません");
}

// #670-680 文書・配布候補の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const sched = read("docs/scheduled-report.md");
  // 670 版数確認: 版数なし --version は最新版表示であり手元の版数ではない
  for (const [f, text, needle] of [
    ["README.md", ja, "設定の引数の版数表記"],
    ["README.en.md", en, "version notation in your config args"],
    ["index.html", indexHtml, "設定の引数の版数表記"],
    ["SUPPORT.md", read("SUPPORT.md"), "設定の引数の版数表記"],
    [".github/ISSUE_TEMPLATE/bug_report.yml", read(".github/ISSUE_TEMPLATE/bug_report.yml"), "設定の引数の版数表記"],
  ]) check(text.includes(needle), `${f} の版数確認が設定の版数表記基準になっていません（#670）`);
  check(!ja.includes("現在使っている版数は `npx -y --ignore-scripts base-mcp-jp --version`")
    && !en.includes("Check the version in use with `npx -y --ignore-scripts base-mcp-jp --version`"),
    "README日英に版数なし --version で手元の版数を確認させる旧案内が残っています（#670）");
  // 671 定期レポート: default別env例外・トークンファイル不可・横断集計しない（default解決のみ読む）
  for (const needle of ["default=<店舗別トークンの環境変数名>", "トークンファイルは使えません",
                        "横断集計はしません", "defaultの解決のためだけに"]) {
    check(sched.includes(needle), `docs/scheduled-report.md に多店舗/default解決の明記（${needle}）がありません（#671）`);
  }
  check(!sched.includes("等は読みません"), "docs/scheduled-report.md に実装と矛盾する「読みません」が残っています（#671）");
  // 672 多店舗起動例外（default=で別env定義した場合を除く）を入口文書へ
  for (const [f, text, needle] of [
    ["README.md", ja, "default=<店舗別トークンの環境変数名>` で別envを定義した場合を除く"],
    ["README.en.md", en, "except when `default=<per-shop token env>` defines a separate env"],
    ["llms.txt", llms, "default=<店舗別トークンの環境変数名>` で別envを定義した場合を除く"],
    ["index.html", indexHtml, "で別envを定義した場合を除く"],
  ]) check(text.includes(needle), `${f} に多店舗起動のdefault別env例外がありません（#672）`);
  const envDesc672 = Object.fromEntries((serverJson.packages?.[0]?.environmentVariables ?? []).map((e) => [e.name, e.description ?? ""]));
  check((envDesc672.BASE_ACCESS_TOKEN ?? "").includes("default=<per-shop token env>"),
    "server.json BASE_ACCESS_TOKEN 説明にdefault別env例外がありません（#672）");

  // 673 定期レポートコマンドはPATH前提にしない（版数固定npx形式）
  for (const [f, text] of [["docs/scheduled-report.md", sched], ["README.md", ja], ["README.en.md", en], ["llms.txt", llms]]) {
    check(text.includes(`npx -y --ignore-scripts --package base-mcp-jp@${version} base-mcp-jp-daily-report`),
      `${f} の定期レポートコマンドが版数固定npx形式ではありません（#673）`);
  }
  // 674 同梱物（package.json files）内の相対リンクは同梱物同士でのみ許可（tarballで切れるリンク防止）
  // docs/README.md は files に無くても npm が同梱ディレクトリ配下のREADMEとして
  // 自動で入れるため、同梱物として扱い相対リンク切れ検査の対象に含める（判定66）
  const bundled = [...(pkg.files ?? []), "docs/README.md", "package.json"];
  const isBundled = (path) => bundled.some((b) => path === b || path.startsWith(`${b}/`));
  for (const f of bundled.filter((x) => x.endsWith(".md"))) {
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const rel = target.split("#")[0];
      if (!rel) continue;
      const parts = (dir ? `${dir}/${rel}` : rel).split("/");
      const norm = [];
      for (const part of parts) { if (part === "..") norm.pop(); else if (part !== ".") norm.push(part); }
      check(isBundled(norm.join("/")), `${f} の相対リンク ${target} は同梱物（package.json files）に無くtarball内で切れます（#674）`);
    }
  }
  // 676 Issueテンプレート placeholder版数・CONTRIBUTING版上げ箇所
  check(read(".github/ISSUE_TEMPLATE/bug_report.yml").includes(`placeholder: "base-mcp-jp ${version}"`),
    ".github/ISSUE_TEMPLATE/bug_report.yml placeholderの版数が現行版と一致しません（#676）");
  check(read("CONTRIBUTING.md").includes(".github/ISSUE_TEMPLATE/bug_report.yml"),
    "CONTRIBUTING.md 版上げ箇所にIssueテンプレートがありません（#676）");
  // 677 .mcpb実パック実測が旧版なら入口文書は実測版数を明記（#705）
  const measured = read("docs/mcpb-and-mock.md").match(/実測（v(\d+\.\d+\.\d+)/)?.[1];
  check(Boolean(measured), "docs/mcpb-and-mock.md に実パック実測の版数明記がありません（#677）");
  if (measured && measured !== version) {
    for (const [f, text, needle] of [
      ["README.md", ja, `v${measured}で実パック`],
      ["README.en.md", en, `confirmed on v${measured}`],
      ["index.html", indexHtml, `v${measured}で実パック`],
      ["llms.txt", llms, `v${measured}で実パック`],
    ]) check(text.includes(needle), `${f} の.mcpb実パック主張に実測版数がありません（実測v${measured}・現行v${version}、#677）`);
  }
  // 678 readonlyで出ないツール列挙にキャッシュ消去を含める
  check(readJson("manifest.json").description.includes("キャッシュ消去ツールは出ません"),
    "manifest.json description のreadonly列挙にキャッシュ消去がありません（#678）");
  check((envDesc672.BASE_MCP_READONLY ?? "").includes("cache-clearing"),
    "server.json BASE_MCP_READONLY 説明のreadonly列挙にcache-clearingがありません（#678）");
  check((serverJson.packages?.[0]?.packageArguments?.[0]?.description ?? "").includes("cache-clearing"),
    "server.json packageArguments 説明のreadonly列挙にcache-clearingがありません（#678）");
  check(read("SECURITY.md").includes("キャッシュ消去ツール自体を登録しません"),
    "SECURITY.md のreadonly列挙にキャッシュ消去がありません（#678）");
  check(en.includes("or the cache-clearing tool are registered"),
    "README.en.md のreadonly列挙にcache-clearingがありません（#678）");
  check(read("docs/mcpb-and-mock.md").includes("キャッシュ消去ツールは出ません"),
    "docs/mcpb-and-mock.md のreadonly列挙にキャッシュ消去がありません（#678）");
  // 679 読み取り既定表現の是正（英語見出し）
  check(!en.includes("**Read-only by default**") && en.includes("**Writes off by default (read-only setup recommended)**"),
    "README.en.md 見出しが実態より強い「Read-only by default」のままです（#679）");
  // 680 監査ログ例にprofile
  check(read("docs/design-dangerous-ops.md").includes('"profile":"default"'),
    "docs/design-dangerous-ops.md 監査ログ例にprofileがありません（#680）");
  // 715 meta/og/twitter・manifest/server説明のツール件数照合
  for (const m of indexHtml.matchAll(/<meta (?:name="description"|property="og:description"|name="twitter:description") content="([^"]*)"/g))
    check(m[1].includes(`${toolCount}ツール`), `index.html meta descriptionのツール件数が${toolCount}と一致しません（#715）: ${m[1]}`);
  check(readJson("manifest.json").description.includes(`${readonlyCount}件のみ`),
    `manifest.json descriptionのreadonly件数が実数${readonlyCount}件と一致しません（#715/#788）`);
  check((serverJson.packages?.[0]?.packageArguments?.[0]?.description ?? "").includes(`${readonlyCount} of ${toolCount} tools`),
    `server.json packageArguments説明のreadonly件数が実数（${readonlyCount} of ${toolCount}）と一致しません（#715/#788）`);
  // 判定114: 英語表記だけでなく日本語「N件中M件」も実数と照合する
  check((serverJson.packages?.[0]?.packageArguments?.[0]?.description ?? "").includes(`${toolCount}件中${readonlyCount}件`),
    `server.json packageArguments説明のreadonly件数（日本語）が実数（${toolCount}件中${readonlyCount}件）と一致しません（判定114）`);
  // 716 docs索引のルート文書案内
  for (const n of ["CHANGELOG.md","README.en.md","server.json","manifest.json"])
    check(read("docs/README.md").includes(n), `docs/README.md 索引に${n}がありません（#716）`);
  // 判定56配布・文書監査: 対応アプリ名は導入手順・FAQ側のみ（冒頭訴求に出さない）
  for (const [f, text] of [["README.md", ja], ["README.en.md", en]]) {
    const hero = text.split(/## (?:AIに渡す用リンク|Hand this to an AI)/)[0];
    check(!/Claude|Cursor|VS Code|Codex|Gemini|Cline|Windsurf/.test(hero),
      `${f} 冒頭訴求に対応アプリ名があります（導入手順・FAQ側へ）`);
  }
  check(!en.includes("paste one config block"), "README.en.md 冒頭の導入表現が実態（生成・マージ・バックアップ）より単純化されています");
  // default=例外の欠落防止（Q8・SECURITY・webhook受信）
  check((read("docs/setup-guide.md").match(/default=<店舗別トークンの環境変数名>/g) ?? []).length >= 2,
    "docs/setup-guide.md のQ8等にdefault=例外の明記がありません");
  check(read("SECURITY.md").includes("default=<店舗別トークンの環境変数名>"),
    "SECURITY.md にdefault=例外の明記がありません");
  check(read("docs/webhook-receiver.md").includes("default=<店舗別トークンの環境変数名>"),
    "docs/webhook-receiver.md にdefault=例外の明記がありません");
  check(read("SECURITY.md").includes("base-mcp-jp@<設定の版数> --version"),
    "SECURITY.md の版数確認が版数固定の案内になっていません");
  // 定期レポート対象はdefaultプロファイル（default=定義時はその店舗）
  check(ja.includes("defaultプロファイルの1店舗のみ") && llms.includes("defaultプロファイルの1店舗のみ")
    && en.includes("default-profile shop"),
    "定期レポートの対象表記がdefaultプロファイルになっていません");
  // CONTRIBUTINGのserver.json宣言説明は最小集合と一致させる
  check(!read("CONTRIBUTING.md").includes("例示として宣言しています")
    && read("CONTRIBUTING.md").includes("最小集合だけを宣言"),
    "CONTRIBUTING.md のserver.json環境変数宣言の説明が実物（最小集合）と一致しません");
  check(read("docs/README.md").includes("../README.md"), "docs/README.md 索引に日本語READMEがありません");
  check(read(".github/workflows/ci.yml").includes("check-pack")
    && read("scripts/check-pack.mjs").includes('"LICENSE"'),
    "CI tarball同梱物アサート（check-pack、README.en.md/LICENSE必須）がありません");
}

// 判定57配布・文書候補787-798の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const contrib = read("CONTRIBUTING.md");
  // 787 旧版数・旧ツール数の残存禁止（includesだけでなく全出現を照合）
  // 例外は明示のみ: .mcpb実測版数（docs/mcpb-and-mock.mdの実測表記から導出）と
  // docs/api-coverage.md の追加版数履歴（v0.0.5/v0.0.6）。CHANGELOGは履歴のため対象外。
  const measuredVer = read("docs/mcpb-and-mock.md").match(/実測（v(\d+\.\d+\.\d+)/)?.[1];
  // #872 実API実測の時期表記（docs/verification-log.md が正本）も履歴例外
  const measuredApiVer = read("docs/verification-log.md").match(/（v(\d+\.\d+\.\d+)時点/)?.[1];
  const versionAllow = {
    "README.md": [measuredVer, measuredApiVer], "README.en.md": [measuredVer, measuredApiVer],
    "index.html": [measuredVer, measuredApiVer],
    "llms.txt": [measuredVer, measuredApiVer], "docs/mcpb-and-mock.md": [measuredVer],
    "docs/api-coverage.md": ["0.0.5", "0.0.6"],
    "docs/verification-log.md": [measuredApiVer],
  };
  const scanFiles = ["README.md", "README.en.md", "index.html", "llms.txt", "CONTRIBUTING.md",
    "SECURITY.md", "SUPPORT.md", "package.json", "server.json", "manifest.json",
    ".github/ISSUE_TEMPLATE/bug_report.yml", ".github/ISSUE_TEMPLATE/question.yml", ".github/PULL_REQUEST_TEMPLATE.md",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`),
    "docs/examples/github-actions-daily-report.yml"];
  /** @type {[RegExp, number, string][]} */
  const totalPatterns = [
    [/全(\d+)ツール/g, toolCount, "ツール総数"], [/(\d+)ツール全件/g, toolCount, "ツール総数"],
    [/(?<![\d全])(\d+)ツール(?=[＋、。）・])/g, toolCount, "ツール総数"],
    [/all (\d+) tools/g, toolCount, "tool total"], [/(\d+) tools(?: \+| in total| break down)/g, toolCount, "tool total"],
    [/With (\d+) tools/g, toolCount, "tool total"],
    [/読み取りツール(\d+)件のみ/g, readonlyCount, "readonly件数"],
    [/Prompts ?(?:最大|全)(\d+)件/g, promptCount, "Prompts件数"],
    [/Resources ?(?:最大|全)(\d+)件/g, resourceCount, "Resources件数"],
    [/up to (\d+) prompts/g, promptCount, "prompts count"],
    [/up to (\d+) resources/g, resourceCount, "resources count"],
  ];
  for (const f of scanFiles) {
    const text = read(f);
    for (const m of text.matchAll(/(?<![\d.])0\.0\.\d+/g)) {
      check(m[0] === version || (versionAllow[f] ?? []).includes(m[0]),
        `${f} に旧版数 ${m[0]} が残っています（現行${version}、例外は実測版数・履歴表記のみ）`);
    }
    for (const [re, expected, label] of totalPatterns) {
      for (const m of text.matchAll(re)) {
        check(Number(m[1]) === expected, `${f} の${label} ${m[1]} が実数${expected}と一致しません（旧件数の残存）`);
      }
    }
    for (const m of text.matchAll(/(\d+) of (\d+) tools/g)) {
      check(Number(m[1]) === readonlyCount && Number(m[2]) === toolCount,
        `${f} のreadonly件数表記 ${m[0]} が実数（${readonlyCount} of ${toolCount}）と一致しません`);
    }
  }
  check(llms.includes(`Prompts ${promptCount}・Resources ${resourceCount}＋テンプレート${templateCount}`),
    "llms.txt のPrompts/Resources件数が実数と一致しません（#788）");
  // 789 更新箇所リスト補完＋機械照合（sitemap lastmod形式・画像寸法）
  for (const needle of ["sitemap.xml", "og-image.png", "docs/api-coverage.md", "index.html の meta",
                        "package.json / server.json / manifest.json"]) {
    check(contrib.includes(needle), `CONTRIBUTING.md 更新箇所リストに ${needle} がありません（#789）`);
  }
  const prTemplate = read(".github/PULL_REQUEST_TEMPLATE.md");
  for (const needle of ["sitemap.xml", "og-image.png", "docs/api-coverage.md", "verify:distribution"]) {
    check(prTemplate.includes(needle), `PRテンプレートに ${needle} の確認項目がありません（#789/#790）`);
  }
  const sitemap = read("sitemap.xml");
  const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
  check(lastmods.length >= 2, "sitemap.xml にlastmodがそろっていません（#789）");
  for (const d of lastmods) {
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    check(Boolean(m) && !Number.isNaN(Date.parse(d)) &&
      new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d,
      `sitemap.xml lastmod ${d} が実在するYYYY-MM-DD形式ではありません（#789）`);
  }
  const pngSize = (f) => {
    // 判定73: 欠落・切り詰め・署名/IHDR不正でも例外で落とさず、
    // 寸法不明（0x0）として通常のcheckエラーにする。
    let b;
    try { b = readFileSync(join(root, f)); } catch { return [0, 0]; }
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (b.length < 24 || signature.some((byte, i) => b[i] !== byte)
        || b.subarray(12, 16).toString() !== "IHDR") return [0, 0];
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  check(pngSize("icon.png").join("x") === "512x512", `icon.png 寸法が512x512ではありません（実測${pngSize("icon.png").join("x")}、#789）`);
  check(pngSize("og-image.png").join("x") === "1200x630", `og-image.png 寸法が1200x630ではありません（実測${pngSize("og-image.png").join("x")}、#789）`);
  // 判定76: 寸法だけでは切り詰め・CRC破損・IDAT欠落のPNGが合格する。
  // 全チャンクの境界・CRC・IDAT有無・IEND終端まで照合する。
  const pngStructureOk = (f) => {
    let b;
    try { b = readFileSync(join(root, f)); } catch { return false; }
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    const crc32 = (buf) => {
      let crc = -1;
      for (const byte of buf) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
      return (crc ^ -1) >>> 0;
    };
    if (b.length < 8 || [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].some((byte, i) => b[i] !== byte))
      return false;
    // 判定77 #1638: IHDR重複・bit depth/color type妥当性・PLTE必須・
    // IDATのzlib展開と走査線長まで照合する（check-server-jsonと同水準）。
    let off = 8, seenIdat = false, first = true;
    let ihdrCount = 0, plteCount = 0, plteLen = 0, ihdr = null;
    let idatEnded = false; // 判定78: IDAT連続性
    const idatParts = [];
    while (off < b.length) {
      if (off + 12 > b.length) return false;
      const len = b.readUInt32BE(off);
      const type = b.toString("ascii", off + 4, off + 8);
      if (!/^[A-Za-z]{4}$/.test(type) || off + 12 + len > b.length
          || crc32(b.subarray(off + 4, off + 8 + len)) !== b.readUInt32BE(off + 8 + len))
        return false;
      if (first && (type !== "IHDR" || len !== 13)) return false;
      if (type === "IHDR") {
        ihdrCount++;
        if (len !== 13 || ihdrCount > 1) return false;
        ihdr = { width: b.readUInt32BE(off + 8), height: b.readUInt32BE(off + 12),
          bitDepth: b[off + 16], colorType: b[off + 17],
          compression: b[off + 18], filter: b[off + 19], interlace: b[off + 20] };
      }
      if (type === "PLTE") {
        plteCount++; plteLen = len;
        if (seenIdat || plteCount > 1 || len === 0 || len % 3 !== 0 || len > 768)
          return false;
      }
      // 判定78: 未知必須チャンク拒否・IDAT連続性（check-server-jsonと同判定）
      if (/^[A-Z]/.test(type)
          && !["IHDR", "PLTE", "IDAT", "IEND"].includes(type)) return false;
      if (type === "IDAT") {
        if (idatEnded) return false;
        seenIdat = true; idatParts.push(b.subarray(off + 8, off + 8 + len));
      } else if (seenIdat && type !== "IEND") idatEnded = true;
      first = false;
      off += 12 + len;
      if (type === "IEND") {
        if (!(seenIdat && len === 0 && off === b.length && ihdr)) return false;
        const validDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8],
          4: [8, 16], 6: [8, 16] };
        const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
        if (!(ihdr.width > 0 && ihdr.height > 0
            && (validDepths[ihdr.colorType] ?? []).includes(ihdr.bitDepth)
            && ihdr.compression === 0 && ihdr.filter === 0
            && (ihdr.interlace === 0 || ihdr.interlace === 1)
            && (ihdr.colorType !== 3
              || (plteCount === 1 && plteLen / 3 <= 2 ** ihdr.bitDepth))
            && !((ihdr.colorType === 0 || ihdr.colorType === 4) && plteCount > 0)))
          return false;
        try {
          const raw = inflateSync(Buffer.concat(idatParts),
            /** @type {any} */ ({ maxBuffer: 256 * 1024 * 1024 }));
          const passes = ihdr.interlace === 1
            ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
               [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
            : [[0, 0, 1, 1]];
          let expected = 0; const rowStarts = [];
          for (const [x0, y0, dx, dy] of passes) {
            const pw = Math.ceil((ihdr.width - x0) / dx);
            const ph = Math.ceil((ihdr.height - y0) / dy);
            if (pw <= 0 || ph <= 0) continue;
            const rowBytes = Math.ceil(pw * channels[ihdr.colorType] * ihdr.bitDepth / 8);
            for (let y = 0; y < ph; y++) rowStarts.push(expected + y * (1 + rowBytes));
            expected += ph * (1 + rowBytes);
          }
          return raw.length === expected && rowStarts.every((pos) => raw[pos] <= 4);
        } catch { return false; }
      }
    }
    return false;
  };
  for (const f of ["icon.png", "og-image.png"])
    check(pngStructureOk(f), `${f} がPNGとして壊れています（チャンク境界・CRC・IHDR重複・bit depth/color type・PLTE・IDAT展開と走査線長・IEND終端。判定76/77）`);
  check(indexHtml.includes('og:image:width" content="1200"') && indexHtml.includes('og:image:height" content="630"'),
    "index.html og:image寸法メタがog-image.png実寸（1200x630）と一致しません（#789）");
  // 790/871 verify:distribution は3点のみでCIと同等ではない（主張を実態へ）
  const scripts = pkg.scripts ?? {};
  check((scripts["verify:distribution"] ?? "").includes("check-server-json")
    && scripts["verify:distribution"].includes("check-pack")
    && scripts["verify:distribution"].includes("pack:mcpb"),
    "package.json verify:distribution にserver.json検証・tarballアサート・.mcpb実パックがそろっていません（#790）");
  check((scripts.prepublishOnly ?? "").includes("verify:distribution:prebuilt")
    && scripts.prepublishOnly.includes("check-docs") && scripts.prepublishOnly.includes("test:prebuilt"),
    "package.json prepublishOnly に build・test:prebuilt・check-docs・verify:distribution:prebuilt がそろっていません（#790/#1096）");
  check(contrib.includes("verify:distribution") && contrib.includes("prepublishOnly"),
    "CONTRIBUTING.md 検証手順にverify:distribution/prepublishOnlyがありません（#790）");
  check(!contrib.includes("CIのdistributionジョブと同等です") && !contrib.includes("CIより弱くなりません")
    && contrib.includes("verify:distribution` はCIのdistributionジョブと同等ではありません")
    && contrib.includes("--print-config") && contrib.includes("integration-testの導線確認")
    && contrib.includes("Node 20") && contrib.includes("CIの全ジョブ合格"),
    "CONTRIBUTING.md が verify:distribution／prepublishOnly とCIの差（daily-report・print-config・integration・Node 20）を明記していません（#871）");
  // 791 同梱物検証の強化が戻っていないこと
  const checkPack = read("scripts/check-pack.mjs");
  check(checkPack.includes("許可リスト外") && checkPack.includes("credentials") && checkPack.includes("jsonl"),
    "scripts/check-pack.mjs の余分混入・秘密ファイル検査がありません（#791）");
  const packMcpb = read("scripts/pack-mcpb.mjs");
  for (const needle of ['"README.md", "README.en.md", "LICENSE"', '"SECURITY.md", "SUPPORT.md", "CHANGELOG.md"',
                        "credentials", "jsonl", "許可リスト外", "複写元"]) {
    check(packMcpb.includes(needle), `scripts/pack-mcpb.mjs 同梱物検証に ${needle} がありません（#791）`);
  }
  // 792 未宣言env前提の説明には手動追加案内
  {
    const declared = new Set(serverEnv);
    const texts = [...(serverJson.packages?.[0]?.environmentVariables ?? []).map((e) => e.description ?? ""),
      ...(serverJson.packages?.[0]?.packageArguments ?? []).map((a) => a.description ?? "")];
    for (const text of texts) {
      for (const m of text.matchAll(/\b(BASE_(?:MCP|ACCESS|API)_[A-Z][A-Z0-9_]*)\b/g)) {
        if (declared.has(m[1])) continue;
        check(/not declared/.test(text) && /manually/.test(text),
          `server.json 説明が未宣言の ${m[1]} に触れていますが手動追加案内がありません（#792）`);
      }
    }
  }
  // 793 .mcpb導入面のNode要件
  const manifest = readJson("manifest.json");
  check(manifest.compatibility?.runtimes?.node === ">=20",
    "manifest.json compatibility.runtimes.node（>=20）がありません（#793）");
  check(manifest.description.includes("Node.js 20以上"),
    "manifest.json descriptionにNode.js 20以上の明記がありません（#793）");
  const mcpbDoc = read("docs/mcpb-and-mock.md");
  check(mcpbDoc.includes("Node.js 20以上") && mcpbDoc.includes("開発用 Node.js 22.12以上"),
    "docs/mcpb-and-mock.md に実行時Node 20以上／開発用Node 22.12以上の明記がありません（#793）");
  // 794 index FAQ構造化データと本文の一致
  {
    const faqLd = [...indexHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
      .find((x) => x?.["@type"] === "FAQPage");
    const answer = (q) => (faqLd?.mainEntity ?? []).find((e) => e.name === q)?.acceptedAnswer?.text ?? "";
    const multi = answer("多店舗でも使えますか？");
    for (const needle of ["読み取り専用設定でも可", "二重に数えます", "プロファイル切替は読み取り専用設定では出ません"]) {
      check(multi.includes(needle) && indexHtml.includes(needle),
        `index.html 多店舗FAQ（JSON-LD/本文）に ${needle} がそろっていません（#794）`);
    }
    const notify = answer("通知はできますか？");
    for (const needle of ["confirm: true と dry_run: false の両方が必要です", "メンションは無効化", "通知先URL自体が秘密情報"]) {
      check(notify.includes(needle) && indexHtml.includes(needle),
        `index.html 通知FAQ（JSON-LD/本文）に ${needle} がそろっていません（#794）`);
    }
    check(indexHtml.includes("Node.js 20以上と設定ファイルの編集"),
      "index.html FAQ本文のNode.jsに版数（20以上）がありません（#794）");
  }
  // 795 README.en 日本語文書リンクには (Japanese) 明示
  for (const m of en.matchAll(/\]\((?:https:\/\/github\.com\/5himq\/base-mcp-jp\/blob\/main\/)?((?:docs\/[a-z-]+\.md|CHANGELOG\.md|CONTRIBUTING\.md|SECURITY\.md|SUPPORT\.md))\)([^\n]*)/g)) { // 判定72 相対化した同梱文書リンクも対象
    check(m[2].includes("Japanese"), `README.en.md の日本語文書リンク ${m[1]} に (Japanese) 明示がありません（#795）`);
  }
  // 796 api-coverage 引用ブロック崩れ・履歴見出し
  const apiCov = read("docs/api-coverage.md");
  check(/管理画面でも状態を確認してください。\n\nv0\.0\.6で/.test(apiCov),
    "docs/api-coverage.md 非公式警告引用の直後に空行がありません（本文が引用に取り込まれます、#796）");
  check(apiCov.includes("履歴表記") && apiCov.includes("現行版でも全て実装済み"),
    "docs/api-coverage.md 旧版見出しが履歴表記である旨がありません（#796）");
  // 798 .nvmrc下限固定＋CONTRIBUTING案内
  check(read(".nvmrc").trim() === "22.12.0", ".nvmrc が開発用下限22.12.0に固定されていません（#798）");
  check(contrib.includes(".nvmrc") && contrib.includes("devEngines"),
    "CONTRIBUTING.md に.nvmrc/devEnginesの案内がありません（#798）");
  check((pkg.devEngines?.runtime?.version ?? "").includes(">=22.12"),
    "package.json devEngines下限が22.12ではありません（#798）");
}


// 判定58配布・文書候補の再発防止（カテゴリ内訳・総数表記・.mcpbignore同期・各文書是正）
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md"), toolsDoc = read("docs/tools.md");

  // カテゴリ内訳: docs/tools.md の見出し件数・各節の表行数・README日英の内訳を実数照合
  const sections = [...toolsDoc.matchAll(/^## (.+?)（(\d+)件）$/gm)]
    .map((m) => ({ title: m[1], count: Number(m[2]), index: m.index }));
  check(sections.length === 10, `docs/tools.md カテゴリ見出しが10件ではありません（実測${sections.length}件）`);
  check(sections.reduce((a, s) => a + s.count, 0) === toolCount,
    `docs/tools.md カテゴリ内訳の合計がツール総数${toolCount}と一致しません（${sections.map((s) => s.count).join("+")}）`);
  sections.forEach((s, i) => {
    const end = i + 1 < sections.length ? sections[i + 1].index
      : (toolsDoc.indexOf("\n## Prompts", s.index) > -1 ? toolsDoc.indexOf("\n## Prompts", s.index) : toolsDoc.length);
    const body = toolsDoc.slice(s.index, end);
    const rows = [...body.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]);
    check(rows.length === s.count,
      `docs/tools.md「${s.title}」見出し${s.count}件に対し表の行数が${rows.length}件です`);
    for (const name of rows) check(tools.includes(name), `docs/tools.md「${s.title}」の ${name} が実在ツールではありません`);
  });
  // 判定76: 行数と実在確認だけでは、重複行で欠けたツール名が本文中の
  // 部分一致（delete_item_image 内の delete_item 等）で隠れて合格した。
  // 表の行集合が実ツール集合と完全一致することまで照合する。
  {
    const allRows = sections.flatMap((s, i) => {
      const end = i + 1 < sections.length ? sections[i + 1].index
        : (toolsDoc.indexOf("\n## Prompts", s.index) > -1 ? toolsDoc.indexOf("\n## Prompts", s.index) : toolsDoc.length);
      return [...toolsDoc.slice(s.index, end).matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]);
    });
    check(JSON.stringify([...allRows].sort()) === JSON.stringify(tools),
      `docs/tools.md の表行集合が実ツール集合と完全一致しません（重複・欠落。判定76）`);
  }
  const catCounts = sections.map((s) => s.count);
  const jaBreak = ja.match(new RegExp(`${toolCount}件の内訳は、([^。]+)です。`))?.[1] ?? "";
  const jaNums = [...jaBreak.matchAll(/(\d+)(?=・|$)/g)].map((m) => Number(m[1]));
  check(JSON.stringify(jaNums) === JSON.stringify(catCounts),
    `README.md カテゴリ内訳 ${jaNums.join("/")} が docs/tools.md 実数 ${catCounts.join("/")} と一致しません`);
  const enBreak = en.match(new RegExp(`The ${toolCount} tools break down as: ([^.]+)\\.`))?.[1] ?? "";
  const enNums = [...enBreak.matchAll(/ (\d+)(?=,|$)/g)].map((m) => Number(m[1]));
  check(JSON.stringify(enNums) === JSON.stringify(catCounts),
    `README.en.md category breakdown ${enNums.join("/")} が docs/tools.md 実数 ${catCounts.join("/")} と一致しません`);

  // 一部総数表記の全出現照合（内訳・FAQ・英語の単語数詞など、従来パターンの漏れ）
  const scan58 = ["README.md", "README.en.md", "index.html", "llms.txt", "CONTRIBUTING.md",
    "SECURITY.md", "SUPPORT.md", "package.json", "server.json", "manifest.json",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`)];
  const wordNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  for (const f of scan58) {
    const text = read(f);
    for (const [re, expected, label] of /** @type {[RegExp, number, string][]} */ ([
      [/(\d+)件の内訳/g, toolCount, "内訳の総数"],
      [/ツールが(\d+)件も/g, toolCount, "FAQのツール総数"],
      [/If (\d+) tools/g, toolCount, "tool total (If)"],
      [/The (\d+) tools break down/g, toolCount, "tool total (break down)"],
      [/全ツール一覧（(\d+)ツール）/g, toolCount, "ツール総数（見出し）"],
      [/Prompts（最大(\d+)件）/g, promptCount, "Prompts件数（見出し）"],
      [/Resources（最大(\d+)件/g, resourceCount, "Resources件数（見出し）"],
    ])) for (const m of text.matchAll(re))
      check(Number(m[1]) === expected, `${f} の${label} ${m[1]} が実数${expected}と一致しません`);
    for (const m of text.matchAll(/\b[Uu]p to (one|two|three|four|five|six|seven|eight|nine|ten) (prompts|resources)\b/g)) {
      const expected = m[2] === "prompts" ? promptCount : resourceCount;
      check(wordNum[m[1]] === expected, `${f} の "${m[0]}" が実数${expected}と一致しません（単語数詞の旧件数）`);
    }
    for (const m of text.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten) ready-made (prompts|resources)\b/g)) {
      const expected = m[2] === "prompts" ? promptCount : resourceCount;
      check(wordNum[m[1]] === expected, `${f} の "${m[0]}" が実数${expected}と一致しません（単語数詞の旧件数）`);
    }
  }

  // .mcpbignore と staging許可リストの同期（ルート実物・scripts配下を動的に照合）
  {
    const stagingAllow = ["manifest.json", "package.json", "README.md", "README.en.md", "LICENSE",
      "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt", "icon.png", "dist", "node_modules"];
    const ignoreLines = read(".mcpbignore").split(/\r?\n/).map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    // 判定73: .env.* / credentials* / *.env.* のようなglobも正しく
    // 照合する。従来は末尾一致しか見ず、.env.local 等が実在すると
    // 除外済みでも「除外がありません」と誤判定していた。
    const globToRegExp = (pat) => new RegExp("^"
      + pat.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("[^/]*") + "$");
    const ignored = (path) => ignoreLines.some((pat) => {
      if (pat.endsWith("/"))
        return path === pat.slice(0, -1) || path.startsWith(pat)
          || globToRegExp(pat.slice(0, -1)).test(path.split("/")[0]);
      const re = globToRegExp(pat);
      // スラッシュを含まないパターンは任意階層のbasenameにも一致する
      return re.test(path) || (!pat.includes("/") && re.test(path.split("/").at(-1)));
    });
    for (const entry of readdirSync(root)) {
      if (stagingAllow.includes(entry) || entry === "scripts" || entry === ".git") continue;
      check(ignored(entry) || ignored(`${entry}/`),
        `.mcpbignore に staging許可リスト外の ${entry} の除外がありません（許可リストと同期してください）`);
    }
    for (const f of readdirSync(join(root, "scripts"))) {
      if (f === "daily-report.mjs") continue;
      check(ignoreLines.includes(`scripts/${f}`),
        `.mcpbignore に scripts/${f} の除外がありません（同梱は daily-report.mjs のみ）`);
    }
    for (const entry of stagingAllow) {
      if (entry === "node_modules") continue; // 本番依存は同梱対象（.package-lock.json のみ除外）
      check(!ignored(entry) && !ignored(`${entry}/`),
        `.mcpbignore が staging許可リストの ${entry} を除外しています`);
    }
    check(!ignoreLines.includes("scripts/daily-report.mjs"),
      ".mcpbignore が同梱対象 scripts/daily-report.mjs を除外しています");
    check(read("scripts/pack-mcpb.mjs").includes('"scripts/daily-report.mjs"'),
      "scripts/pack-mcpb.mjs staging許可リストに scripts/daily-report.mjs がありません");
  }

  // 同梱物・宣言最小化の機械強制が戻っていないこと
  const checkPack58 = read("scripts/check-pack.mjs");
  check(checkPack58.includes("EXPECTED_FILES") && checkPack58.includes("distFiles")
    && !checkPack58.includes("path.startsWith(`${entry}/`)"),
    "scripts/check-pack.mjs が明示許可集合（EXPECTED_FILES/dist明示集合）になっていません（files自己参照・dist無条件許可の禁止）");
  const packMcpb58 = read("scripts/pack-mcpb.mjs");
  check(packMcpb58.includes("distFiles") && packMcpb58.includes("prodPackages")
    && !packMcpb58.includes('bad.startsWith("dist/")'),
    "scripts/pack-mcpb.mjs が明示許可集合（dist明示集合・本番依存集合）になっていません（dist無条件許可の禁止）");
  const checkServer58 = read("scripts/check-server-json.mjs");
  for (const needle of ["EXPECTED_ENV", "user_config は base_access_token 1件ちょうど",
                        "packageArguments は --readonly 1件ちょうど", "有効化フラグ"])
    check(checkServer58.includes(needle),
      `scripts/check-server-json.mjs に宣言最小化の機械強制（${needle}）がありません`);

  // 版数確認・doctor の版固定案内（llms旧方式の禁止、日英/SUPPORT/llms）
  check(!llms.includes("`--version` とCHANGELOGで確認させる"),
    "llms.txt 版数確認が旧方式（版数なし --version）に戻っています（固定版で確認）");
  for (const [f, text, needle] of [
    ["llms.txt", llms, "base-mcp-jp@<設定の版数> --version"],
    ["llms.txt", llms, "base-mcp-jp@<設定の版数> --doctor"],
    ["README.md", ja, "base-mcp-jp@<設定の版数> --doctor"],
    ["README.en.md", en, "base-mcp-jp@<configured-version> --doctor"],
    ["SUPPORT.md", read("SUPPORT.md"), "base-mcp-jp@<設定の版数> --doctor"],
  ]) check(text.includes(needle), `${f} に版固定利用者向けの固定版実行案内（${needle}）がありません`);

  // recipes C-1/C-2: notify は readonly では登録されない
  const recipes58 = read("docs/recipes.md");
  check((recipes58.match(/--readonly` では登録されません/g) ?? []).length >= 3,
    "docs/recipes.md C-1/C-2 に notify が --readonly では登録されない旨がありません");
  // webhook secret 必須
  const webhook58 = read("docs/webhook-receiver.md");
  check(webhook58.includes("BASE_MCP_WEBHOOK_SECRET` も必須") && webhook58.includes("未設定・空の場合は無認証で起動せず")
    && !webhook58.includes("強く推奨") && !webhook58.includes("設定時は HMAC"),
    "docs/webhook-receiver.md が secret必須（未設定・空は起動しない）に是正されていません");
  // setup-guide clone経路 --readonly・開発Node要件・単発排他
  check(setup.includes('"/絶対パス/dist/index.js", "--readonly"') && setup.includes("開発用Node.js（22.12以上"),
    "docs/setup-guide.md clone経路に --readonly／開発用Node要件がありません");
  check(setup.includes("単発モードの排他") && setup.includes("単発モード同士の併用はエラー"),
    "docs/setup-guide.md CLI一覧に単発モード排他条件がありません");
  check(read("src/index.ts").includes("単発モード（1つだけ指定"),
    "src/index.ts --help 使い方行に単発モード排他の明示がありません");
  // mcpb clone/npm ci 前提
  const mcpb58 = read("docs/mcpb-and-mock.md");
  check(mcpb58.includes("git clone https://github.com/5himq/base-mcp-jp.git") && mcpb58.includes("npm ci"),
    "docs/mcpb-and-mock.md に clone／npm ci 前提がありません");
  // security-scheduler 起動方法・トークン前提・readonly併用形
  const secSched58 = read("docs/security-scheduler.md");
  for (const needle of ["--scheduler=/絶対パス/schedule.json", "BASE_MCP_SCHEDULE_FILE",
                        "既定トークン（`BASE_ACCESS_TOKEN`", "`--readonly` と併用できます"])
    check(secSched58.includes(needle), `docs/security-scheduler.md に起動方法・前提（${needle}）がありません`);
  // scheduled-report cron shebang・実行権限
  const schedRep58 = read("docs/scheduled-report.md");
  check(schedRep58.includes("#!/bin/sh") && schedRep58.includes("chmod 700") && schedRep58.includes("実行権限"),
    "docs/scheduled-report.md cronスクリプトに shebang＋実行権限の案内がありません");
  // design-dangerous-ops 監査ログ2行（intent＋結果）
  const danger58 = read("docs/design-dangerous-ops.md");
  check(danger58.includes("計2行JSON") && danger58.includes('"result":"intent"')
    && !danger58.includes("結果によらず1行JSON"),
    "docs/design-dangerous-ops.md 監査ログが2行（intent＋結果）に是正されていません");
  // CHANGELOG 0.0.21 件数是正（108+6=114）
  const changelog58 = read("CHANGELOG.md");
  const sec21 = changelog58.split("## 0.0.21")[1]?.split("\n## ")[0] ?? "";
  check(sec21.includes("計114ツール") && !sec21.includes("計110ツール"),
    "CHANGELOG.md 0.0.21 のツール件数が114に是正されていません");
  // README.en FAQ setup-guideリンク・日英カテゴリID保護
  const enFaq = en.split("## FAQ")[1]?.split("\n## ")[0] ?? "";
  check(enFaq.includes("docs/setup-guide.md"),
    "README.en.md FAQ に setup-guide リンクがありません");
  check(ja.includes("BASE_MCP_PROTECTED_CATEGORY_IDS") && en.includes("BASE_MCP_PROTECTED_CATEGORY_IDS"),
    "README日英にカテゴリID保護（BASE_MCP_PROTECTED_CATEGORY_IDS）の言及がありません");
}



// 判定59配布・文書候補868-879の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const recipes = read("docs/recipes.md"), setup = read("docs/setup-guide.md");
  const security = read("SECURITY.md"), support = read("SUPPORT.md");
  const contrib = read("CONTRIBUTING.md");

  // 868 notify dry_run は Webhook URL 不要・実送信時のみ必須（recipes/README/setup統一）
  for (const [f, text] of [["docs/recipes.md", recipes], ["README.md", ja], ["docs/setup-guide.md", setup]]) {
    check(/が必須なのは実送信のときだけ/.test(text)
      && /dry_run[^\n]*Webhook URL[^\n]*不要|Webhook URL は不要/.test(text),
      `${f} に notify dry_run はWebhook URL不要・実送信時のみ必須の明記がありません（#868）`);
  }
  check(en.includes("does not need a webhook URL") && en.includes("required only for actual sending"),
    "README.en.md に notify dry_run はWebhook URL不要・実送信時のみ必須の明記がありません（#868）");

  // 869 危険操作条件に BASE_MCP_ENABLE_WRITE=1 を入口文書全てに明記
  // （危険操作の文そのものに含まれることを照合し、別箇所の言及で代替しない）
  for (const [f, text, re] of /** @type {[string, string, RegExp][]} */ ([
    ["README.md", ja, /危険操作は既定無効[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*グループ別フラグ/],
    ["README.en.md", en, /Dangerous operations disabled by default[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*per-group flag/],
    ["llms.txt", llms, /危険操作12件[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*グループ別フラグ/],
    ["SECURITY.md", security, /危険操作）[は、\s]*`BASE_MCP_ENABLE_WRITE=1`[\s\S]{0,80}グループ別/],
    ["index.html", indexHtml, /危険操作は既定で無効で、<code>BASE_MCP_ENABLE_WRITE=1<\/code>[^\n]*グループ別フラグ/],
  ])) check(re.test(text), `${f} の危険操作条件に BASE_MCP_ENABLE_WRITE=1 の明記がありません（#869）`);
  {
    const q7 = setup.split("## Q7.")[1]?.split("\n## ")[0] ?? "";
    check(/危険操作12件[^\n]*BASE_MCP_ENABLE_WRITE=1[^\n]*グループ別フラグ/.test(q7),
      "docs/setup-guide.md Q7 の危険操作条件に BASE_MCP_ENABLE_WRITE=1 の明記がありません（#869）");
  }

  // 870 api-coverage と check-api-spec IMPLEMENTED 集合の完全一致
  {
    const coverage = [...read("docs/api-coverage.md")
      .matchAll(/^- `(GET|POST|PUT|DELETE|PATCH) (\/api\/[^`]+)`/gm)]
      .map((m) => `${m[1]} ${m[2]}`);
    const specSrc = read("scripts/check-api-spec.mjs");
    const implBlock = specSrc.match(/const IMPLEMENTED = \[([\s\S]*?)\];/)?.[1] ?? "";
    const implemented = [...implBlock.matchAll(/"((?:GET|POST|PUT|DELETE|PATCH) \/api\/[^"]+)"/g)]
      .map((m) => m[1]);
    check(coverage.length === new Set(coverage).size,
      `docs/api-coverage.md 実装済みエンドポイントに重複があります（${coverage.length}件、#870）`);
    check(implemented.length === new Set(implemented).size,
      `scripts/check-api-spec.mjs IMPLEMENTED に重複があります（${implemented.length}件、#870）`);
    const onlyCoverage = coverage.filter((e) => !implemented.includes(e));
    const onlyImpl = implemented.filter((e) => !coverage.includes(e));
    check(onlyCoverage.length === 0 && onlyImpl.length === 0,
      `docs/api-coverage.md と check-api-spec IMPLEMENTED が一致しません（coverageのみ: ${onlyCoverage.join(", ") || "なし"} / IMPLEMENTEDのみ: ${onlyImpl.join(", ") || "なし"}、#870）`);
  }

  // 872 実測範囲・未実測・時期を日英/llms/index で横断照合（正本 verification-log）
  // 2026-12-14 全37件実測: 29件実測・注文詳細1件は404形状のみ・注文系書き込み7件は注文なしで未実測。
  {
    const vlog = read("docs/verification-log.md");
    const m = vlog.match(/全(\d+)エンドポイント中(\d+)件/);
    check(Boolean(m), "docs/verification-log.md に実測範囲（全Nエンドポイント中M件）がありません（#872）");
    const total = m?.[1], done = m?.[2];
    check(vlog.includes("2026-12-14")
      && vlog.includes("テスト商品1件・注文0件・カテゴリ0件")
      && vlog.includes("対象なしのため未実測")
      && vlog.includes("404エラー応答形状"),
      "docs/verification-log.md に未実測理由・時期・ショップ条件・部分実測の明記がそろっていません（#872）");
    for (const [f, text] of [["README.md", ja], ["llms.txt", llms], ["index.html", indexHtml]]) {
      const occurrences = [...text.matchAll(/全(\d+)エンドポイント中(\d+)件/g)];
      check(occurrences.length >= (f === "index.html" ? 2 : 1)
        && occurrences.every((o) => o[1] === total && o[2] === done)
        && text.includes("残り7件は注文が無いため未実測") && text.includes("2026-12-14"),
        `${f} の実測数字（全${total}件中${done}件・未実測7件・2026-12-14）が verification-log と一致しません（#872）`);
    }
    check(en.includes(`${done} of ${total} endpoints`)
      && en.includes("other 7 order-write endpoints are not verified") && en.includes("2026-12-14"),
      "README.en.md の実測数字が verification-log と一致しません（#872）");
    check(!indexHtml.includes("読み取り系の一部"),
      "index.html に曖昧な実測表現（読み取り系の一部）が残っています（#872）");
  }

  // 873 cron TZ明記・--days 1 部分日警告（scheduled-report/Actions例）
  {
    const schedRep = read("docs/scheduled-report.md");
    const actions = read("docs/examples/github-actions-daily-report.yml");
    check(schedRep.includes("CRON_TZ=Asia/Tokyo") && schedRep.includes("ローカル時刻で解釈")
      && schedRep.includes("部分日の警告") && schedRep.includes("前日1日分ではありません"),
      "docs/scheduled-report.md にcronのTZ明記／--days 1部分日警告がありません（#873）");
    check(actions.includes("GitHub ActionsのcronはUTC指定") && actions.includes("当日の途中経過"),
      "docs/examples/github-actions-daily-report.yml にUTC明記／--days 1部分日警告がありません（#873）");
  }

  // 874 integration-test: 履歴に残らない渡し方・送信先制限・CONTRIBUTING導線
  {
    const itest = read("scripts/integration-test.mjs");
    check(itest.includes("read -r -s BASE_ACCESS_TOKEN") && !itest.includes("BASE_ACCESS_TOKEN=... node")
      && itest.includes("apiv2.thebase.com") && itest.includes("127.0.0.1")
      && itest.includes("トークンは送信していません") && itest.includes('redirect: "manual"'),
      "scripts/integration-test.mjs に履歴に残らない渡し方／送信先制限（公式ホスト+localhost）がありません（#874）");
    check(contrib.includes("scripts/integration-test.mjs") && contrib.includes("read -r -s BASE_ACCESS_TOKEN")
      && contrib.includes("unset BASE_ACCESS_TOKEN"),
      "CONTRIBUTING.md に integration-test の導線（履歴に残らない渡し方）がありません（#874）");
  }

  // 875 .mcpb daily-report 到達手段の実態化（npm版が正規・取り出し手順具体化）
  {
    const mcpbDoc = read("docs/mcpb-and-mock.md");
    check(mcpbDoc.includes("ホストアプリの中から定期レポートを実行する手段はありません")
      && mcpbDoc.includes(`npx -y --ignore-scripts --package base-mcp-jp@${version} base-mcp-jp-daily-report`)
      && mcpbDoc.includes("unzip -p") && mcpbDoc.includes("scripts/daily-report.mjs")
      && mcpbDoc.includes("user_config` で渡したトークンは取り出したスクリプトへは渡りません"),
      "docs/mcpb-and-mock.md の daily-report 到達手段が実態化されていません（#875）");
  }

  // 876 配布メタデータ横断一致の検査が check-server-json にあること＋実物照合
  {
    const csj = read("scripts/check-server-json.mjs");
    for (const needle of ["配布メタデータの横断一致", "manifest.homepage === pkg.homepage",
      "sj.websiteUrl === pkg.homepage", "manifest.license === pkg.license",
      "manifest.display_name === sj.title", "manifest.support", "sj.icons"])
      check(csj.includes(needle),
        `scripts/check-server-json.mjs に配布メタデータ横断一致の検査（${needle}）がありません（#876）`);
    check(read("LICENSE").startsWith("MIT License") && pkg.license === "MIT",
      "LICENSE と package.json license（MIT）が一致しません（#876）");
    check(pkg.author?.name === "5himq" && indexHtml.includes('name="author" content="5himq"'),
      "index.html author メタが package.json author と一致しません（#876）");
  }

  // 877 ci.yml permissions/timeout/actions固定方針
  {
    const ci = read(".github/workflows/ci.yml");
    check(/^permissions:\n  contents: read$/m.test(ci)
      && (ci.match(/: write\b/g) ?? []).length === 1 && ci.includes("issues: write"),
      ".github/workflows/ci.yml 権限が既定contents:read＋api-spec失敗通知のissues:write1件だけになっていません（#877/#1098）");
    const jobs = [...ci.split(/^jobs:$/m)[1].matchAll(/^  ([\w-]+):$/gm)].map((m) => m[1]);
    const timeouts = [...ci.matchAll(/^    timeout-minutes: (\d+)$/gm)].map((m) => Number(m[1]));
    check(jobs.length >= 4 && timeouts.length === jobs.length && timeouts.every((n) => n > 0 && n <= 60),
      `.github/workflows/ci.yml 全ジョブに timeout-minutes がありません（ジョブ${jobs.length}件／timeout${timeouts.length}件、#877）`);
    const uses = [...ci.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1]);
    check(uses.length > 0 && uses.every((u) => /@v\d+$/.test(u) || /@[0-9a-f]{40}$/.test(u)),
      `.github/workflows/ci.yml actions がメジャータグ／SHA固定になっていません（${uses.join(", ")}、#877）`);
    check(ci.includes("actions の固定方針") && ci.includes("推測で書かない"),
      ".github/workflows/ci.yml に actions 更新運用の明記がありません（#877）");
  }

  // 878 サポート対象バージョン方針（SECURITY/SUPPORT）
  for (const [f, text] of [["SECURITY.md", security], ["SUPPORT.md", support]]) {
    check(text.includes("サポート対象バージョン") && text.includes("最新版にのみ")
      && text.includes("バックポート") && text.includes("base-mcp-jp@<古い版数>"),
      `${f} にサポート対象バージョン方針（修正は最新版のみ・固定利用者の更新案内）がありません（#878）`);
  }

  // 879 スケジューラ初回実行・取りこぼし非補償・間隔起点
  {
    const secSched = read("docs/security-scheduler.md");
    check(secSched.includes("起動直後には実行されません")
      && secSched.includes("取りこぼしは補償されません")
      && secSched.includes("前回実行の完了時刻")
      && secSched.includes("再起動で失われます"),
      "docs/security-scheduler.md に初回実行・取りこぼし非補償・間隔起点の明記がありません（#879）");
  }
}


// 判定60配布・文書候補の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md");

  // 英語README文書案内表に verification-log（日本語README表と同集合）
  const jaDocsTable = ja.split("## ドキュメント案内")[1]?.split("\n## ")[0] ?? "";
  const enDocsTable = en.split("## Documentation")[1]?.split("\n## ")[0] ?? "";
  const jaDocLinks = [...jaDocsTable.matchAll(/blob\/main\/(docs\/[a-z-]+\.md|[A-Z]+\.md)/g)].map((m) => m[1]).sort();
  const enDocLinks = [...enDocsTable.matchAll(/blob\/main\/(docs\/[a-z-]+\.md|[A-Z]+\.md)/g)].map((m) => m[1]).sort();
  check(JSON.stringify(enDocLinks) === JSON.stringify(jaDocLinks),
    `README.en.md Documentation表の文書集合が日本語READMEと一致しません（en: ${enDocLinks.join(", ")} / ja: ${jaDocLinks.join(", ")}）`);

  // setup-guide 定期レポートは版数固定npx形式（PATH前提の単独コマンド名禁止）
  check(setup.includes(`npx -y --ignore-scripts --package base-mcp-jp@${version} base-mcp-jp-daily-report`),
    "docs/setup-guide.md 定期レポートが版数固定npx形式ではありません");
  check(!setup.includes("npm導入時は `base-mcp-jp-daily-report"),
    "docs/setup-guide.md にPATH前提の定期レポート案内が残っています");

  // 真偽系環境変数の値仕様（1/true有効・0/false無効・それ以外は起動エラー）
  check(setup.includes("真偽系環境変数の値") && setup.includes("`1` / `true`（大文字小文字不問）で有効")
    && setup.includes("`0` / `false` で無効") && setup.includes("起動時にエラーで終了します"),
    "docs/setup-guide.md に真偽系環境変数の値仕様（1/true・0/false・不正値は起動エラー）がありません");
  {
    const envTs = read("src/env.ts");
    const boolKeys = [...envTs.match(/BOOLEAN_ENV_KEYS = \[([\s\S]*?)\]/)[1]
      .matchAll(/"(BASE_MCP_[A-Z_]+)"/g)].map((m) => m[1]);
    const boolLine = setup.split("\n").find((l) => l.includes("真偽系環境変数の値")) ?? "";
    for (const key of boolKeys)
      check(boolLine.includes(key), `docs/setup-guide.md 真偽系環境変数の列挙に ${key} がありません（src/env.ts照合）`);
  }

  // 危険操作条件の横断明記（ENABLE_WRITE＋グループ別＋confirm。グループ別だけでは実行されない）
  for (const [f, text, re] of /** @type {[string, string, RegExp][]} */ ([
    ["docs/api-coverage.md", read("docs/api-coverage.md"), /危険操作12件は既定で全て無効で、`BASE_MCP_ENABLE_WRITE=1`[^\n]*グループ別フラグ＋confirm＋対象ID一致確認が必須です（グループ別フラグだけでは実行されません）/],
    ["docs/recipes.md", read("docs/recipes.md"), /`BASE_MCP_ENABLE_WRITE=1`[^\n]*グループ別フラグ＋`confirm: true`＋対象ID一致確認が必要な危険操作です（グループ別フラグだけでは実行されません）/],
    ["CONTRIBUTING.md", read("CONTRIBUTING.md"), /危険操作はそれに加えてグループ別フラグ＋`confirm: true`＋\s*`confirm_target_id` 一致が必須です（グループ別フラグだけでは実行されません）/],
    ["docs/security-scheduler.md", read("docs/security-scheduler.md"), /確認ゲート（`BASE_MCP_ENABLE_WRITE=1`・confirm・\s*対象ID一致・グループフラグ。グループフラグだけでは実行されない）/],
  ])) check(re.test(text), `${f} の危険操作条件に ENABLE_WRITE＋confirm の明記がありません（判定60）`);
  check(read("docs/design-dangerous-ops.md").includes("`confirm_profile` へ現在の"),
    "docs/design-dangerous-ops.md に confirm_profile（プロファイル定義時の明示一致）の明記がありません");
  {
    const q7 = setup.split("## Q7.")[1]?.split("\n## ")[0] ?? "";
    check(/`confirm: true` と対象IDの明示一致確認（`confirm_target_id`）が必要です（グループ別フラグだけでは実行されません）/.test(q7),
      "docs/setup-guide.md Q7 危険操作条件に confirm の明記がありません（判定60）");
  }

  // scheduled-report cron の npx PATH前提
  const schedRep = read("docs/scheduled-report.md");
  check(schedRep.includes("`npx`（Node.js）自体はcronのPATHで見つかる必要があります")
    && schedRep.includes("command -v npx") && schedRep.includes("絶対パスに書き換えてください"),
    "docs/scheduled-report.md cron例に npx のPATH前提（確認・絶対パス化）がありません");

  // mcpb-and-mock: モックの通知実送信拒否・監査ログ不記録
  const mcpbDoc = read("docs/mcpb-and-mock.md");
  check(mcpbDoc.includes("実Webhookへは送信しません") && mcpbDoc.includes("モックの危険操作は実監査ログにも記録されません"),
    "docs/mcpb-and-mock.md にモックの通知実送信拒否／監査ログ不記録の明記がありません");

  // webhook-receiver 既定ポート
  check(read("docs/webhook-receiver.md").includes("既定ポートは8787です"),
    "docs/webhook-receiver.md に --webhook-port 既定値（8787）の明記がありません");

  // index FAQ構造化データ検証回答は本文と同じショップ条件を含む
  {
    const faqLd = [...indexHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
      .find((x) => x?.["@type"] === "FAQPage");
    const verify = (faqLd?.mainEntity ?? []).find((e) => e.name === "どこまで検証されていますか？")?.acceptedAnswer?.text ?? "";
    check(verify.includes("テスト商品1件・注文0件・カテゴリ0件の検証用ショップに対して"),
      "index.html 検証FAQ（JSON-LD）に本文と同じショップ条件がありません（判定60）");
  }

  // llms.txt プロファイル別 Prompts/Resources 件数の実数照合（手書き件数の陳腐化防止）
  {
    const common = [...profileTs.match(/const COMMON = \[(.*?)\]/s)[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
    const profileSet = (name) => {
      if (name === "all" || name === "readonly") return new Set(tools);
      const body = profileTs.match(new RegExp(`${name}: \\[([\\s\\S]*?)\\n  \\]`))[1];
      return new Set([...common, ...[...body.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1])]);
    };
    const prompts = [...serverTs.matchAll(/promptIf\("([a-z0-9_]+)",\[([^\]]*)\]/g)]
      .map((m) => ({ name: m[1], tools: [...m[2].matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1]) }));
    const resourceTool = Object.fromEntries(
      [...serverTs.match(/RESOURCE_TOOL[^=]*= \{([^}]*)\}/)[1].matchAll(/(\w+):"([a-z0-9_]+)"/g)].map((m) => [m[1], m[2]]));
    const counts = {};
    for (const name of ["all", "catalog", "orders", "analytics", "marketing", "readonly"]) {
      const set = profileSet(name);
      const promptN = prompts.filter((pr) => pr.tools.every((t) => set.has(t))).length;
      const resNames = Object.entries(resourceTool).filter(([, t]) => set.has(t)).map(([n]) => n);
      const resN = resNames.filter((n) => n !== "item").length;
      const tmplN = resNames.includes("item") ? 1 : 0;
      counts[name] = { promptN, resN, tmplN };
    }
    const seg = (name) => {
      const c = counts[name];
      return c.tmplN ? `${c.promptN}・${c.resN}＋${c.tmplN}` : `${c.promptN}・${c.resN}`;
    };
    check(llms.includes(`all/readonly: Prompts ${counts.all.promptN}・Resources ${counts.all.resN}＋テンプレート${counts.all.tmplN}`),
      "llms.txt プロファイル別件数（all/readonly）が実数と一致しません（判定60）");
    for (const name of ["catalog", "orders", "analytics", "marketing"])
      check(llms.includes(`${name}: ${seg(name)}`),
        `llms.txt プロファイル別件数（${name}: ${seg(name)}）が実数と一致しません（判定60）`);
  }
}

// 判定61配布・文書候補の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md"), contrib = read("CONTRIBUTING.md");

  // 環境変数の動的名集約（例示名を具体名として数えない・旧件数コメント禁止）
  check(envNames.includes("BASE_MCP_TOKEN_<ALIAS>") && !envNames.includes("BASE_MCP_TOKEN_SUB"),
    "環境変数の動的名が BASE_MCP_TOKEN_<ALIAS> 1件へ集約されていません（判定61）");
  check(!read("scripts/check-docs.mjs").includes("全" + "27件"),
    "scripts/check-docs.mjs に旧い環境変数件数が残っています（判定61）");

  // --print-config 対応クライアント集合（cli.ts正本）が日英README・setup・CIで一致
  {
    const cliTs = read("src/cli.ts");
    const listMatch = cliTs.match(/\["claude-desktop"[^\]]*\]/);
    const clients = listMatch ? [...listMatch[0].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]) : [];
    check(clients.length >= 2 && clients.includes("generic"),
      "src/cli.ts から --print-config 対応クライアント集合を導出できません（判定61）");
    const ci = read(".github/workflows/ci.yml");
    const ciLoop = ci.split("\n").find((l) => l.includes("for c in ")) ?? "";
    for (const client of clients) {
      check(ja.includes(client) && en.includes(client) && setup.includes(client),
        `--print-config 対応クライアント ${client} が README日英／setup-guide の一覧にありません（判定61）`);
      check(ciLoop.includes(client),
        `.github/workflows/ci.yml の print-config スモークに ${client} がありません（判定61）`);
    }
  }

  // スコープ表の全行一致（README日本語＝setup-guide、英語版はスコープ列の順序一致）
  {
    const scopeRows = (text, start, end) => (text.split(start)[1]?.split(end)[0] ?? "")
      .split("\n").filter((l) => /^\| .+ \| `/.test(l) && /\.(read|create|update|write|delete|publish|dispatch|cancel)`/.test(l));
    const jaRows = scopeRows(ja, "### スコープの選び方", "\n## ");
    const setupRows = scopeRows(setup, "## Q2.", "\n## Q3.");
    check(jaRows.length >= 10 && JSON.stringify(jaRows) === JSON.stringify(setupRows),
      `スコープ表の全行が README.md と docs/setup-guide.md で一致しません（README ${jaRows.length}行／setup ${setupRows.length}行、判定61）`);
    const scopeSeq = (text, start, end) => [...(text.split(start)[1]?.split(end)[0] ?? "")
      .matchAll(/`((?:user|items|orders|item_categories|files)\.[a-z]+)`/g)].map((m) => m[1]);
    check(JSON.stringify(scopeSeq(ja, "### スコープの選び方", "\n## "))
      === JSON.stringify(scopeSeq(en, "### Choosing scopes", "\n## ")),
      "スコープ表のスコープ列が README日英で一致しません（判定61）");
  }

  // scripts の未知引数拒否（--dry-run等の誤指定で実処理へ進まない）と応答サイズ上限
  for (const f of ["scripts/check-docs.mjs", "scripts/check-pack.mjs",
                   "scripts/check-server-json.mjs", "scripts/check-api-spec.mjs",
                   "scripts/integration-test.mjs"])
    check(read(f).includes("引数はありません"),
      `${f} に未知引数の拒否（引数はありません）がありません（判定61）`);
  check(read("scripts/pack-mcpb.mjs").includes("出力パス1件まで")
    && read("scripts/pack-mcpb.mjs").includes('process.argv[2] === "--help"'),
    "scripts/pack-mcpb.mjs に --help／引数1件までの検証がありません（判定61）");
  for (const f of ["scripts/check-api-spec.mjs", "scripts/integration-test.mjs"])
    check(read(f).includes("20_000_000"),
      `${f} に応答サイズ上限（20_000_000）がありません（判定61）`);
  {
    const itest = read("scripts/integration-test.mjs");
    check(itest.indexOf("if (!res.ok)") > -1
      && itest.indexOf("if (!res.ok)") < itest.indexOf("JSON.parse(text)"),
      "scripts/integration-test.mjs が非200を本文JSON判定より先に切り分けていません（判定61）");
  }

  // daily-report ヘッダー／--help／送信先エラー文の実態化
  {
    const daily = read("scripts/daily-report.mjs");
    check(daily.includes("[--help] [--version]")
      && daily.includes("BASE_MCP_PROFILES / BASE_MCP_SHOPS も読みます")
      && daily.includes("localhost／127.0.0.1 のみ許可します")
      && !daily.includes("https://apiv2.thebase.com のみ許可します"),
      "scripts/daily-report.mjs の使い方・環境変数案内・送信先エラー文が実態と一致しません（判定61）");
  }

  // マスキング解除は環境変数＋ツール引数の両方必須（recipes／SECURITY）
  for (const [f, text] of [["docs/recipes.md", read("docs/recipes.md")], ["SECURITY.md", read("SECURITY.md")]])
    check(text.includes("include_personal_info: true") && text.includes("どちらか一方だけでは"),
      `${f} のマスキング解除条件に環境変数＋ツール引数の両方必須がありません（判定61）`);

  // index.html theme-color はダーク表示（背景 #111418）にも合わせる
  check(indexHtml.includes('<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff">')
    && indexHtml.includes('<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#111418">'),
    "index.html theme-color がライト／ダーク両対応になっていません（判定61）");

  // manifest keywords にも他サービス名・旧称由来の語を入れない（package.jsonと同じ検査）
  for (const kw of ["claude", "cursor", "thebase", "chatgpt", "copilot"])
    check(!(readJson("manifest.json").keywords ?? []).map((k) => String(k).toLowerCase()).includes(kw),
      `manifest.json keywords に他サービス名 ${kw} があります（判定61）`);

  // Node実行時要件の横断一致（engines正本: manifest互換宣言・Actions例・CI実行時ジョブ）
  {
    const enginesNode = pkg.engines?.node ?? "";
    const major = enginesNode.match(/>=\s*(\d+)/)?.[1];
    check(Boolean(major), "package.json engines.node から下限メジャーを導出できません（判定61）");
    check(readJson("manifest.json").compatibility?.runtimes?.node === enginesNode,
      `manifest.json compatibility.runtimes.node が package.json engines.node（${enginesNode}）と一致しません（判定61）`);
    check(read("docs/examples/github-actions-daily-report.yml").includes(`node-version: "${major}"`),
      `docs/examples/github-actions-daily-report.yml の node-version が engines下限（${major}）と一致しません（判定61）`);
    const runtimeJob = read(".github/workflows/ci.yml").split("runtime-node20:")[1]?.split("\n  api-spec:")[0] ?? "";
    const runtimeVersions = [...runtimeJob.matchAll(/node-version: (\d+)/g)].map((m) => m[1]);
    check(runtimeVersions.length >= 2 && runtimeVersions[runtimeVersions.length - 1] === major,
      `.github/workflows/ci.yml 実行時ジョブの最終 node-version が engines下限（${major}）と一致しません（判定61）`);
  }

  // CONTRIBUTING 版上げ箇所リストの完全性（現行版数を含む公開ファイルは全て列挙）
  {
    const versionFiles = ["README.md", "README.en.md", "index.html", "llms.txt",
      "package.json", "package-lock.json", "server.json", "manifest.json",
      "src/server.ts", "CHANGELOG.md", "docs/examples/github-actions-daily-report.yml",
      ".github/ISSUE_TEMPLATE/bug_report.yml", ".github/ISSUE_TEMPLATE/question.yml",
      ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`)];
    // versionFiles重複検査（判定150）: 同一パスの二重列挙は保守時の片側残りを招くため不合格にする
    check(new Set(versionFiles).size === versionFiles.length,
      "check-docs の versionFiles に重複したパスがあります（判定150）");
    for (const f of versionFiles) {
      if (!read(f).includes(version)) continue;
      check(contrib.includes(f),
        `CONTRIBUTING.md 版上げ箇所リストに現行版数を含む ${f} がありません（判定61）`);
    }
  }

  // docs全件が llms.txt と README日本語ドキュメント案内表から辿れる
  {
    const docsMd = readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"));
    const jaDocsTable = ja.split("## ドキュメント案内")[1]?.split("\n## ")[0] ?? "";
    for (const f of docsMd) {
      check(llms.includes(`docs/${f}`),
        `llms.txt に docs/${f} へのリンクがありません（判定61）`);
      check(jaDocsTable.includes(`blob/main/docs/${f}`) || jaDocsTable.includes(`](docs/${f})`), // 判定72 同梱docsは相対リンク
        `README.md ドキュメント案内表に docs/${f} がありません（判定61）`);
    }
  }

  // 監査ログ例はJSON Lines（2行）として表記する
  check(read("docs/design-dangerous-ops.md").includes("```jsonl\n{\"ts\":"),
    "docs/design-dangerous-ops.md 監査ログ例のコードフェンスが jsonl になっていません（判定61）");
}

// 判定62 配布・文書候補991〜1006の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const docsMd = readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"));
  // 991 全docsに非公式表記（深いリンクで直接着地しても分かること）
  for (const f of docsMd) {
    const text = read(`docs/${f}`);
    check(text.includes("非公式") && text.includes("BASE株式会社"),
      `docs/${f} に非公式表記（BASE株式会社の公式・提携・推奨を受けたものではない）がありません（#991）`);
    // 992 docs行き止まり防止: 索引以外は末尾導線必須
    if (f !== "README.md")
      check(/文書案内: \[docs索引\]\((README\.md|https:\/\/github\.com\/5himq\/base-mcp-jp\/blob\/main\/docs\/README\.md)\)/.test(text) && text.includes("[セットアップ案内](setup-guide.md)"),
        `docs/${f} 末尾の文書案内（docs索引・セットアップ案内）がありません（#992）`);
  }
  // 993 書き込み上限は任意（未設定では上限なし）を入口文書に明記
  check(ja.includes("未設定では上限なし") && en.includes("unset means no cap")
    && llms.includes("未設定では上限なし") && read("docs/setup-guide.md").includes("未設定では上限なし"),
    "書き込み上限（BASE_MCP_MAX_WRITES_PER_SESSION）が任意・未設定では上限なしである明記が入口文書にありません（#993）");
  // 994 Elicitation本人確認（対応クライアントのみ・無効化env・対象ID再入力維持）
  for (const [f, text] of [["README.md", ja], ["README.en.md", en], ["llms.txt", llms],
      ["docs/design-dangerous-ops.md", read("docs/design-dangerous-ops.md")]])
    check(text.includes("Elicitation") && text.includes("BASE_MCP_DISABLE_ELICITATION"),
      `${f} に危険操作のElicitation本人確認と無効化envの明記がありません（#994）`);
  // 995 setup-guide 環境変数の具体値（既定・範囲・書式）
  const setup62 = read("docs/setup-guide.md");
  for (const needle of ["1000〜1000000の整数、既定20000", "1〜100000の整数",
      "正の整数でカンマ区切り", "`all` / `readonly` / `catalog` / `orders` / `analytics` / `marketing`",
      "注文はキャッシュしません", "未設定・空文字は無効"])
    check(setup62.includes(needle), `docs/setup-guide.md 環境変数の具体値（${needle}）がありません（#995）`);
  // 996 print-config形式差（codex=TOML・vscode=servers・他=mcpServers）
  for (const [f, text] of [["README.md", ja], ["README.en.md", en], ["llms.txt", llms],
      ["docs/setup-guide.md", setup62]])
    check(/codex[^\n]*(TOML|config_toml)/.test(text) && text.includes("servers") && text.includes("mcpServers"),
      `${f} に --print-config のクライアント別形式差（codex=TOML・vscode=servers・他=mcpServers）がありません（#996）`);
  check(!ja.includes("設定JSONの生成は"), "README.md に形式差を隠す「設定JSONの生成は」が残っています（#996）");
  // 997 index できることに書き込み系（既定無効）を含む
  check(indexHtml.includes("書き込みもできますが、既定では無効"),
    "index.html できることに書き込み系（既定無効）の明記がありません（#997）");
  // 998 index a11y/SEO（skip link・English lang・twitter alt・og type/site_name）
  for (const needle of ['class="skip-link" href="#main"', '<main id="main"',
      'lang="en" hreflang="en"', 'name="twitter:image:alt"',
      'property="og:image:type" content="image/png"', 'property="og:site_name"'])
    check(indexHtml.includes(needle), `index.html に a11y/SEO要素 ${needle} がありません（#998）`);
  // 999 英README絶対表現・誤訳の再発防止
  for (const bad of ["never missing a shipment", "Never miss a shipment", "**Safe by default**",
      "No OAuth app review"])
    check(!en.includes(bad), `README.en.md に絶対表現/誤訳 ${bad} が残っています（#999）`);
  check(en.includes("`readonly` 100"), "README.en.md プロファイル説明に readonly 100件の明記がありません（#999）");
  // 1000 tools.md 推定倍率フィールドの区別
  check(read("docs/tools.md").includes("全体の倍率は `details_estimate_scale`"),
    "docs/tools.md category_insights に details_estimate_scale と行内 sample_scale の区別がありません（#1000）");
  // 1001 api-coverage 対応は代表1件（同一endpoint再利用ツールの存在）
  check(read("docs/api-coverage.md").includes("代表ツールを1件示したもの"),
    "docs/api-coverage.md に対応表が代表ツール1件である注記がありません（#1001）");
  // 1002 GitHub blob/raw リンク先ファイルの実在（相対リンク検査の穴）
  for (const f of ["README.md", "README.en.md", "llms.txt", "index.html",
      ...docsMd.map((n) => `docs/${n}`)]) {
    for (const m of read(f).matchAll(/https:\/\/(?:raw\.githubusercontent\.com\/5himq\/base-mcp-jp\/main\/|github\.com\/5himq\/base-mcp-jp\/blob\/main\/)([^\s)"'<]+)/g)) {
      const target = decodeURIComponent(m[1].split("#")[0]);
      let exists = true; try { read(target); } catch { exists = false; }
      check(exists, `${f} のGitHubリンク先 ${target} の実物がありません（#1002）`);
    }
  }
  // 1003 README日英の見出し数・表行数パリティ
  const count62 = (text, re) => [...text.matchAll(re)].length;
  for (const [label, re] of [["見出し", /^#{2,3} /gm], ["表行", /^\|/gm], ["箇条書き", /^- /gm]])
    check(count62(ja, re) === count62(en, re),
      `README日英の${label}数が一致しません（ja ${count62(ja, re)} / en ${count62(en, re)}、#1003）`);
  // 1004 sitemap URLの実ファイル対応・lastmod未来禁止・canonical一致
  {
    const sitemap = read("sitemap.xml");
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const fileFor = { "https://5himq.github.io/base-mcp-jp/": "index.html",
      "https://5himq.github.io/base-mcp-jp/llms.txt": "llms.txt" };
    for (const loc of locs) {
      check(loc in fileFor, `sitemap.xml のURL ${loc} に対応する実ファイルが定義されていません（#1004）`);
      if (loc in fileFor) { let exists = true; try { read(fileFor[loc]); } catch { exists = false; }
        check(exists, `sitemap.xml のURL ${loc} に対応する ${fileFor[loc]} がありません（#1004）`); }
    }
    // 判定75 #1558: en-CA書式依存を避け、部品からYYYY-MM-DDを組み立てる
    const todayParts = Object.fromEntries(new Intl.DateTimeFormat("en-US",
      { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`; // lastmodは日本時間の日付
    for (const m of sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g))
      check(m[1] <= today, `sitemap.xml lastmod ${m[1]} が未来日付です（#1004）`);
    check(indexHtml.includes('<link rel="canonical" href="https://5himq.github.io/base-mcp-jp/">')
      && indexHtml.includes('<meta property="og:url" content="https://5himq.github.io/base-mcp-jp/">')
      && locs.includes("https://5himq.github.io/base-mcp-jp/"),
      "index.html canonical/og:url と sitemap.xml の紹介ページURLが一致しません（#1004）");
  }
  // 1005 冒頭の必要物（ショップ・AI・Node・トークン）を簡略化しない
  check(ja.includes("必要なのはBASEのショップ、MCPに対応したAI、Node.js 20以上")
    && en.includes("you need a BASE shop, an AI that supports MCP, Node.js 20 or later"),
    "README日英冒頭の必要物（ショップ・AI・Node・トークン）が簡略化されています（#1005）");
  // 1006 モックで「全ツール」過剰表現をしない
  check(!read("docs/mcpb-and-mock.md").includes("全ツールを試せる"),
    "docs/mcpb-and-mock.md にモックの「全ツールを試せる」過剰表現が残っています（#1006）");
}

// 判定63 配布・文書候補1007〜1022の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md"), contrib = read("CONTRIBUTING.md");
  const ci = read(".github/workflows/ci.yml");
  const example = read("docs/examples/github-actions-daily-report.yml");
  // 1007 clean-dist も未知引数で削除へ進まない
  check(read("scripts/clean-dist.mjs").includes("引数はありません"),
    "scripts/clean-dist.mjs に未知引数の拒否がありません（#1007）");
  // 1008 helpの版数はSERVER_VERSION生成（直書き禁止）・print-config形式差
  const indexTs = read("src/index.ts");
  check(!/base-mcp-jp@0\./.test(indexTs) && indexTs.includes("base-mcp-jp@${SERVER_VERSION}")
    && indexTs.includes("codexはTOML文字列を含みます"),
    "src/index.ts helpの版数直書き、またはprint-config形式差の明記漏れがあります（#1008）");
  // 1009 package-lock ルート情報がpackage.jsonと同期（bin欠落の再発防止）
  {
    const lockRoot = readJson("package-lock.json").packages?.[""] ?? {};
    for (const key of ["name", "version", "license", "bin", "dependencies", "devDependencies", "engines"])
      check(JSON.stringify(lockRoot[key]) === JSON.stringify(pkg[key]),
        `package-lock.json ルートの ${key} が package.json と一致しません（#1009）`);
  }
  // 1010 CIにtypecheck・Actions現行メジャー・Dependabot
  check(ci.includes("npm run typecheck") && contrib.includes("`npm run typecheck` → `npm run check-docs`"),
    "CI／CONTRIBUTING検証手順にtypecheckがありません（#1010）");
  {
    // 版数は直書きしない（判定67）: Dependabotのメジャー更新PRが
    // 検査側の直書き更新なしに通るよう、全Actions同一メジャー・
    // 下限v7以上・移動参照（@main等）なしを導出して検査する。
    // docs/examples/ はDependabot対象外のため、例との不一致もここで落とす。
    const refs = [...`${ci}\n${example}`.matchAll(/uses: (actions\/[a-z-]+)@(\S+)/g)]
      .map((m) => [m[1], m[2]]);
    const majors = [...new Set(refs.map(([, ref]) => ref))];
    check(refs.length > 0 && majors.length === 1 && /^v(\d+)$/.test(majors[0])
      && Number(majors[0].slice(1)) >= 7
      && refs.some(([name]) => name === "actions/checkout")
      && refs.some(([name]) => name === "actions/setup-node"),
      `GitHub Actionsの参照が全件同一メジャー（v7以上）になっていません（現在: ${refs.map(([n, r]) => `${n}@${r}`).join(", ")}、#1010/判定67）`);
  }
  {
    const dep = read(".github/dependabot.yml");
    check(dep.includes("package-ecosystem: npm") && dep.includes("package-ecosystem: github-actions"),
      ".github/dependabot.yml にnpm／github-actionsの更新設定がありません（#1010）");
  }
  // 1011 スコープ表で危険操作の注文更新を通常書き込みと分ける・一括画像の両スコープ
  for (const [f, text] of [["README.md", ja], ["docs/setup-guide.md", setup]])
    check(text.includes("| 注文メモの更新 |") && text.includes("注文金額・メール・配送先・配送日時の更新（危険操作）")
      && text.includes("一括追加は `items.read` / `items.update` も"),
      `${f} スコープ表の危険操作区分／一括画像スコープがありません（#1011）`);
  check(en.includes("| Update order memo |") && en.includes("delivery time (dangerous)")
    && en.includes("bulk add also needs `items.read` / `items.update`"),
    "README.en.md スコープ表の危険操作区分／一括画像スコープがありません（#1011）");
  // 1012 setup Q0の必要物にトークン
  check(setup.includes("BASEのPersonal Access Token（Q3で発行します。モックだけ試す場合は不要です）"),
    "docs/setup-guide.md Q0の必要物にPersonal Access Tokenがありません（#1012）");
  // 1013 結果不明は「結果が分からない失敗」に限定（絶対表現の再発防止）
  for (const [f, text] of [["README.md", ja], ["llms.txt", llms], ["index.html", indexHtml],
      ["SECURITY.md", read("SECURITY.md")], ["CONTRIBUTING.md", contrib]])
    check(text.includes("結果が分からない") && !text.includes("失敗したら「結果不明」")
      && !text.includes("失敗時は「結果不明」") && !text.includes("失敗時は結果不明"),
      `${f} の結果不明表現が限定されていません（#1013）`);
  check(en.includes("a failure whose outcome is unknown")
    && !en.includes("a failed write is reported as outcome-unknown"),
    "README.en.md のoutcome-unknown表現が限定されていません（#1013）");
  // 1014 index FAQ本文とJSON-LDの完全一致・通知条件・favicon実物
  {
    const faqSection = indexHtml.split('<section id="faq"')[1]?.split("</section>")[0] ?? "";
    const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
    const visible = [...faqSection.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)]
      .map((m) => [strip(m[1]), strip(m[2])]);
    const ld = [...indexHtml.matchAll(/<script type="application\/ld\+json">\n(.*?)\n<\/script>/gs)]
      .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
      .find((d) => d?.["@type"] === "FAQPage");
    const structured = (ld?.mainEntity ?? []).map((e) => [e.name, e.acceptedAnswer?.text]);
    check(visible.length >= 5 && JSON.stringify(visible) === JSON.stringify(structured),
      "index.html FAQ本文とFAQ JSON-LDが一致しません（#1014）");
    check(indexHtml.includes("confirm: true と dry_run: false の両方が必要です")
      && indexHtml.includes('<link rel="icon" type="image/png" href="icon.png">'),
      "index.html 通知FAQの送信条件、またはfavicon（icon.png）がありません（#1014）");
  }
  // 1015 全ツールの説明に必要なスコープ（静的には対象10件＋ラッパー/危険操作の付与を確認）
  for (const needle of ["必要なスコープ: items.read。", "item_id指定時のみ items.read",
      "切替自体はAPI呼び出しなし"])
    check(serverTs.includes(needle), `src/server.ts ツール説明のスコープ明記 ${needle} がありません（#1015）`);
  check((serverTs.match(/必要なスコープ: なし/g) ?? []).length >= 8,
    "src/server.ts API呼び出しなしツールの「必要なスコープ: なし」が不足しています（#1015）");
  // 1016 check-api-spec取得先制限と文書化
  {
    const spec = read("scripts/check-api-spec.mjs");
    check(spec.includes('parsedUrl.hostname === "apiv2.thebase.com"')
      && spec.includes('redirect: "manual"') && spec.includes("getReader()")
      && read("docs/api-coverage.md").includes("BASE_API_REFERENCE_URL"),
      "scripts/check-api-spec.mjs の取得先制限／リダイレクト手動／バイト上限、または文書化がありません（#1016）");
  }
  // 1017 daily-report --days= 形式の明記
  check(read("scripts/daily-report.mjs").includes("[--days 7|--days=7]")
    && read("docs/scheduled-report.md").includes("`--days=7`"),
    "daily-reportの --days= 形式がhelp／文書にありません（#1017）");
  // 1018 根拠不明主張・絶対表現の再発防止
  check(!en.includes("Most BASE shops are in Japan"),
    "README.en.md に根拠不明な主張が残っています（#1018）");
  check(read("SECURITY.md").includes("塩を知らない第三者が辞書攻撃で逆引きすることは想定していません"),
    "SECURITY.md HMACの表現が限定されていません（#1018）");
  // 1019 LF固定・mcpb除外・gitignore
  check(read(".gitattributes").includes("eol=lf") && read(".mcpbignore").includes(".gitattributes")
    && read(".gitignore").includes("*.anchor.tmp*"),
    ".gitattributes（LF固定）／.mcpbignore／.gitignore の同期がありません（#1019）");
  // 1020 質問テンプレート＋blank issue無効（脆弱性の公開Issue流入防止）
  check(read(".github/ISSUE_TEMPLATE/config.yml").includes("blank_issues_enabled: false")
    && read(".github/ISSUE_TEMPLATE/question.yml").includes("質問・相談"),
    "Issueテンプレート（質問用＋blank無効）がありません（#1020）");
  // 1021 scheduler thresholdはlow_stock_check専用（無言で無視しない）
  check(read("src/scheduler.ts").includes("thresholdはlow_stock_check専用です")
    && read("docs/security-scheduler.md").includes("他のタスクに付けると設定時点で拒否されます"),
    "scheduler thresholdの専用制約が実装／文書にありません（#1021）");
  // 1022 安全書き込みのconfirm_profile・監査記録の例外明記
  check(read("docs/api-coverage.md").includes("confirm_profileの明示一致も必須")
    && read("docs/design-dangerous-ops.md").includes("intent記録後の再照合中止は"),
    "docs/api-coverage.md／design-dangerous-ops.md の条件明記が不足しています（#1022）");
}



// 判定64 配布・文書候補1088〜1104の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md"), contrib = read("CONTRIBUTING.md");
  const ci = read(".github/workflows/ci.yml");
  const manifest = readJson("manifest.json");
  // 1089 .mcpbは対応ホスト用、汎用はnpm版と分離
  check(manifest.description.startsWith(".mcpb対応ホスト用パッケージです")
    && manifest.description.includes("汎用導入はnpm版"),
    "manifest.json description が .mcpb対応ホスト用／汎用npm版の分離になっていません（#1089）");
  // 1091 導入見出し前に既知アプリ名を並べない（通知先Slack/Discordは別扱い）
  {
    const knownApps = ["Claude", "Cursor", "VS Code", "Codex", "Gemini", "Cline", "Windsurf",
      "claude-desktop", "cursor", "vscode", "codex", "gemini-cli", "cline", "windsurf"];
    for (const [f, text, heading] of [["README.md", ja, "## 導入（前提と手順）"],
        ["README.en.md", en, "## Setup (prerequisites and steps)"]]) {
      const before = text.split(heading)[0];
      check(before.length < text.length, `${f} に導入見出し ${heading} がありません（#1091/#1092）`);
      for (const app of knownApps)
        check(!before.includes(app),
          `${f} 導入見出し前に既知アプリ名 ${app} があります（全列挙は導入節・FAQへ、#1091）`);
      check(before.includes("--print-config=<"),
        `${f} まず試す節が --print-config=<クライアント> 形式になっていません（#1091）`);
      const after = text.slice(text.indexOf(heading));
      check(after.includes("claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic"),
        `${f} 導入節に対応クライアントの全列挙がありません（#1091）`);
    }
  }
  // 1092 冒頭100行で前提（Node・設定編集・トークン）を明示し、軽い表現を置かない
  {
    const jaHead = ja.split("\n").slice(0, 100).join("\n");
    const enHead = en.split("\n").slice(0, 100).join("\n");
    for (const needle of ["Node.js 20以上", "設定ファイルの編集", "Personal Access Tokenの発行と入力は必要です"])
      check(jaHead.includes(needle), `README.md 冒頭100行に前提（${needle}）がありません（#1092）`);
    for (const needle of ["Node.js 20 or later", "editing a config file", "issuing and entering a Personal Access Token"])
      check(enHead.includes(needle), `README.en.md 冒頭100行に前提（${needle}）がありません（#1092）`);
    for (const bad of ["プログラミングは要りません", "導入（数分）", "始めるのが軽い"])
      check(!ja.includes(bad), `README.md に前提より軽い表現 ${bad} が残っています（#1092）`);
    for (const bad of ["No programming required", "Setup (a few minutes)", "Light to start"])
      check(!en.includes(bad), `README.en.md に前提より軽い表現 ${bad} が残っています（#1092）`);
  }
  // 1093 主要2文書はtarball同梱（導入版と一致）、リンク方針にも明記
  {
    for (const f of ["docs/tools.md", "docs/setup-guide.md"])
      check((pkg.files ?? []).includes(f), `package.json files に ${f} がありません（#1093）`);
    const checkPack = read("scripts/check-pack.mjs");
    check(checkPack.includes('"docs/tools.md", "docs/setup-guide.md"')
      && checkPack.includes("forbiddenDocs"),
      "scripts/check-pack.mjs の許可集合／docs禁止が同梱2件と一致しません（#1093）");
    check(ja.includes("npm tarballにも同梱しており、同梱版は導入した版と一致します")
      && en.includes("bundled in the npm tarball, and the bundled copies match the installed version")
      && llms.includes("npm tarballにも同梱され、同梱版は導入版と一致する"),
      "文書リンク方針にtarball同梱版の明記がありません（#1093）");
  }
  // 1094 llms.txtに手書きmcpServers JSON例を置かず --print-config を正とする
  check(!llms.includes('"mcpServers": {') && !llms.includes("```json")
    && llms.includes("手書きJSONを正とせず")
    && llms.includes("--print-config=<クライアント>"),
    "llms.txt に手書きJSON例が残っているか、--print-config正の明記がありません（#1094）");
  // 1095 setup-guide環境変数（開発用含む）: scripts側のBASE_*も走査して照合
  {
    check(setup.includes("## CLIフラグ・環境変数（全件・開発用含む）")
      && setup.includes("`BASE_API_REFERENCE_URL`（公式API仕様の追随確認"),
      "docs/setup-guide.md に開発用 BASE_API_REFERENCE_URL の別枠がありません（#1095）");
    const scriptFiles = ["scripts/daily-report.mjs", "scripts/integration-test.mjs",
      "scripts/check-api-spec.mjs", "scripts/pack-mcpb.mjs", "scripts/clean-dist.mjs",
      "scripts/check-pack.mjs"];
    const names = new Set();
    for (const f of scriptFiles)
      for (const m of read(f).matchAll(/\b(BASE_(?:MCP|ACCESS|API)_[A-Z][A-Z0-9_]*)\b/g))
        names.add(m[1]);
    for (const name of names) {
      if (/^BASE_MCP_TOKEN_/.test(name)) {
        check(setup.includes("BASE_MCP_TOKEN_<"), "docs/setup-guide.md に店舗別トークン変数の記載がありません（#1095）");
      } else {
        check(setup.includes(name), `docs/setup-guide.md に scripts使用の環境変数 ${name} がありません（#1095）`);
      }
    }
  }
  // 1096 prepublishOnlyの重複ビルド段数は1回（成果物再利用）、外部CLIは版数固定
  {
    const scripts = pkg.scripts ?? {};
    const expand = (cmd, depth = 0) => {
      if (depth > 5) return cmd;
      return cmd.replace(/npm run ([\w:.-]+)/g, (m, name) =>
        scripts[name] ? `(${expand(scripts[name], depth + 1)})` : m);
    };
    const expanded = expand(scripts.prepublishOnly ?? "");
    const builds = (expanded.match(/clean-dist|(?:^|[;&|()\s])tsc(?:\s|$)/g) ?? []).length;
    check(builds === 1,
      `prepublishOnly の展開でビルドが${builds}回あります（成果物再利用で1回に、#1096）`);
    check(!/(^|[;&|()\s])npm test(\s|$)/.test(scripts.prepublishOnly ?? "")
      && (scripts.prepublishOnly ?? "").includes("test:prebuilt")
      && (scripts.prepublishOnly ?? "").includes("verify:distribution:prebuilt"),
      "prepublishOnly が成果物再利用（test:prebuilt／verify:distribution:prebuilt）になっていません（#1096）");
    check((scripts["check-pack:prebuilt"] ?? "").includes("--prebuilt")
      && read("scripts/check-pack.mjs").includes('"--ignore-scripts"'),
      "check-pack --prebuilt が prepack再ビルドを避けていません（#1096）");
    check(contrib.includes("ネットワークが必要です"),
      "CONTRIBUTING.md に .mcpb実パックのネットワーク依存の明記がありません（#1096）");
  }
  // 1097 CI検証範囲と文書約束の対応（CIが広がったら文書更新を強制）
  {
    const runsOn = [...new Set([...ci.matchAll(/runs-on: (\S+)/g)].map((m) => m[1]))];
    const nodeVers = [...new Set([...ci.matchAll(/node-version: (\d+)/g)].map((m) => m[1]))].sort();
    check(JSON.stringify(runsOn) === JSON.stringify(["ubuntu-latest"])
      && JSON.stringify(nodeVers) === JSON.stringify(["20", "22"]),
      `CI検証範囲が変わっています（runs-on: ${runsOn.join(",")} / Node: ${nodeVers.join(",")}）。README検証の限界とCONTRIBUTING「CI検証範囲」を更新してください（#1097）`);
    for (const [f, text, needle] of [
        ["README.md", ja, "Windows/macOS実機・Node.js 24/26でのCI検証は未実施です"],
        ["README.en.md", en, "CI verification on real Windows/macOS machines and on Node.js 24/26 has not been done"],
        ["CONTRIBUTING.md", contrib, "## CI検証範囲"]])
      check(text.includes(needle), `${f} にCI検証範囲の限定（${needle}）がありません（#1097）`);
  }
  // 1098 api-spec失敗時のIssue起票/追記と検出範囲の限定
  {
    const apiJob = ci.split("\n  api-spec:")[1] ?? "";
    check(apiJob.includes("issues: write")
      && apiJob.includes("if: failure() && steps.api-spec-check.outcome == 'failure'")
      && apiJob.includes("gh issue create") && apiJob.includes("gh issue comment"),
      "CI api-specジョブに失敗時Issue起票/追記がありません（#1098）");
    check(read("docs/api-coverage.md").includes("CIが失敗通知用のIssueを起票または既存の通知Issueへ追記します")
      && read("docs/api-coverage.md").includes("パラメータ・レスポンス項目・スコープの変更はこの確認では検出できません"),
      "docs/api-coverage.md に失敗通知導線／検出不能範囲の明記がありません（#1098）");
    // issues:write は api-spec ジョブだけ（他ジョブへ広げない）
    check((ci.match(/issues: write/g) ?? []).length === 1,
      "CI の issues: write は api-spec ジョブ1件だけにしてください（#1098）");
  }
  // 1099 固定外部CLI文字列の走査と定期確認（公開文書に他サービス名を出さない）
  {
    const packMcpb = read("scripts/pack-mcpb.mjs");
    const cli = packMcpb.match(/const MCPB_CLI = "([^"]+)"/)?.[1] ?? "";
    check(/^@[\w.-]+\/[\w.-]+@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(cli),
      `scripts/pack-mcpb.mjs 外部CLIが名前@版数で固定されていません（現在: ${cli}、#1099）`);
    check(read(".github/dependabot.yml").includes("Dependabotの対象外のため、月次で上流の新版を確認し")
      && contrib.includes("## 外部CLIの固定と定期確認")
      && contrib.includes("月次で上流の新版を確認し"),
      "固定外部CLIの定期確認手順がdependabot.yml／CONTRIBUTINGにありません（#1099）");
  }
  // 1100 OG画像: 生成元テキスト照合・件数なし・日本語主文・alt一致
  {
    const srcLines = read("scripts/og-image-source.txt").trim().split("\n").map((l) => l.trim());
    check(srcLines.length === 4 && srcLines[0] === "base-mcp-jp",
      "scripts/og-image-source.txt が4行（名称・主文・副文・補足）になっていません（#1100）");
    check(srcLines.slice(1).every((l) => /[぀-ヿ一-鿿]/.test(l)),
      "OG生成元テキストの主文・副文・補足が日本語になっていません（#1100）");
    check(!/\d+\s*(ツール|tools)/.test(srcLines.join("\n")) && !/v?0\.0\.\d+/.test(srcLines.join("\n")),
      "OG生成元テキストに件数・版数が入っています（陳腐化防止のため入れない、#1100）");
    check(indexHtml.includes(`og:image:alt" content="base-mcp-jp — ${srcLines[1]}"`)
      && indexHtml.includes(`twitter:image:alt" content="base-mcp-jp — ${srcLines[1]}"`),
      "index.html og/twitter画像altがOG生成元テキストの主文と一致しません（#1100）");
    check(read("scripts/make-og-image.py").includes("og-image-source.txt")
      && contrib.includes("scripts/og-image-source.txt"),
      "OG再生成手段（make-og-image.py）とCONTRIBUTING手順がありません（#1100）");
  }
  // 1101 JSON-LD: softwareHelp/releaseNotes接続・価格表現と本文の一致
  {
    const ld = [...indexHtml.matchAll(/<script type="application\/ld\+json">\n(.*?)\n<\/script>/gs)]
      .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
      .find((d) => d?.["@type"] === "SoftwareApplication") ?? {};
    check(ld.softwareHelp === "https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md"
      && ld.releaseNotes === "https://github.com/5himq/base-mcp-jp/blob/main/CHANGELOG.md",
      "index.html JSON-LD に softwareHelp／releaseNotes がありません（#1101）");
    check(indexHtml.includes("docs/setup-guide.md") && indexHtml.includes("CHANGELOG.md"),
      "index.html 本文に softwareHelp／releaseNotes 先へのリンクがありません（#1101）");
    check(ld.offers?.price === "0" && ld.isAccessibleForFree === true
      && (ld.offers?.description ?? "").includes("本ツールは無料（MITライセンス）です。AIサービス側の料金・利用条件は別途かかります")
      && indexHtml.includes("本ツールは無料・MITライセンス。AIサービス側の料金・利用条件は別途かかります"),
      "index.html JSON-LD価格表現と本文の無料・別途料金の明記が一致しません（#1101）");
  }
  // 1102 Pages公開範囲・更新手順と sitemap lastmod 鮮度（最新節日付以上）
  {
    check(contrib.includes("## 紹介ページ（GitHub Pages）の公開範囲と更新手順")
      && contrib.includes("`index.html`・`llms.txt`・`icon.png`")
      && contrib.includes("lastmod を更新日（日本時間）へ"),
      "CONTRIBUTING.md にPages公開範囲・更新手順がありません（#1102）");
    const changelog = read("CHANGELOG.md");
    const latestDate = changelog.match(new RegExp(`^## ${version.replace(/\./g, "\\.")} \\((\\d{4}-\\d{2}-\\d{2})\\)`, "m"))?.[1];
    check(Boolean(latestDate), `CHANGELOG.md 最新節 ${version} に日付がありません（#1102）`);
    for (const m of read("sitemap.xml").matchAll(/<lastmod>([^<]+)<\/lastmod>/g))
      check(m[1] >= latestDate,
        `sitemap.xml lastmod ${m[1]} が最新CHANGELOG節の日付 ${latestDate} より古いです（index/llms変更時はlastmodを上げてください、#1102）`);
  }
  // 1103 最新版のみサポートと版固定配布（server/manifest側はcheck-server-jsonでも検査）
  check(manifest.description.includes("修正は最新版にのみ行います")
    && read("SUPPORT.md").includes("不具合修正・セキュリティ修正は最新版にのみ行い"),
    "manifest／SUPPORT の最新版のみ修正の明記がそろっていません（#1103）");
  // 1104 CHANGELOG型: 最新節の互換性・利用者影響、CONTRIBUTING必須化、旧節注記
  {
    const changelog = read("CHANGELOG.md");
    const latest = changelog.split(new RegExp(`^## ${version.replace(/\./g, "\\.")} `, "m"))[1]?.split(/^## /m)[0] ?? "";
    check(latest.includes("- 互換性:") && latest.includes("- 利用者影響:"),
      `CHANGELOG.md 最新節 ${version} に互換性・利用者影響の行がありません（#1104）`);
    check(changelog.includes("それより前の旧節は形式が異なる場合があります"),
      "CHANGELOG.md 冒頭に旧節形式差の注記がありません（#1104）");
    check(contrib.includes("## CHANGELOGの型")
      && contrib.includes("互換性: 破壊的変更の有無")
      && contrib.includes("利用者影響: 設定・環境変数・導入手順への影響"),
      "CONTRIBUTING.md CHANGELOGの型に互換性・利用者影響の必須化がありません（#1104）");
  }
}


// 判定65 配布・文書の再発防止
{
  const ja = read("README.md"), contrib = read("CONTRIBUTING.md");
  // Release文の導入例は設定生成であり、単体起動コマンドではない
  check(contrib.includes("--print-config=<クライアント>") && contrib.includes("単体起動しても操作画面は出ません"),
    "CONTRIBUTING.md Release文の導入例が設定生成（--print-config）になっていません（判定65）");
  // CHANGELOG型の旧節注記に現行版数を直書きしない（版上げで陳腐化・誤記になる）
  check(!new RegExp(`${version.replace(/\./g, "\\.")}より前の旧節`).test(contrib)
    && contrib.includes("この型を導入した版より前の旧節"),
    "CONTRIBUTING.md CHANGELOG型の旧節注記に現行版数が直書きされています（判定65）");
  // MCPクライアント設定（トークン含み得る）をgitignoreする
  const gitignore = read(".gitignore").split(/\r?\n/);
  for (const entry of [".cursor/mcp.json", ".vscode/mcp.json", ".mcp.json",
      "claude_desktop_config.json", "cline_mcp_settings.json"])
    check(gitignore.includes(entry), `.gitignore にMCPクライアント設定 ${entry} の除外がありません（判定65）`);
  // 導入手順・FAQ以外に特定AIアプリ名を出さない（mcpb文書・Issueテンプレート・紹介ページ）
  const knownApps = ["Claude", "Cursor", "VS Code", "Codex", "Gemini", "Cline", "Windsurf",
    "claude-desktop", "cursor", "vscode", "codex", "gemini-cli", "cline", "windsurf"];
  for (const f of ["docs/mcpb-and-mock.md", ".github/ISSUE_TEMPLATE/bug_report.yml",
      ".github/ISSUE_TEMPLATE/question.yml", "index.html"])
    for (const app of knownApps)
      check(!read(f).includes(app), `${f} に特定AIアプリ名 ${app} があります（判定65）`);
  check(indexHtml.includes("--print-config=&lt;クライアント&gt;"),
    "index.html 導入例が特定クライアント固定になっています（判定65）");
  // 質問テンプレートにも版数確認の注意（版数なし--versionは最新版表示）
  check(read(".github/ISSUE_TEMPLATE/question.yml").includes("版数なしの npx -y --ignore-scripts base-mcp-jp --version は最新版の表示"),
    ".github/ISSUE_TEMPLATE/question.yml に版数確認の注意がありません（判定65）");
  // daily-report 未発送は期間内注文分であることを出力・文書に明記
  check(read("scripts/daily-report.mjs").includes("期間より前の未発送は含みません")
    && read("docs/scheduled-report.md").includes("期間より前に注文された未発送は含みません"),
    "daily-report 未発送件数の対象期間（期間内注文分）の明記がありません（判定65）");
  // 応答サイズ上限はストリーミングで効かせる（全量読み後の判定に戻さない）
  for (const f of ["scripts/daily-report.mjs", "scripts/integration-test.mjs", "scripts/check-api-spec.mjs"]) {
    const src = read(f);
    check(src.includes("getReader()") && src.includes("20_000_000")
      && !src.includes("await res.text()") && !src.includes("await res.arrayBuffer()"),
      `${f} の応答サイズ上限がストリーミング判定になっていません（判定65）`);
  }
  // pack-mcpb 出力先ガード・本番依存の完全パス判定・再帰dist対応
  const packMcpb = read("scripts/pack-mcpb.mjs");
  check(packMcpb.includes('out.endsWith(".mcpb")') && packMcpb.includes("出力先の親ディレクトリがありません"),
    "scripts/pack-mcpb.mjs に出力先ガード（.mcpb拡張子・親ディレクトリ）がありません（判定65）");
  check(packMcpb.includes("path.startsWith(`${pkgPath}/`)") && !packMcpb.includes('split("/node_modules/")[0]'),
    "scripts/pack-mcpb.mjs 本番依存判定が完全パス接頭辞になっていません（判定65）");
  for (const f of ["scripts/pack-mcpb.mjs", "scripts/check-pack.mjs"])
    check(read(f).includes('readdirSync(join(root, "src"), { recursive: true })'),
      `${f} のsrc走査が再帰になっていません（判定65）`);
  // check-api-spec 文末句読点をパスに含めない
  check(read("scripts/check-api-spec.mjs").includes("文末の句読点"),
    "scripts/check-api-spec.mjs に文末句読点の正規化がありません（判定65）");
  // OG生成: 未知引数拒否・文言はみ出し検出
  const og = read("scripts/make-og-image.py");
  check(og.includes("引数はありません") && og.includes("OG文言が長すぎます"),
    "scripts/make-og-image.py に未知引数拒否／文言はみ出し検出がありません（判定65）");
  // CI: checkout資格情報を残さない・api-spec既存Issueは完全一致タイトルで探す
  const ci = read(".github/workflows/ci.yml");
  const checkouts = (ci.match(/actions\/checkout@/g) ?? []).length;
  const persisted = (ci.match(/persist-credentials: false/g) ?? []).length;
  check(checkouts > 0 && persisted === checkouts,
    `.github/workflows/ci.yml checkout全件にpersist-credentials: falseがありません（${persisted}/${checkouts}、判定65）`);
  // 判定72: タイトル検索（in:title）で絞ってから完全一致で確定する
  // （検索だけの曖昧一致でも、全件列挙の上限見落としでもない形）
  check(ci.includes("select(.title ==") && ci.includes('in:title"'),
    ".github/workflows/ci.yml api-spec既存Issue検索がタイトル検索＋完全一致タイトル判定になっていません（判定65/72）");
  // Actions例: 重なり実行で通知を二重に送らない
  const example = read("docs/examples/github-actions-daily-report.yml");
  check(example.includes("\nconcurrency:") && example.includes("cancel-in-progress: false"),
    "docs/examples/github-actions-daily-report.yml に重なり実行防止（concurrency）がありません（判定65）");
}


// 判定66 配布・文書の再発防止
{
  const ja = read("README.md"), en = read("README.en.md");
  // docs/README.md はnpm自動同梱。非同梱文書への相対リンク（tarballで切れる）を戻さない
  const docsIndex = read("docs/README.md");
  check(docsIndex.includes("npm tarballにはこの索引と"),
    "docs/README.md にtarball同梱とリンク方針の注記がありません（判定66）");
  for (const rel of ["(recipes.md)", "(api-coverage.md)", "(design-dangerous-ops.md)",
      "(security-scheduler.md)", "(webhook-receiver.md)", "(scheduled-report.md)",
      "(mcpb-and-mock.md)", "(verification-log.md)",
      "(examples/github-actions-daily-report.yml)", "(../CONTRIBUTING.md)"])
    check(!docsIndex.includes(rel),
      `docs/README.md にtarballで切れる相対リンク ${rel} があります（判定66）`);
  // トークンを含み得る設定・秘密ファイルはgit/.mcpb両方で除外する
  // （print-config生成先の全クライアント分＋定期レポートの *.env 秘密ファイル）
  const gitignore = read(".gitignore").split(/\r?\n/);
  for (const entry of ["*.env", ".codex/config.toml", ".gemini/settings.json", "mcp_config.json"])
    check(gitignore.includes(entry), `.gitignore に秘密ファイル除外 ${entry} がありません（判定66）`);
  const mcpbignore = read(".mcpbignore").split(/\r?\n/);
  for (const entry of ["*.env", ".cursor/", ".vscode/", ".codex/", ".gemini/", ".mcp.json",
      "claude_desktop_config.json", "cline_mcp_settings.json", "mcp_config.json"])
    check(mcpbignore.includes(entry), `.mcpbignore に秘密ファイル除外 ${entry} がありません（判定66）`);
  check(read("scripts/check-pack.mjs").includes("mcp_config"),
    "scripts/check-pack.mjs の混入禁止にMCPクライアント設定がありません（判定66）");
  // 話しかけ例の通知・書き込み例は推奨readonlyでは実行できない旨を明記する
  check(ja.includes("通知送信と商品登録・編集の例は、推奨設定の `--readonly` ではツール自体が出ない"),
    "README.md 話しかけ例にreadonly前提の注意がありません（判定66）");
  check(en.includes("under the recommended `--readonly` setup those tools are not registered at all"),
    "README.en.md Things to askにreadonly前提の注意がありません（判定66）");
  // 紹介ページからセキュリティポリシーへ辿れること
  check(indexHtml.includes("https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md"),
    "index.html にSECURITY.mdへのリンクがありません（判定66）");
  // CIは同一refの古い実行を止める（scheduleはpushに止められない。判定67で分離）
  const ci = read(".github/workflows/ci.yml");
  check(ci.includes("\nconcurrency:")
    && ci.includes("cancel-in-progress: ${{ github.event_name == 'push' || github.event_name == 'pull_request' }}"),
    ".github/workflows/ci.yml に重なり実行の打ち切り（concurrency）がありません（判定66/67）");
}

// 判定67 配布・文書の再発防止
{
  const ci = read(".github/workflows/ci.yml");
  // schedule/dispatchはpush/PRと別グループで直列化する。旧形
  // （group=ref・cancel!=schedule）ではpushが実行中のscheduleを
  // 打ち切り、scheduleと手動実行の並行で通知Issueが二重起票され得た。
  check(ci.includes("'base-mcp-jp-ci-api-spec'") && ci.includes("github.event_name, github.ref")
    && !ci.includes("cancel-in-progress: ${{ github.event_name != 'schedule' }}"),
    ".github/workflows/ci.yml のconcurrencyがschedule/dispatch分離になっていません（判定67）");
  // api-spec失敗通知は仕様確認ステップ自体の失敗時だけ（基盤失敗の誤通知防止）
  // ＋既存Issue検索は100件上限で見落として二重起票しない範囲まで見る
  check(ci.includes("id: api-spec-check") && ci.includes("--search") && ci.includes('in:title"')
      && ci.includes("select(.title ==") && !ci.includes("--limit 1000"),
    ".github/workflows/ci.yml api-spec失敗通知がタイトル検索＋完全一致になっていません（全件列挙の上限で重複起票し得ます。判定72）");
  // CI/verifyの重複ビルド解消（成果物再利用）
  check(ci.includes("run: npm run test:prebuilt")
    && ci.includes("run: npm run check-pack:prebuilt")
    && ci.includes("run: npm run pack:mcpb:prebuilt")
    && !/^\s*- run: npm test$/m.test(ci)
    && !/^\s*run: npm run check-pack$/m.test(ci)
    && !/^\s*run: npm run pack:mcpb$/m.test(ci),
    ".github/workflows/ci.yml がbuild成果物を再利用せず同じdistを繰り返し作っています（判定67）");
  check((pkg.scripts?.["verify:distribution"] ?? "").includes("npm run check-pack &&")
    && (pkg.scripts?.["verify:distribution"] ?? "").includes("pack:mcpb:prebuilt"),
    "package.json verify:distribution がcheck-packのprepackビルドを再利用していません（判定67）");
  // DependabotはActionsをグループ化（個別PRは同一メジャー検査で必ず落ちる）
  const dep = read(".github/dependabot.yml");
  check(dep.includes("\n    groups:\n") && dep.includes("docs/examples/ のsetup-nodeはDependabot対象外"),
    ".github/dependabot.yml にActionsのグループ化・例の手動同期注記がありません（判定67）");
  check(read("CONTRIBUTING.md").includes("docs/examples/github-actions-daily-report.yml")
    && read("CONTRIBUTING.md").includes("同じPRで手動でそろえてください"),
    "CONTRIBUTING.md にActions例の手動同期手順がありません（判定67）");
  // pack-mcpb出力先シンボリックリンク拒否（リンク先上書き防止）
  check(read("scripts/pack-mcpb.mjs").includes("lstatSync(out).isSymbolicLink()"),
    "scripts/pack-mcpb.mjs に出力先シンボリックリンクの拒否がありません（判定67）");
  // check-packはbin到達性（同梱＋shebang）まで見る
  check(read("scripts/check-pack.mjs").includes("for (const [name, target] of Object.entries(pkg.bin")
    && read("scripts/check-pack.mjs").includes("#!/usr/bin/env node"),
    "scripts/check-pack.mjs にbin到達性検査がありません（判定67）");
  // 定期レポート例: デフォルトブランチ必須・空Secretで無通知正常終了の明記
  const sched = read("docs/scheduled-report.md");
  const example = read("docs/examples/github-actions-daily-report.yml");
  check(sched.includes("デフォルトブランチ") && sched.includes("通知せず正常終了します")
    && example.includes("デフォルトブランチ上のworkflowでのみ定期実行されます")
    && example.includes("Secret未登録だと空文字になり、通知せず正常終了します"),
    "定期レポート例にデフォルトブランチ必須・空Secret時の無通知明記がありません（判定67）");
}

// 判定68 配布・文書の再発防止
{
  const ja = read("README.md"), en = read("README.en.md"), llms = read("llms.txt");
  const setup = read("docs/setup-guide.md");
  // D1: 空Issue無効化の下でも、脆弱性の詳細を書かずに非公開連絡先を
  // 希望できる専用テンプレートが代替経路として実際に使えること。
  // 旧形はSECURITY.mdが「とだけ投稿」と案内する一方、blank issueが
  // 無効で投稿先テンプレートが無く、連絡先リンクもSECURITY.mdへ戻る
  // 循環になっていた。
  const secTemplate = read(".github/ISSUE_TEMPLATE/security_contact.yml");
  check(secTemplate.includes("詳細・再現手順・トークン・個人情報は書かない")
    && secTemplate.includes("required: true"),
    ".github/ISSUE_TEMPLATE/security_contact.yml に詳細を書かない旨／必須確認がありません（判定68）");
  check(read("SECURITY.md").includes("security_contact.yml")
    && read(".github/ISSUE_TEMPLATE/config.yml")
      .includes("issues/new?template=security_contact.yml"),
    "SECURITY.md／Issueテンプレート設定がセキュリティ連絡先テンプレートへ案内していません（判定68）");
  // 質問テンプレートの版数欄は必須のため、未導入の質問でも
  // placeholderの版数をそのまま書かせず「未導入」と書けるようにする。
  check(read(".github/ISSUE_TEMPLATE/question.yml")
      .includes("まだ導入していない場合は「未導入」と書いてください"),
    ".github/ISSUE_TEMPLATE/question.yml 版数欄に未導入の場合の書き方がありません（判定68）");
  // D2: .mcpbは検証合格後にだけ最終出力先へrenameする（検証失敗時に
  // 壊れた束を残さず、既存の正常な束を上書きしない）。--helpも単独指定。
  const packMcpb68 = read("scripts/pack-mcpb.mjs");
  check(packMcpb68.includes('"pack", stage, tmpOut')
    && packMcpb68.includes("renameSync(tmpOut, out)")
    && !packMcpb68.includes('"pack", stage, out')
    && packMcpb68.includes("process.argv.length === 3"),
    "scripts/pack-mcpb.mjs が検証後rename（原子的な出力）／--help単独指定になっていません（判定68）");
  // D3: check-api-specの公式ホストはポートなし／443のみ
  // （daily-report／integration-testの送信先制限とそろえる）。
  check(read("scripts/check-api-spec.mjs")
      .includes('parsedUrl.port === "" || parsedUrl.port === "443"')
    && read("docs/api-coverage.md").includes("公式ホスト（ポートなし／443のみ）")
    && setup.includes("公式ホスト `apiv2.thebase.com`（ポートなし／443のみ）"),
    "scripts/check-api-spec.mjs の公式ホスト側ポート制限／文書明記がありません（判定68）");
  // D5: 版数固定は本パッケージだけを固定し、依存は互換範囲で解決される
  // （lockfileはtarballに同梱しないため、固定＝全依存固定ではない）。
  check(!(pkg.files ?? []).includes("package-lock.json"),
    "package.json files に package-lock.json が入っています（版数固定の依存解決の前提が変わります。文書を更新してください、判定68）");
  for (const [f, text, needle] of [
    ["README.md", ja, "固定できるのは本パッケージの版数で、依存パッケージは導入時に"],
    ["README.en.md", en, "Pinning fixes this package's version only; its dependencies are resolved at install time"],
    ["docs/setup-guide.md", setup, "固定できるのは本パッケージの版数で、依存パッケージは導入時に"],
    ["llms.txt", llms, "固定できるのは本パッケージの版数で、依存パッケージは導入時に互換範囲で解決される"],
  ]) check(text.includes(needle), `${f} に版数固定と依存解決の限定（${needle}）がありません（判定68）`);
  // D4: 文書内アンカー（相対リンク・GitHub blobリンク・紹介ページ内リンク）
  // の実在照合。従来はリンク先ファイルの実在だけで、見出し改名で
  // アンカーだけが切れても検出できなかった。
  const slugify = (raw) => raw.trim().toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/!?\[(.*?)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replace(/ /g, "-");
  const anchorsOf = (text) => {
    const anchors = new Set(), counts = new Map();
    let inFence = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
      if (!m) continue;
      const slug = slugify(m[1]);
      const n = counts.get(slug) ?? 0;
      counts.set(slug, n + 1);
      anchors.add(n === 0 ? slug : `${slug}-${n}`);
    }
    return anchors;
  };
  const anchorFiles = ["README.md", "README.en.md", "CONTRIBUTING.md", "SECURITY.md", "SUPPORT.md",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`)];
  const anchorCache = new Map(anchorFiles.map((f) => [f, anchorsOf(read(f))]));
  const normalizePath = (path) => {
    const parts = [];
    for (const part of path.split("/")) {
      if (part === "..") {
        if (parts.length && parts.at(-1) !== "..") parts.pop();
        else parts.push(".."); // リポジトリ外へ出るリンクは下で失敗させる
      } else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  };
  for (const f of anchorFiles) {
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    const text = read(f).replace(/```[\s\S]*?```/g, "");
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      const blob = target.match(/^https:\/\/(?:github\.com\/5himq\/base-mcp-jp\/blob\/main|raw\.githubusercontent\.com\/5himq\/base-mcp-jp\/main)\/([^#]+)(?:#(.+))?$/);
      if (blob) {
        const file = decodeURIComponent(blob[1]);
        // 判定73: アンカーの有無によらずリンク先ファイルの実在も見る
        // （CONTRIBUTING等、従来の実在検査の対象外だった文書を含む）。
        check(existsSync(join(root, file)),
          `${f} のGitHubリンク先 ${file} の実物がありません（判定73）`);
        if (blob[2] && anchorCache.has(file))
          check(anchorCache.get(file).has(decodeURIComponent(blob[2])),
            `${f} のGitHubリンク ${target} のアンカーが ${file} の見出しにありません（判定68）`);
        continue;
      }
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [relRaw, anchor] = target.split("#", 2);
      const rel = decodeURIComponent(relRaw);
      const file = rel ? normalizePath(dir ? `${dir}/${rel}` : rel) : f;
      // 判定73: アンカーなしの相対リンクも実在を検査する（従来は
      // アンカー付きだけを見ており、ファイル改名で切れても通っていた）。
      check(!file.startsWith("../") && file !== ".." && existsSync(join(root, file)),
        `${f} の相対リンク先 ${target} の実物がありません（判定73）`);
      if (anchor && anchorCache.has(file))
        check(anchorCache.get(file).has(decodeURIComponent(anchor)),
          `${f} の相対リンク ${target} のアンカーが ${file} の見出しにありません（判定68）`);
    }
  }
  {
    const ids = [...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    check(new Set(ids).size === ids.length,
      `index.html に重複した id があります（${ids.filter((x, i) => ids.indexOf(x) !== i).join(", ")}、判定68）`);
    for (const m of indexHtml.matchAll(/href="#([^"]+)"/g))
      check(ids.includes(m[1]), `index.html ページ内リンク #${m[1]} の id がありません（判定68）`);
  }
}

// 判定69 配布・文書の再発防止
{
  // D1: daily-report（利用者向けbin）の失敗は理由1行で終わり、
  // スタックトレース（ソース行・内部パス）を cron ログへ出さない。
  const daily69 = read("scripts/daily-report.mjs");
  check(daily69.includes("const failOneLine=")
    && daily69.includes('process.on("uncaughtException",failOneLine)')
    && daily69.includes("応答の解析に失敗しました"),
    "scripts/daily-report.mjs の失敗時1行エラー（スタックトレース抑制）がありません（判定69）");
  // D2: integration-test のカテゴリ件数は実際に配列だった側から数える
  // （categories が {} 等でも item_categories 側で合格し、旧形は
  // count=undefined と表示されていた）。
  check(read("scripts/integration-test.mjs")
      .includes("Array.isArray(d.categories) ? d.categories : d.item_categories"),
    "scripts/integration-test.mjs のカテゴリ件数が配列側から数えていません（判定69）");
  // D3: 空Secretで正常終了するのはWebhook側だけで、トークン側は
  // 未設定エラーになることを文書・例の両方で区別する。
  check(read("docs/scheduled-report.md")
      .includes("空文字のまま正常終了するのは `BASE_MCP_WEBHOOK_URL` 側だけ")
    && read("docs/scheduled-report.md")
      .includes("`BASE_ACCESS_TOKEN` が空文字・未登録の場合は未設定エラーで終了します")
    && read("docs/examples/github-actions-daily-report.yml")
      .includes("トークン用Secretが空の場合は未設定エラーで終了します"),
    "定期レポート文書・例の空Secret時の挙動（トークン/Webhookの区別）がありません（判定69）");
  // D4: Webhook受信のCLI通知は標準エラーへの種別ログだけであり、
  // 外部通知や差し替え可能なコールバックがあるように書かない。
  check(read("docs/webhook-receiver.md")
      .includes("標準エラーへイベント種別を1行ログするだけです")
    && !read("docs/webhook-receiver.md").includes("受信時にコールバックで通知できます"),
    "docs/webhook-receiver.md の受信通知の実態（標準エラーログのみ）が明記されていません（判定69）");
  // D5: api-coverage の安全な書き込みは第2群（v0.0.5追加分）も
  // 同じゲート必須であることを群の直下に明記する。
  check(read("docs/api-coverage.md")
      .includes("上の群と同じく `BASE_MCP_ENABLE_WRITE=1`＋`confirm: true` が必須"),
    "docs/api-coverage.md 安全な書き込み第2群のゲート明記がありません（判定69）");
  // D6: .mcpb の同名エントリ重複は許可集合照合前に拒否する
  // （ホスト側がどちらを読むか保証されないため）。
  check(read("scripts/pack-mcpb.mjs").includes("new Set(list).size !== list.length")
    && read("scripts/pack-mcpb.mjs").includes(".mcpb に重複したエントリがあります"),
    "scripts/pack-mcpb.mjs に重複エントリの拒否がありません（判定69）");
  // D7: direnv の .envrc（トークンを含み得る）を git／.mcpb の
  // 両除外に入れる。
  check(read(".gitignore").split(/\r?\n/).includes(".envrc")
    && read(".mcpbignore").split(/\r?\n/).includes(".envrc"),
    ".gitignore／.mcpbignore に .envrc の除外がありません（判定69）");
  // D8: 紹介ページのFAQ構造化データは本文と完全一致させる
  // （断片の needle 照合だけでは、片方だけの言い換え・数値変更を
  // 検出できなかった）。
  {
    const ldBlocks69 = [...indexHtml.matchAll(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/g)]
      .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } });
    const faqLd = ldBlocks69.find((x) => x?.["@type"] === "FAQPage");
    const faqSection = indexHtml.match(/<section id="faq"[\s\S]*?<\/section>/)?.[0] ?? "";
    const stripTags = (t) => t.replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
    const visible = [...faqSection.matchAll(/<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)]
      .map((m) => [stripTags(m[1]), stripTags(m[2])]);
    const structured = (faqLd?.mainEntity ?? [])
      .map((e) => [e.name, e.acceptedAnswer?.text]);
    check(visible.length > 0
      && JSON.stringify(visible) === JSON.stringify(structured),
      "index.html FAQ構造化データ（JSON-LD）が本文FAQと完全一致しません（判定69）");
  }
  // D9: 公開文書・配布メタデータに置換文字（U+FFFD。文字化けの
  // 痕跡）が混入していないこと。
  for (const f of ["README.md", "README.en.md", "llms.txt", "index.html",
      "SUPPORT.md", "SECURITY.md", "CONTRIBUTING.md", "CHANGELOG.md",
      "manifest.json", "server.json", "package.json",
      ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"))
        .map((n) => `docs/${n}`)])
    check(!read(f).includes("\uFFFD"),
      `${f} に置換文字（U+FFFD、文字化け）が含まれています（判定69）`);
}

// 判定70 配布・文書の再発防止
{
  const pack70 = read("scripts/pack-mcpb.mjs");
  // D1: ZIP終端レコードの件数だけを信じると、中央ディレクトリの
  // サイズで読む展開側にだけ見える余分なエントリを検証が見落とす。
  check(pack70.includes("centralOffset + centralSize !== eocd")
    && pack70.includes(".mcpb のZIP中央ディレクトリの件数・サイズが終端レコードと一致しません")
    && pack70.includes(".mcpb のZIPローカルヘッダと中央ディレクトリの名前が一致しません"),
    "scripts/pack-mcpb.mjs のZIP中央ディレクトリ厳密検証がありません（判定70）");
  // D2: 複写元シンボリックリンクは staging へリンク自体が入り、
  // pack側がリンク先を許可名で束へ入れる恐れがあるため拒否する。
  check(pack70.includes("st.isSymbolicLink()")
    && pack70.includes("が通常ファイルではありません（シンボリックリンクは拒否します）"),
    "scripts/pack-mcpb.mjs に複写元シンボリックリンクの拒否がありません（判定70）");
  // D3: pack-mcpb の検証失敗はスタックトレースでなく理由1行。
  check(pack70.includes("} catch (e) {")
    && pack70.includes("console.error(`エラー: ${e instanceof Error ? e.message : String(e)}`)"),
    "scripts/pack-mcpb.mjs の失敗時1行エラーがありません（判定70）");
  // D4: daily-report の未知引数は値を表示しない（本体CLIと同方針。
  // トークンを誤って渡してもログへ出さない）。応答形状異常は
  // TypeError生文や0件集計に倒さず形式異常で止める。
  const daily70 = read("scripts/daily-report.mjs");
  check(daily70.includes("未知の引数です（値は表示しません）")
    && !daily70.includes("未知の引数です: ${a}")
    && daily70.includes("BASE API応答の形式が想定と異なります（orders）")
    && daily70.includes("BASE API応答の形式が想定と異なります（items）")
    && read("docs/scheduled-report.md").includes("未知の引数の値は表示しません"),
    "scripts/daily-report.mjs の未知引数非表示／応答形状検査がありません（判定70）");
  // D5: check-api-spec の取得先差し替えが空文字なら、未設定として
  // 公式へ黙って倒さずエラーにする（設定ミスの隠蔽防止）。
  check(read("scripts/check-api-spec.mjs").includes("BASE_API_REFERENCE_URL が空文字です")
    && read("docs/api-coverage.md").includes("空文字・空白だけを設定した場合も未設定扱いにせずエラー終了します")
    && read("docs/setup-guide.md").includes("空文字・空白だけの場合も未設定扱いにせずエラー終了します"),
    "check-api-spec の空文字取得先エラー／文書明記がありません（判定70）");
  // D6: verify:distribution 単独でも manifest_version・Node互換宣言・
  // icon実寸の宣言一致を確認できること（check-docs依存にしない）。
  const sj70 = read("scripts/check-server-json.mjs");
  check(sj70.includes("manifest.json manifest_version は現行の 0.3 です")
    && sj70.includes("manifest.json compatibility.runtimes.node が package.json engines.node")
    && sj70.includes("icon.png の実寸が server.json icons.sizes（512x512）と一致しません"),
    "scripts/check-server-json.mjs の単独配布メタデータ検査が不足しています（判定70）");
  // D7: check-pack は npm pack 失敗時にnpm出力を失わず理由1行で終わり、
  // --json出力の形状異常も生のTypeErrorにしない。
  const cp70 = read("scripts/check-pack.mjs");
  check(cp70.includes("エラー: npm pack --dry-run が失敗しました")
    && cp70.includes("エラー: npm pack --dry-run --json の出力形式が想定と異なります"),
    "scripts/check-pack.mjs のnpm失敗時表示／出力形状検査がありません（判定70）");
  // D8: base.env.local のような接頭辞付き派生秘密ファイルも
  // git／.mcpb両除外と配布物混入禁止に入れる（.env.example例外は維持）。
  const gi70 = read(".gitignore").split(/\r?\n/);
  check(gi70.includes("*.env.*")
    && gi70.indexOf("*.env.*") < gi70.indexOf("!.env.example")
    && read(".mcpbignore").split(/\r?\n/).includes("*.env.*")
    && cp70.includes("[^/]*\\.env(\\..*)?")
    && pack70.includes("[^/]*\\.env(\\..*)?"),
    "*.env.* 形式の秘密ファイル除外が不足しています（判定70）");
  // D9: OG画像再生成はLinuxのNoto配置だけでなくmacOS/Windows標準
  // フォントも探し、保存は一時ファイル経由で既存画像を壊さない。
  const og70 = read("scripts/make-og-image.py");
  check(og70.indexOf("if len(sys.argv) > 1:") < og70.indexOf("from PIL import")
    && og70.includes("ヒラギノ角ゴシック W6.ttc")
    && og70.includes("C:/Windows/Fonts/YuGothB.ttc")
    && og70.includes("os.replace(tmp_path, ROOT / \"og-image.png\")")
    && read("CONTRIBUTING.md").includes("macOSのヒラギノ、Windowsの游ゴシック"),
    "scripts/make-og-image.py のフォント探索／原子的保存がありません（判定70）");
}

// 判定71 配布・文書の再発防止
{
  // D1: cron例の秘密情報ファイルは代入行だけでは子プロセスへ渡らない。
  // set -a で export を有効にしてから読み込む形を維持する。
  check(read("docs/scheduled-report.md").includes("set -a")
    && read("docs/scheduled-report.md").includes("代入だけでは子プロセスへ渡らない"),
    "docs/scheduled-report.md の秘密情報ファイル読み込み（set -a）がありません（判定71）");
  // D2: daily-report のトークンファイルは通常ファイルだけ読み
  // （FIFOで止まらない）、localhostでもhttp/https以外を許可しない。
  const daily71 = read("scripts/daily-report.mjs");
  check(daily71.includes("!st.isFile()||st.size>65536")
    && daily71.includes('bu.protocol==="http:"||bu.protocol==="https:"'),
    "scripts/daily-report.mjs のトークンファイル通常ファイル検査／localhostプロトコル制限がありません（判定71）");
  // D3: Windowsでは npm/npx（.cmd）を execFileSync で直接起動できない。
  // *-cli.js を node で起動する経路を check-pack／pack-mcpb 両方に置く。
  check(read("scripts/check-pack.mjs").includes('"npm-cli.js"')
    && read("scripts/pack-mcpb.mjs").includes("`${name}-cli.js`"),
    "check-pack／pack-mcpb のWindows向けnpm/npx起動経路がありません（判定71）");
  // D4: tarball同梱元シンボリックリンクは許可名でリンク先内容を
  // 入れる恐れがあるため、check-packでも通常ファイル検査をする。
  check(read("scripts/check-pack.mjs")
      .includes("が通常ファイルではありません（シンボリックリンクは拒否します）"),
    "scripts/check-pack.mjs に同梱元シンボリックリンクの拒否がありません（判定71）");
  // D5: .mcpb内のシンボリックリンク等特殊エントリと、依存配下の
  // .envrc/.npmrc・クライアント設定ファイル混入を拒否する。
  const pack71 = read("scripts/pack-mcpb.mjs");
  check(pack71.includes(".mcpb に通常ファイルでないエントリがあります")
    && pack71.includes("\\.envrc|\\.npmrc")
    && read("scripts/check-pack.mjs").includes("\\.envrc|\\.npmrc"),
    "pack-mcpb の特殊エントリ拒否／.envrc・.npmrc混入禁止が不足しています（判定71）");
}

// 判定72 配布・文書の再発防止
{
  const ja = read("README.md"), en = read("README.en.md");
  const ci = read(".github/workflows/ci.yml");
  // 1: --readonly の値付き形式（1/true/0/falseのみ）をCLI・help・setup-guideでそろえる
  check(read("src/cli.ts").includes("--readonly[=1|true|0|false]")
    && read("src/index.ts").includes("--readonly[=1|true|0|false]")
    && read("docs/setup-guide.md").includes("`--readonly=0` / `--readonly=false`（無効）も可で、それ以外の値は起動エラー"),
    "--readonly 値付き形式のCLI許可／help・setup-guide明記がそろっていません（判定72）");
  // 2: レシピで言及する書き込み系ツールには、そのレシピ内に
  // --readonly では登録されない前提注記があること（言及と注記の対応）
  {
    const recipes = read("docs/recipes.md");
    const sections = recipes.split(/^### レシピ/m).slice(1);
    check(sections.length >= 6, "docs/recipes.md のレシピ節が不足しています（判定72）");
    for (const rawSec of sections) {
      const sec = rawSec.split(/\n## /)[0]; // 次の大節（通知領域の導入等）の言及を混ぜない
      const title = sec.split("\n")[0];
      const mentioned = tools.filter((tool) => !readonlyTools.has(tool)
        && new RegExp("`" + tool + "`").test(sec));
      const noted = new Set();
      for (const line of sec.split("\n"))
        if (line.startsWith("**前提**") && line.includes("では登録されません"))
          for (const m of line.matchAll(/`([a-z0-9_]+)`/g)) noted.add(m[1]);
      for (const tool of mentioned)
        check(noted.has(tool),
          `docs/recipes.md レシピ${title} で言及する書き込み系ツール ${tool} に --readonly では登録されない前提注記がありません（判定72）`);
    }
  }
  // 3: 配布物実行スモークが verify:distribution とCI distribution にある
  {
    const smoke = read("scripts/check-distribution-smoke.mjs");
    check((pkg.scripts?.["verify:distribution"] ?? "").includes("check-distribution-smoke")
      && (pkg.scripts?.["verify:distribution:prebuilt"] ?? "").includes("check-distribution-smoke")
      && ci.includes("run: npm run check-distribution-smoke")
      && smoke.includes('"--dry-run"') && smoke.includes('"--self-test"')
      && smoke.includes("extractTarGz") && smoke.includes("extractZip"),
      "配布物実行スモーク（tarball両bin・.mcpb展開実行）が verify:distribution／CI にありません（判定72）");
  }
  // 4: dist許可集合の導出は .d.ts/.test.ts/.spec.ts を除き、tsconfigも除外する
  {
    const tsconfig = readJson("tsconfig.json");
    check(read("scripts/check-pack.mjs").includes('!f.endsWith(".d.ts")')
      && read("scripts/pack-mcpb.mjs").includes('!f.endsWith(".d.ts")')
      && read("scripts/check-pack.mjs").includes('!f.endsWith(".test.ts")')
      && read("scripts/pack-mcpb.mjs").includes('!f.endsWith(".spec.ts")')
      && (tsconfig.exclude ?? []).includes("src/**/*.d.ts")
      && (tsconfig.exclude ?? []).includes("src/**/*.test.ts")
      && (tsconfig.exclude ?? []).includes("src/**/*.spec.ts"),
      "check-pack/pack-mcpb のdist導出・tsconfig の .d.ts/.test.ts/.spec.ts 除外が不足しています（判定72）");
  }
  // 5: ツール/Prompt抽出は数字入り名前を取りこぼさない
  check(read("scripts/check-docs.mjs").includes('promptIf\\("[a-z0-9_]+",\\[')
    && read("scripts/check-docs.mjs").includes('registerTool|itemTool|orderTool|practicalItemTool)\\(\\s*"([a-z0-9_]+)"'),
    "scripts/check-docs.mjs のツール/Prompt抽出正規表現が数字入り名前に対応していません（判定72）");
  // 6: check-api-spec は HEAD/OPTIONS/TRACE の増減も検出する
  check(read("scripts/check-api-spec.mjs").includes("PATCH|HEAD|OPTIONS|TRACE"),
    "scripts/check-api-spec.mjs PATTERN に HEAD/OPTIONS/TRACE がありません（判定72）");
  // 8: server.json の解除不可明記を check-server-json が検査する
  check(read("scripts/check-server-json.mjs")
      .includes("この変数を0/falseにしても読み取り専用は解除されません"),
    "scripts/check-server-json.mjs に BASE_MCP_READONLY 解除不可の明記検査がありません（判定72）");
  // 9: 同梱文書へのREADMEリンクは相対（main最新を指さない）、方針文面も実態どおり
  {
    const bundled = ["README.md", "README.en.md", "SUPPORT.md", "SECURITY.md",
      "CHANGELOG.md", "LICENSE", "docs/tools.md", "docs/setup-guide.md", "docs/README.md"];
    for (const [f, text] of [["README.md", ja], ["README.en.md", en]])
      for (const b of bundled)
        check(!text.includes(`](https://github.com/5himq/base-mcp-jp/blob/main/${b})`),
          `${f} の同梱文書 ${b} へのリンクがmain最新を指しています（相対リンクにしてください。判定72）`);
    check((ja.includes("同梱文書（全ツール一覧") || ja.includes("npm tarballに同梱される文書"))
      && en.includes("links to documents bundled in the npm tarball"),
      "README日英の文書リンク方針が同梱文書=相対リンクの実態になっていません（判定72）");
  }
  // 10: 公開ゲートの作業ツリー清浄・HEAD一致検査と公開順序
  {
    const clean = read("scripts/check-clean-tree.mjs");
    const contrib = read("CONTRIBUTING.md");
    const order = ["**版上げ**", "**CI**", "**公開**", "**Release**", "**レジストリ**"]
      .map((n) => contrib.indexOf(n));
    check((pkg.scripts?.prepublishOnly ?? "").includes("check-clean-tree")
      && clean.includes("作業ツリー清浄・HEAD一致検査をスキップします")
      && clean.includes("@{upstream}")
      && contrib.includes("## 公開手順（順序）")
      && order.every((i) => i >= 0)
      && order.every((v, i) => i === 0 || order[i - 1] < v),
      "prepublishOnly の作業ツリー清浄検査／CONTRIBUTING公開順序（版上げ→CI→公開→Release→レジストリ）が不足しています（判定72）");
  }
  // 11: --doctor は実起動と同じ正規化・開発用env既知化で判定する
  check(read("src/practical.ts").includes('"BASE_API_REFERENCE_URL"')
    && read("src/practical.ts").includes("rawToolProfile?.trim().toLowerCase()"),
    "src/practical.ts doctor のプロファイル正規化／BASE_API_REFERENCE_URL既知化がありません（判定72）");
}

// 判定73 配布・文書の再発防止
{
  const ja = read("README.md"), en = read("README.en.md");
  // 1: shell例のプレースホルダは引用する（未引用の <...> は
  // リダイレクトとして解釈され、コピペで構文エラーになる）
  const shellDocs = ["README.md", "README.en.md",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md")).map((n) => `docs/${n}`)];
  for (const f of shellDocs)
    for (const m of read(f).matchAll(/```(?:bash|sh)\n([\s\S]*?)```/g))
      check(!/--print-config=<[^>]+>/.test(m[1]),
        `${f} のshell例に未引用の --print-config=<...> があります（引用してください。判定73）`);
  check(ja.includes('--print-config="<クライアント>"')
    && en.includes('--print-config="<client>"'),
    "README日英の --print-config 例が引用形式になっていません（判定73）");
  // 2: npm publish 時の prepack は再ビルドしない（検証済みdistを公開）
  check((pkg.scripts?.prepack ?? "") === "node scripts/prepack.mjs"
    && read("scripts/prepack.mjs").includes('process.env.npm_command === "publish"')
    && read("CONTRIBUTING.md").includes("scripts/prepack.mjs")
    && read(".mcpbignore").split(/\r?\n/).includes("scripts/prepack.mjs"),
    "prepack のpublish時再ビルド回避（scripts/prepack.mjs）が不足しています（判定73）");
  // 3: 配布物スモークの展開安全性と束の同一性
  {
    const smoke = read("scripts/check-distribution-smoke.mjs");
    for (const needle of ["seenFiles", "seenNames", "crc32", "uncompSize",
        "manifest.json（名前・版数・entry_point", "installedPkg.name !== pkg.name",
        "npm_config_cache", "lstatSync(src).isDirectory()",
        'name.includes("\\\\")'])
      check(smoke.includes(needle),
        `scripts/check-distribution-smoke.mjs に展開安全性／束の同一性検査 ${needle} がありません（判定73）`);
  }
  // 4: pack-mcpb 単独でも manifest 同一性を pack 前に検査する
  check(read("scripts/pack-mcpb.mjs")
      .includes("manifest.json（名前・版数・entry_point・--readonly引数・"),
    "scripts/pack-mcpb.mjs に manifest 同一性の事前検査がありません（判定73）");
  // 5: check-docs 自体の堅牢化（リンク実在・全scripts env走査・
  // PNG寸法の例外回避・.mcpbignore glob照合・1行エラー）
  {
    const self = read("scripts/check-docs.mjs");
    for (const needle of ["相対リンク先", "全scripts走査", '"IHDR"',
        "globToRegExp", "uncaughtException"])
      check(self.includes(needle),
        `scripts/check-docs.mjs に判定73の堅牢化 ${needle} がありません`);
  }
  // 6: 子プロセス出力上限と表示上限（上限エラーで理由が消えない）
  for (const f of ["scripts/check-clean-tree.mjs", "scripts/check-pack.mjs",
      "scripts/check-distribution-smoke.mjs"])
    check(read(f).includes("maxBuffer: 16 * 1024 * 1024"),
      `${f} に子プロセス出力上限（maxBuffer）の明示がありません（判定73）`);
  check(read("scripts/check-clean-tree.mjs").includes("lines.slice(0, 50)"),
    "scripts/check-clean-tree.mjs の未コミット表示上限がありません（判定73）");
  // 7: 秘密ファイル・一時ファイルの除外（ignoreと同梱禁止の両方）
  for (const f of [".gitignore", ".mcpbignore"]) {
    const lines = read(f).split(/\r?\n/);
    for (const pat of ["*.p12", "*.pfx", "*.keystore", "id_rsa*",
        "id_ed25519*", ".netrc", "auth.json", ".og-image-*.tmp.png"])
      check(lines.includes(pat), `${f} に ${pat} の除外がありません（判定73）`);
  }
  for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"])
    check(read(f).includes("p12|pfx|keystore") && read(f).includes("auth\\.json"),
      `${f} の秘密ファイル禁止に p12/pfx/keystore/auth.json がありません（判定73）`);
  // 8: 前提JSONの読込失敗は理由1行で終わる
  for (const f of ["scripts/check-pack.mjs", "scripts/check-server-json.mjs",
      "scripts/pack-mcpb.mjs", "scripts/check-distribution-smoke.mjs"])
    check(read(f).includes("を読めません（存在しないかJSONとして不正です）"),
      `${f} に前提JSON読込失敗の1行エラーがありません（判定73）`);
  // 9: check-api-spec は許可ホスト内のリダイレクトだけ追随する
  {
    const spec = read("scripts/check-api-spec.mjs");
    check(spec.includes("const allowedUrl") && spec.includes("hop >= 3")
      && spec.includes("許可されていないリダイレクト先へは追随しません"),
      "scripts/check-api-spec.mjs のリダイレクト許可検証がありません（判定73）");
  }
}

// 判定74 文書・配布の再発防止（候補1516〜1527）
{
  check(read("scripts/check-pack.mjs").includes("bin以外は拒否")
    && read("scripts/pack-mcpb.mjs").includes("実行ビットがあります"),
    "tarball/.mcpb のmode検査がありません（判定74 #1516）");
  check(read("scripts/check-clean-tree.mjs").includes("--no-skip-worktree"),
    "skip-worktree公開ゲートがありません（判定74 #1517）");
  check(read("src/practical.ts").includes("token_file_relative_path")
    && read("src/practical.ts").includes("audit_log_relative_path")
    && read("docs/setup-guide.md").includes("絶対パス")
    && read("README.md").includes("絶対パス推奨"),
    "token/audit相対パスのdoctor警告・文書がありません（判定74 #1518）");
  check(read("docs/mcpb-and-mock.md").includes('mktemp -d')
    && !read("docs/mcpb-and-mock.md").includes("/tmp/base-mcp-jp-mcpb"),
    ".mcpb展開例がmktemp形式になっていません（判定74 #1519）");
  check(read("scripts/pack-mcpb.mjs").includes(".. は使えません"),
    "pack-mcpb の .. トラバーサル拒否がありません（判定74 #1520）");
  const smoke74 = read("scripts/check-distribution-smoke.mjs");
  check(smoke74.includes("展開先の外を指しています")
    && smoke74.includes("MAX_EXTRACT_TOTAL_BYTES")
    && smoke74.includes("assertBundleMatchesSource"),
    "smokeのbin封じ込め・展開上限・古束検出がありません（判定74 #1521-1523）");
  check(read("docs/tools.md").includes("22件＝書き込み21件＋検証専用1件"),
    "validate_item_csvの分類算数がありません（判定74 #1524）");
  const llms74 = read("llms.txt");
  check(llms74.includes("## 同梱物の一覧") && llms74.includes("npm tarball同梱")
    && !/手順は docs\//.test(llms74) && !/記録は docs\//.test(llms74),
    "llms.txtの絶対URL・同梱一覧がありません（判定74 #1525）");
  const ci74 = read(".github/workflows/ci.yml");
  check(ci74.includes("Node 20でtarballを導入してbinを実行")
    && ci74.includes("20.0.0ちょうどの下限ではない"),
    "CI Node20導入検証・範囲明記がありません（判定74 #1526）");
  check(ci74.includes("base-mcp-jp-ci-api-spec")
    && ci74.includes("base-mcp-jp-ci-{0}-{1}"),
    "Actions concurrencyグループ名が明示されていません（判定74 #1527）");
}

// 判定75 文書・配布の再発防止（候補1553〜1561）
{
  const smoke75 = read("scripts/check-distribution-smoke.mjs");
  check(smoke75.includes('parts.includes(".")')
    && smoke75.includes("ローカルヘッダと中央ディレクトリの名前が一致しません"),
    "smokeの正規化重複・ローカルヘッダ名不一致の拒否がありません（判定75 #1553）");
  const pack75 = read("scripts/pack-mcpb.mjs");
  check(pack75.includes('nameParts.includes(".")')
    && pack75.includes("isAllowedDir"),
    "pack-mcpbのエントリ名正規化重複拒否・ディレクトリエントリ許可がありません（判定75 #1554）");
  check(pack75.includes("chmodSync(join(stage, f)"),
    "pack-mcpbのstaging mode正規化がありません（判定75 #1555）");
  check(read("scripts/check-server-json.mjs").includes("const asArray")
    && read("scripts/check-server-json.mjs").includes("server.json検証を実行できません"),
    "check-server-jsonの形状不正ガードがありません（判定75 #1556）");
  check(read("scripts/check-pack.mjs").includes("tarball同梱物チェックを実行できません")
    && read("scripts/check-pack.mjs").includes("Array.isArray(pkg.files)"),
    "check-packの前提形状ガードがありません（判定75 #1557）");
  check(!read("scripts/daily-report.mjs").includes('"en-CA"')
    && read("scripts/daily-report.mjs").includes("formatToParts")
    && read("scripts/check-docs.mjs").includes("todayParts"),
    "日付書式のen-CA依存が残っています（判定75 #1558）");
  check(read("scripts/check-clean-tree.mjs").includes('startsWith("refs/remotes/")'),
    "check-clean-treeのリモート追跡upstream判定がありません（判定75 #1559）");
  const en75 = read("README.en.md");
  check(en75.includes("BASE_MCP_AUDIT_HMAC_KEY")
    && en75.includes("absolute path"),
    "README.enの監査HMAC鍵・トークンファイル絶対パス案内がありません（判定75 #1560）");
  check(read(".github/workflows/ci.yml")
    .includes("node20-install/node_modules/.bin/base-mcp-jp-daily-report"),
    "CI Node20導入形のdaily-report bin実行がありません（判定75 #1561）");
}
// 判定76: 配布・文書方向の後戻り検出
{
  const daily76 = read("scripts/daily-report.mjs");
  check(daily76.includes("isUndispatched") && daily76.includes("detail?.cancelled")
    && daily76.includes("statusKey"),
    "daily-reportの本体判定追随（detail/shipped/状態正規化）がありません（判定76）");
  const smoke76 = read("scripts/check-distribution-smoke.mjs");
  check(smoke76.includes("countThisDisk") && smoke76.includes("off !== eocd")
    && smoke76.includes("暗号化されたエントリ"),
    "smokeのZIP中央ディレクトリ終端・暗号化検査がありません（判定76）");
  check(read("scripts/pack-mcpb.mjs").includes("env/user_configの明示集合")
    && smoke76.includes("env/user_configの明示集合"),
    "pack-mcpb/smokeのmanifest明示集合照合がありません（判定76）");
  const serverJson76 = read("scripts/check-server-json.mjs");
  check(serverJson76.includes('typeof e.isRequired === "boolean"')
    && serverJson76.includes('p.runtimeHint === "npx"')
    && serverJson76.includes("seenIdat"),
    "check-server-jsonの真偽値型・runtimeHint・PNG構造検査がありません（判定76）");
  check(read("scripts/check-pack.mjs").includes("bin が明示集合と一致しません"),
    "check-packのbin明示集合照合がありません（判定76）");
  check(read("scripts/check-api-spec.mjs").includes("extractEndpoints")
    && read("scripts/check-api-spec.mjs").includes("decodeEntities"),
    "check-api-specのHTML表記ゆれ抽出がありません（判定76）");
  check(read("scripts/integration-test.mjs").includes("rowsOk"),
    "integration-testの応答行形状検査がありません（判定76）");
  check(read("scripts/make-og-image.py").includes("os.chmod(tmp_path, 0o644)"),
    "make-og-imageの生成物mode正規化がありません（判定76）");
  const ci76 = read(".github/workflows/ci.yml");
  check((ci76.match(/npm ci --ignore-scripts/g) ?? []).length >= 3
    && !/^\s*- run: npm ci\s*$/m.test(ci76)
    && ci76.includes("config_toml"),
    "CIのinstall script遮断・print-config実パース検証がありません（判定76）");
  for (const f of [".gitignore", ".mcpbignore"])
    check(read(f).includes("*.crt") && read(f).includes(".aws/"),
      `${f} の証明書・認証ディレクトリ除外がありません（判定76）`);
}


// 判定77 配布・文書の再発防止（候補1636〜1651）
{
  // #1647 YAML/XML構文破損の最小検査（依存追加なし）:
  // YAMLはタブ字下げ・括弧対応・同一階層のキー重複、XMLはタグ対応と
  // 属性引用符、sitemap lastmodは実在日付（既存検査と二重化）。
  const yamlProblems = (text) => {
    const problems = [];
    const stack = []; // {indent, keys:Set}
    const brackets = [];
    let blockIndent = null;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const where = `${idx + 1}行目`;
      const indent = line.match(/^ */)[0].length;
      const content = line.trim();
      if (blockIndent !== null) {
        if (content === "" || indent > blockIndent) return; // ブロックスカラー内
        blockIndent = null;
      }
      if (/^\t/.test(line) || /^ +\t/.test(line))
        problems.push(`${where}: タブ字下げ`);
      if (content === "" || content.startsWith("#")) return;
      // 括弧対応（引用符・コメントの外だけ数える）
      let quote = null;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote === '"') { if (c === "\\") i++; else if (c === '"') quote = null; continue; }
        if (quote === "'") { if (c === "'") quote = null; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) break;
        if (c === "[" || c === "{") brackets.push(c);
        else if (c === "]" || c === "}") {
          const open = brackets.pop();
          if ((c === "]" && open !== "[") || (c === "}" && open !== "{"))
            problems.push(`${where}: 括弧の対応が壊れています`);
        }
      }
      const isList = content === "-" || content.startsWith("- ");
      const keyText = isList ? content.slice(2).trim() : content;
      const keyMatch = keyText.match(/^([^:\s][^:]*?):(\s|$)/);
      if (keyMatch) {
        const key = keyMatch[1].trim().replace(/^["']|["']$/g, "");
        const keyIndent = indent + (isList ? 2 : 0);
        if (isList) while (stack.length && stack[stack.length - 1].indent >= keyIndent) stack.pop();
        while (stack.length && stack[stack.length - 1].indent > keyIndent) stack.pop();
        const top = stack[stack.length - 1];
        if (top && top.indent === keyIndent) {
          if (top.keys.has(key)) problems.push(`${where}: キー ${key} が重複しています`);
          top.keys.add(key);
        } else {
          stack.push({ indent: keyIndent, keys: new Set([key]) });
        }
        if (/:\s*[|>][+-]?\s*(#.*)?$/.test(line)) blockIndent = indent;
      }
    });
    if (brackets.length > 0) problems.push("括弧が閉じていません");
    return problems;
  };
  const yamlFiles = [".github/workflows/ci.yml", ".github/dependabot.yml",
    "_config.yml",
    ...readdirSync(join(root, ".github/ISSUE_TEMPLATE"))
      .filter((n) => n.endsWith(".yml")).sort()
      .map((n) => `.github/ISSUE_TEMPLATE/${n}`),
    ...readdirSync(join(root, "docs/examples"))
      .filter((n) => /\.ya?ml$/.test(n)).sort()
      .map((n) => `docs/examples/${n}`)];
  for (const f of yamlFiles)
    for (const problem of yamlProblems(read(f)))
      check(false, `${f} のYAML構文が壊れています: ${problem}（判定77 #1647）`);

  const xmlProblems = (text) => {
    const problems = [];
    const stack = [];
    const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/?[A-Za-z_][\w:.-]*(?:\s[^<>]*?)?\/?>/g;
    let last = 0;
    for (const m of text.matchAll(tokenRe)) {
      if (text.slice(last, m.index).includes("<"))
        problems.push("タグとして読めない < があります");
      last = m.index + m[0].length;
      const tag = m[0];
      if (tag.startsWith("<!--") || tag.startsWith("<![CDATA[")
          || tag.startsWith("<?") || tag.startsWith("<!")) continue;
      const name = tag.match(/^<\/?([A-Za-z_][\w:.-]*)/)[1];
      const attrText = tag.replace(/^<\/?[A-Za-z_][\w:.-]*/, "").replace(/\/?>$/, "");
      if ((attrText.match(/"/g) ?? []).length % 2 !== 0
          || (attrText.match(/'/g) ?? []).length % 2 !== 0)
        problems.push(`${name} の属性引用符が閉じていません`);
      if (tag.startsWith("</")) {
        if (stack.pop() !== name) problems.push(`閉じタグ </${name}> が開きタグと対応しません`);
      } else if (!tag.endsWith("/>")) stack.push(name);
    }
    if (text.slice(last).includes("<")) problems.push("タグとして読めない < があります");
    if (stack.length > 0) problems.push(`閉じていないタグがあります: ${stack.join(", ")}`);
    return problems;
  };
  for (const problem of xmlProblems(read("sitemap.xml")))
    check(false, `sitemap.xml のXML構文が壊れています: ${problem}（判定77 #1647）`);
  for (const m of read("sitemap.xml").matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) {
    const d = m[1];
    check(/^\d{4}-\d{2}-\d{2}$/.test(d)
      && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d,
      `sitemap.xml lastmod ${d} が実在する日付ではありません（判定77 #1647）`);
  }

  // #1645 クライアント設定の除外漏れ（素のmcp.json・階層非依存）
  for (const f of [".gitignore", ".mcpbignore"]) {
    const lines = read(f).split(/\r?\n/);
    for (const entry of ["mcp.json", "**/mcp.json", "**/.cursor/mcp.json",
        "**/.vscode/mcp.json", "**/.mcp.json", "**/claude_desktop_config.json",
        "**/cline_mcp_settings.json", "**/.codex/config.toml",
        "**/.gemini/settings.json", "**/mcp_config.json"])
      check(lines.includes(entry),
        `${f} にクライアント設定 ${entry} の除外がありません（判定77 #1645）`);
  }
  for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"])
    check(read(f).includes("mcp\\.json") && read(f).includes("(\\.cursor|\\.vscode|\\.codex|\\.gemini)"),
      `${f} の禁止正規表現に素のmcp.json・階層非依存クライアント設定がありません（判定77 #1645）`);

  // #1649 OG画像の生成元ずれ（PNGテキストチャンクのハッシュ照合）
  {
    const png = readFileSync(join(root, "og-image.png"));
    let embedded = null;
    for (let off = 8; off + 12 <= png.length;) {
      const len = png.readUInt32BE(off);
      const type = png.toString("ascii", off + 4, off + 8);
      if (off + 12 + len > png.length) break;
      if (type === "tEXt") {
        const data = png.subarray(off + 8, off + 8 + len);
        const nul = data.indexOf(0);
        if (nul > 0 && data.toString("latin1", 0, nul) === "base-mcp-jp:og-source-sha256")
          embedded = data.toString("latin1", nul + 1);
      }
      off += 12 + len;
      if (type === "IEND") break;
    }
    const actual = createHash("sha256")
      .update(readFileSync(join(root, "scripts/og-image-source.txt"))).digest("hex");
    check(embedded === actual,
      "og-image.png の生成元ハッシュが scripts/og-image-source.txt と一致しません（python3 scripts/make-og-image.py で再生成してください。判定77 #1649）");
    check(read("scripts/make-og-image.py").includes("og-source-sha256"),
      "scripts/make-og-image.py に生成元ハッシュ埋め込みがありません（判定77 #1649）");
  }

  // #1650 Pages公開範囲は6ファイルだけ（_config.yml excludeとルート実物照合）
  {
    const publicFiles = ["index.html", "llms.txt", "icon.png",
      "og-image.png", "sitemap.xml", "robots.txt"];
    const config = read("_config.yml");
    const exclude = [...config.matchAll(/^ {2}- (.+)$/gm)].map((m) => m[1].trim());
    for (const f of publicFiles)
      check(!exclude.includes(f), `_config.yml が公開対象 ${f} を除外しています（判定77 #1650）`);
    for (const entry of readdirSync(root)) {
      // gitignore対象の秘密・一時ファイルはリポジトリに入らないため対象外
      if (entry === ".git" || entry === "_config.yml" || publicFiles.includes(entry)
          || /\.(mcpb|tgz|log|jsonl|pem|key|p12|pfx|keystore|crt|cer|der|jks|kdbx)$/.test(entry)
          || /^\.env(\..*)?$/.test(entry) || /\.env(\..*)?$/.test(entry)
          || entry.startsWith("credentials") || entry === "auth.json"
          || entry === ".envrc" || entry === ".npmrc" || entry === ".netrc"
          || entry === "mcp.json" || entry === ".mcp.json"
          || entry === "claude_desktop_config.json"
          || entry === "cline_mcp_settings.json" || entry === "mcp_config.json"
          || [".cursor", ".vscode", ".codex", ".gemini", ".aws", ".ssh",
              ".gnupg", "coverage"].includes(entry)) continue;
      check(exclude.includes(entry),
        `_config.yml の exclude に ${entry} がありません（Pages公開範囲は6ファイルだけ。判定77 #1650）`);
    }
    const contrib = read("CONTRIBUTING.md");
    check(contrib.includes("404になることを確認します")
      && contrib.includes("公開範囲を6ファイルだけに保つ"),
      "CONTRIBUTING.md にPages対象外404確認手順がありません（判定77 #1650）");
    // #1651 Release文テンプレート: 生成結果の引数を版付きへ書き換える
    check(contrib.includes("引数の `base-mcp-jp` を版付きの `base-mcp-jp@<版数>` へ書き換えてください"),
      "CONTRIBUTING.md Release文テンプレートに生成結果の引数を版付きへ書き換える旨がありません（判定77 #1651）");
  }

  // その他候補の後戻り検出（実装の所在を文字列で固定する）
  check(read("scripts/check-server-json.mjs").includes("checkAllowedKeys")
    && read("scripts/check-server-json.mjs").includes("未知フィールド"),
    "check-server-jsonの未知フィールド拒否がありません（判定77 #1636）");
  for (const f of ["scripts/check-server-json.mjs", "scripts/check-docs.mjs",
      "scripts/pack-mcpb.mjs"])
    check(read(f).includes("findDuplicateJsonKeys"),
      `${f} の配布JSON重複キー検出がありません（判定77 #1637）`);
  check(read("scripts/check-api-spec.mjs").includes("<template")
    && read("scripts/check-api-spec.mjs").includes("半数未満"),
    "check-api-specのtemplate/noscript/コメント除外・抽出割合検査がありません（判定77 #1639）");
  const smoke77 = read("scripts/check-distribution-smoke.mjs");
  check(smoke77.includes("assertBundleComplete") && smoke77.includes("欠落:")
    && smoke77.includes("ustar") && smoke77.includes("ディレクトリエントリのサイズが0ではありません")
    && smoke77.includes("filenameは封じ込めた期待名ちょうど"),
    "smokeの同梱欠落双方向照合・tar/zip展開検査・npm pack形状検査が不足しています（判定77 #1640/#1641/#1648）");
  check(read("scripts/pack-mcpb.mjs").includes("zipCrc32")
    && read("scripts/pack-mcpb.mjs").includes("seenNormalized"),
    "pack-mcpb単独ZIP検証のCRC・正規化重複検査がありません（判定77 #1642）");
  check(read("scripts/check-pack.mjs").includes("CRLF shebangは不合格"),
    "check-packのCRLF shebang拒否がありません（判定77 #1643）");
  check(read(".github/workflows/ci.yml").includes("明示集合ちょうどで")
    && read(".github/workflows/ci.yml").includes('eq(s.args,["-y","--ignore-scripts","base-mcp-jp","--readonly"])'),
    "CI print-configスモークの明示集合照合がありません（判定77 #1644）");
  check(read("scripts/check-clean-tree.mjs").includes("--allow-skip")
    && read("scripts/check-clean-tree.mjs").includes("detached HEAD")
    && read("scripts/check-clean-tree.mjs").includes("ls-remote"),
    "check-clean-treeのdetached/upstream既定失敗・明示フラグがありません（判定77 #1646）");
}


// 判定78 配布・文書の再発防止
{
  const ja = read("README.md"), en = read("README.en.md");
  const contrib = read("CONTRIBUTING.md");
  const ci = read(".github/workflows/ci.yml");

  // 1: 利用者導入はinstall scriptを実行しない形（npx --ignore-scripts）。
  // README設定例・docs/examples・daily-report案内・テンプレートまで走査し、
  // 旧形式（--ignore-scriptsなし）の残存を拒否する。
  const npxFiles = ["README.md", "README.en.md", "CONTRIBUTING.md",
    "SUPPORT.md", "SECURITY.md", "llms.txt", "index.html", "manifest.json",
    "docs/examples/github-actions-daily-report.yml",
    ".github/ISSUE_TEMPLATE/bug_report.yml",
    ".github/ISSUE_TEMPLATE/question.yml",
    ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"))
      .map((n) => `docs/${n}`)];
  for (const f of npxFiles) {
    const text = read(f);
    check(!/npx -y (?:base-mcp-jp|--package)/.test(text)
      && !/\["-y", "base-mcp-jp/.test(text),
      `${f} にinstall scriptを実行する旧npx形式が残っています（npx -y --ignore-scripts 形式にしてください。判定78）`);
  }
  check(ja.includes("npx -y --ignore-scripts")
    && ja.includes("install scriptを実行せずに取得・起動する形")
    && en.includes("without running dependency install scripts"),
    "README日英に--ignore-scripts導入形式の説明がありません（判定78）");
  check(read("docs/examples/github-actions-daily-report.yml")
      .includes(`npx -y --ignore-scripts --package base-mcp-jp@${version} base-mcp-jp-daily-report`),
    "docs/examples の定期レポートが--ignore-scripts形式ではありません（判定78）");
  check(contrib.includes("npm ci --ignore-scripts")
    && !/npm ci(?! --ignore-scripts)/.test(contrib),
    "CONTRIBUTING.md のnpm ciが--ignore-scripts形式にそろっていません（判定78）");
  check(read("scripts/pack-mcpb.mjs").includes('"-y", "--ignore-scripts", MCPB_CLI'),
    "pack-mcpb の外部CLI取得が--ignore-scripts形式ではありません（判定78）");

  // 2/3: check-clean-treeの同梱物追跡・同一性・CI結論の機械確認
  const cleanTree = read("scripts/check-clean-tree.mjs");
  for (const needle of ["無視された未追跡の同梱ファイル",
      "HEADに追跡されていません", "内容がHEADと一致しません",
      "公開はmainブランチから", "origin URLが正規リポジトリ",
      "CI合格を確認できません", "CHECK_CLEAN_TREE_CI_API_BASE"])
    check(cleanTree.includes(needle),
      `scripts/check-clean-tree.mjs に判定78の検査（${needle}）がありません`);
  check(contrib.includes("無視された未追跡ファイルの混入防止")
    && contrib.includes("GitHub APIで確認"),
    "CONTRIBUTING.md 公開手順に同梱物追跡・CI結論の機械確認がありません（判定78）");

  // 4/5/6/7: smoke環境最小化・明示許可集合・manifest厳格化・ZIP・拡張子
  const smoke = read("scripts/check-distribution-smoke.mjs");
  for (const needle of ["EXPECTED_TARBALL_FILES", "npm_config_cache",
      "子プロセス環境は許可集合だけに最小化",
      "manifest単独でも入口引数・readonly・トークンenv宣言",
      "開始ディスク番号が0ではありません", "名前と種別が一致しません",
      "中央／ローカルヘッダのフラグが一致しません",
      "拡張子は未対応です"])
    check(smoke.includes(needle),
      `scripts/check-distribution-smoke.mjs に判定78の検査（${needle}）がありません`);
  check(!smoke.includes("Object.entries(process.env).filter"),
    "smokeの子プロセス環境が親環境の引き継ぎに戻っています（判定78）");
  for (const f of ["scripts/check-pack.mjs", "scripts/pack-mcpb.mjs"])
    check(read(f).includes("拡張子は未対応です")
      && read(f).includes("secrets?"),
      `${f} に未対応拡張子拒否・secrets系禁止がありません（判定78）`);
  check(read("scripts/pack-mcpb.mjs")
      .includes("開始ディスク番号が0ではありません"),
    "pack-mcpb のZIP開始ディスク番号検査がありません（判定78）");

  // 8/9/13/14: api-spec非表示除外・パス正規化、識別子型、通知先事前検証
  const apiSpec = read("scripts/check-api-spec.mjs");
  check(apiSpec.includes("stripHiddenElements")
    && apiSpec.includes("%7b") && apiSpec.includes("[.\\/,;:]+$"),
    "check-api-specの非表示要素除外・パス正規化がありません（判定78）");
  check(read("scripts/integration-test.mjs").includes("const isIdentifier"),
    "integration-testの識別子型検査がありません（判定78）");
  const daily = read("scripts/daily-report.mjs");
  check(daily.includes("通知先（BASE_MCP_WEBHOOK_URL）はAPI取得前に検証")
    && daily.includes("空白のみは未設定扱いに統一"),
    "daily-reportの通知先事前検証がありません（判定78）");

  // 10: PNG未知必須チャンク・IDAT連続性（両検査）
  for (const f of ["scripts/check-server-json.mjs", "scripts/check-docs.mjs"])
    check(read(f).includes("idatEnded")
      && read(f).includes("未知必須チャンク"),
      `${f} のPNG未知必須チャンク・IDAT連続性検査がありません（判定78）`);

  // 11: タイトル付き・参照形式・HTML <a href> のリンク切れ検出
  {
    const slugify78 = (raw) => raw.trim().toLowerCase()
      .replace(/<[^>]+>/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
      .replace(/ /g, "-");
    const anchorsOf78 = (text) => {
      const anchors = new Set(), counts = new Map();
      let inFence = false;
      for (const line of text.split(/\r?\n/)) {
        if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
        if (inFence) continue;
        const m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
        if (!m) continue;
        const slug = slugify78(m[1]);
        const n = counts.get(slug) ?? 0;
        counts.set(slug, n + 1);
        anchors.add(n === 0 ? slug : `${slug}-${n}`);
      }
      return anchors;
    };
    const linkFiles78 = ["README.md", "README.en.md", "CONTRIBUTING.md",
      "SECURITY.md", "SUPPORT.md",
      ...readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md"))
        .map((n) => `docs/${n}`)];
    const anchorCache78 = new Map(
      linkFiles78.map((f) => [f, anchorsOf78(read(f))]));
    const bundled78 = [...(pkg.files ?? []), "docs/README.md", "package.json"];
    const isBundled78 = (path) =>
      bundled78.some((b) => path === b || path.startsWith(`${b}/`));
    const normalizePath78 = (path) => {
      const parts = [];
      for (const part of path.split("/")) {
        if (part === "..") {
          if (parts.length && parts.at(-1) !== "..") parts.pop();
          else parts.push("..");
        } else if (part && part !== ".") parts.push(part);
      }
      return parts.join("/");
    };
    const normRef = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
    for (const f of linkFiles78) {
      const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
      const text = read(f).replace(/```[\s\S]*?```/g, "");
      const targets = [];
      // インライン（タイトル付き・山括弧形式を含む）
      for (const m of text.matchAll(
          /\]\(\s*(<[^>\s]+>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g))
        targets.push(m[1].replace(/^<|>$/g, ""));
      // 参照形式（定義＋使用。定義のない使用は切れとして検出）
      const defs = new Map();
      for (const m of text.matchAll(
          /^\[([^\]]+)\]:\s*(<[^>\s]+>|\S+)(?:\s+.*)?$/gm)) {
        if (m[1].startsWith("^")) continue;
        defs.set(normRef(m[1]), m[2].replace(/^<|>$/g, ""));
      }
      for (const m of text.matchAll(/\[([^\]]+)\]\[([^\]]*)\]/g)) {
        const ref = normRef(m[2] || m[1]);
        if (defs.has(ref)) targets.push(defs.get(ref));
        else check(false,
          `${f} の参照リンク [${m[2] || m[1]}] の定義がありません（判定78）`);
      }
      // HTML <a href>
      for (const m of text.matchAll(
          /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
        targets.push(m[1] ?? m[2] ?? m[3]);
      for (const target of targets) {
        if (!target || /^(mailto:|tel:)/.test(target)) continue;
        const blob = target.match(
          /^https:\/\/(?:github\.com\/5himq\/base-mcp-jp\/blob\/main|raw\.githubusercontent\.com\/5himq\/base-mcp-jp\/main)\/([^#]+)(?:#(.+))?$/);
        if (blob) {
          const file = decodeURIComponent(blob[1]);
          check(existsSync(join(root, file)),
            `${f} のGitHubリンク先 ${file} の実物がありません（判定78）`);
          if (blob[2] && anchorCache78.has(file))
            check(anchorCache78.get(file).has(decodeURIComponent(blob[2])),
              `${f} のGitHubリンク ${target} のアンカーがありません（判定78）`);
          continue;
        }
        if (/^https?:/.test(target)) continue;
        const [relRaw, anchor] = target.split("#", 2);
        let rel;
        try { rel = decodeURIComponent(relRaw); } catch { rel = relRaw; }
        const file = rel ? normalizePath78(dir ? `${dir}/${rel}` : rel) : f;
        check(!file.startsWith("../") && file !== ".."
          && existsSync(join(root, file)),
          `${f} のリンク先 ${target} の実物がありません（タイトル付き・参照形式・HTML形式含む。判定78）`);
        if (anchor && anchorCache78.has(file)) {
          let decodedAnchor = anchor;
          try { decodedAnchor = decodeURIComponent(anchor); } catch { /* 生のまま */ }
          check(anchorCache78.get(file).has(decodedAnchor),
            `${f} のリンク ${target} のアンカーが ${file} の見出しにありません（判定78）`);
        }
        if (rel && isBundled78(f))
          check(isBundled78(file),
            `${f} の相対リンク ${target} は同梱物に無くtarball内で切れます（判定78）`);
      }
    }
  }

  // 12: 秘密ファイル除外の大文字小文字対応・secrets系
  for (const f of [".gitignore", ".mcpbignore"]) {
    const lines = read(f).split(/\r?\n/);
    for (const entry of ["[Ss]ecrets.json", "[Tt]oken.json", "*.ppk",
        "*.[Pp][Ee][Mm]", "[Aa]uth.json", "[Cc]redentials*",
        "[Mm][Cc][Pp].json"])
      check(lines.includes(entry),
        `${f} に秘密ファイル除外 ${entry} がありません（判定78）`);
  }

  // 15: CI push/PR重複回避と開発Node下限ジョブ
  check(ci.includes("push:\n    branches: [main]")
    && ci.includes("dev-node-floor:")
    && ci.includes("node-version-file: .nvmrc"),
    "CIのpush main限定・開発Node下限ジョブがありません（判定78）");
  check(contrib.includes("pushイベントのCIは")
    && contrib.includes("開発用Node下限（`.nvmrc` の値"),
    "CONTRIBUTING.md CI検証範囲にpush限定・開発Node下限がありません（判定78）");

  // 16: 型検査範囲の機械明示とpackageManager宣言
  check(pkg.scripts?.typecheck
      === "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.scripts.json",
    "package.json typecheckがsrc＋scriptsの明示範囲になっていません（判定78）");
  check(JSON.stringify(readJson("tsconfig.json").include) === JSON.stringify(["src"])
    && JSON.stringify(readJson("tsconfig.scripts.json").include)
      === JSON.stringify(["scripts/*.mjs"])
    && readJson("tsconfig.scripts.json").compilerOptions?.checkJs === true,
    "tsconfigの型検査範囲（src／scripts）が明示されていません（判定78）");
  check(/^npm@\d+\.\d+\.\d+$/.test(pkg.packageManager ?? ""),
    "package.json にpackageManager（npm@版数）の宣言がありません（判定78）");
  check(contrib.includes("型検査（`npm run typecheck`）の範囲は")
    && contrib.includes("`test/` は型検査の範囲外です")
    && contrib.includes("`packageManager` 宣言が正本"),
    "CONTRIBUTING.md に型検査範囲・packageManagerの明示がありません（判定78）");

  // 17: Pages _config.yml の上書きキーを許可集合で縛る
  {
    const config = read("_config.yml");
    const topKeys = [...config.matchAll(/^([A-Za-z0-9_-]+):/gm)]
      .map((m) => m[1]);
    for (const key of topKeys)
      check(key === "exclude",
        `_config.yml に許可されていないキー ${key} があります（include等で公開範囲を上書きしないでください。判定78）`);
    check(topKeys.filter((k) => k === "exclude").length === 1,
      "_config.yml のexcludeは1件ちょうどにしてください（判定78）");
    const exclude = [...config.matchAll(/^ {2}- (.+)$/gm)]
      .map((m) => m[1].trim());
    check(new Set(exclude).size === exclude.length,
      "_config.yml のexcludeに重複があります（判定78）");
  }
}

if (errors.length > 0) {
  console.error(`docs整合性チェック失敗（${errors.length}件）:`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`docs整合性チェック合格: v${version} / ${toolCount}ツール / 環境変数${envNames.length}件`);
