#!/usr/bin/env node
/**
 * docs整合性チェック（#98）。
 * package.json の版数を正とし、server.ts / manifest.json / server.json /
 * README.md / README.en.md / index.html / CHANGELOG.md の版数・ツール数・
 * ツール名の記載漏れを照合する。不整合があれば exit 1。
 * 使い方: node scripts/check-docs.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const errors = [];
const check = (cond, message) => { if (!cond) errors.push(message); };

const pkg = readJson("package.json");
const version = pkg.version;
const serverTs = read("src/server.ts");
const tools = [...new Set([...serverTs.matchAll(/(?:registerTool|itemTool|orderTool|practicalItemTool)\(\s*"([a-z_]+)"/g)].map((m) => m[1]))].sort();
const toolCount = tools.length;

check(serverTs.includes(`SERVER_VERSION = "${version}"`), `src/server.ts の SERVER_VERSION が ${version} ではありません`);
check(readJson("manifest.json").version === version, `manifest.json の version が ${version} ではありません`);

const serverJson = readJson("server.json");
check(serverJson.version === version, `server.json の version が ${version} ではありません`);
check(serverJson.packages?.[0]?.version === version, `server.json packages[0].version が ${version} ではありません`);
check(typeof serverJson.description === "string" && serverJson.description.length <= 100,
  `server.json description は100文字以内です（現在${serverJson.description?.length}文字）`);
check(Boolean(serverJson.websiteUrl), "server.json に websiteUrl がありません");

// 環境変数全件（src/ で使う具体名。BASE_MCP_TOKEN_<ALIAS> のような動的名は除く）
const srcAll = readdirSync(join(root,"src")).filter(f=>f.endsWith(".ts")).map((n) => read(`src/${n}`)).join("\n"); // #296 全src走査
const envNames = [...new Set([...srcAll.matchAll(/\b(BASE_(?:MCP|ACCESS|API)_[A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]))]
  .filter((n) => n !== "BASE_MCP_TOKEN_" && n !== "BASE_MCP_TOKEN_SUB");
const serverEnv = new Set((serverJson.packages?.[0]?.environmentVariables ?? []).map((e) => e.name));
for (const name of envNames) {
  check(serverEnv.has(name), `server.json environmentVariables に ${name} がありません`);
}

for (const [file, countPattern] of [
  ["README.md", new RegExp(`${toolCount}ツール`)],
  ["README.en.md", new RegExp(`${toolCount} tools`)],
  ["index.html", new RegExp(`${toolCount}ツール`)],
]) {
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
  check(/Prompts ?8件/.test(t) && /Resources ?3件/.test(t), `${f} の Prompts/Resources 件数が現行（8/3+template）と一致しません`);
}
for (const f of ["docs/setup-guide.md","SECURITY.md","README.md","README.en.md"]) {
  check(!/npm公開準備中|npm publishing is in preparation/.test(read(f)), `${f} に旧情報（npm公開準備中）が残っています`);
}
check(!read("README.md").includes("](docs/"), "README.md にtarballで切れる相対docsリンクが残っています");
check(!(pkg.files||[]).includes("scripts"), "package.json files に scripts 全体が含まれています（リポジトリ前提スクリプト同梱防止）");

// 内部資料の混入防止: docs/ 直下の .md は全て docs/README.md の案内に掲載必須
{
  const index = read("docs/README.md");
  for (const f of readdirSync(join(root, "docs")).filter((n) => n.endsWith(".md") && n !== "README.md")) {
    check(index.includes(`(${f})`), `docs/${f} が docs/README.md の案内にありません（内部資料はリポジトリ外へ）`);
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
  check(ja.includes("注文0件") && ja.includes("実ショップで実行していません"),
    "README.md の実測限界に実測範囲（注文0件）と書き込み未実測の明記がありません");
  const common = [...profileTs.match(/const COMMON = \[(.*?)\]/s)[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  for (const name of ["catalog", "orders", "analytics", "marketing"]) {
    const body = profileTs.match(new RegExp(`${name}: \\[([\\s\\S]*?)\\n  \\]`))[1];
    const count = new Set([...common, ...[...body.matchAll(/"([a-z_]+)"/g)].map((m) => m[1])]).size;
    check(ja.includes("\`" + name + "\` | " + count), `README.md のプロファイル ${name} 件数が実数 ${count} と一致しません`);
    check(en.includes("\`" + name + "\` " + count), `README.en.md のプロファイル ${name} 件数が実数 ${count} と一致しません`);
  }
  check(typeof pkg.description === "string" && pkg.description.length <= 100 && pkg.description.startsWith("BASE"),
    "package.json description は BASE で始まる100文字以内にしてください（npm検索で切れるため）");
  for (const kw of ["mcp", "base", "在庫管理", "未発送", "売上集計", "ネットショップ"]) {
    check((pkg.keywords ?? []).includes(kw), `package.json keywords に必須語 ${kw} がありません`);
  }
  check(!(pkg.keywords ?? []).includes("thebase"), "package.json keywords に旧称由来の語 thebase が残っています（表記はBASEのみ）");
  const contrib = read("CONTRIBUTING.md");
  for (const head of ["### 変わったこと", "### 互換性", "### 検証", "### 既知の限界", "### 導入・更新"]) {
    check(contrib.includes(head), `CONTRIBUTING.md のRelease文テンプレートに ${head} がありません`);
  }
}
if (errors.length > 0) {
  console.error(`docs整合性チェック失敗（${errors.length}件）:`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`docs整合性チェック合格: v${version} / ${toolCount}ツール / 環境変数${envNames.length}件`);
