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
  check(/Prompts ?8件/.test(t) && /Resources ?4件/.test(t), `${f} の Prompts/Resources 件数が現行（8/4）と一致しません`);
}
for (const f of ["docs/setup-guide.md","SECURITY.md","README.md","README.en.md"]) {
  check(!/npm公開準備中|npm publishing is in preparation/.test(read(f)), `${f} に旧情報（npm公開準備中）が残っています`);
}
check(!read("README.md").includes("](docs/"), "README.md にtarballで切れる相対docsリンクが残っています");
check(!(pkg.files||[]).includes("scripts"), "package.json files に scripts 全体が含まれています（リポジトリ前提スクリプト同梱防止）");

check(!/catch\{\}/.test(serverTs), "src/server.ts に失敗を握り潰す catch{} があります（#263）");
check(serverTs.includes("details_stats"), "src/server.ts に details_stats 開示がありません（#256）");
// #253: fetchOrdersのtruncatedを捨てる呼び出しを禁止（途中集計の未開示防止）
check(!/const \{ orders \} = await fetchOrders/.test(serverTs), "src/server.ts に truncated を捨てる fetchOrders 呼び出しがあります");
if (errors.length > 0) {
  console.error(`docs整合性チェック失敗（${errors.length}件）:`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`docs整合性チェック合格: v${version} / ${toolCount}ツール / 環境変数${envNames.length}件`);
