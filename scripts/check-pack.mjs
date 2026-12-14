#!/usr/bin/env node
/**
 * npm tarball 同梱物の検証（#791）。
 * `npm pack --dry-run --json` の一覧に対し、必須ファイルの存在だけでなく
 * 余分な混入（docs/・src/・test/・秘密ファイル等）の不在も機械確認する。
 * 許可集合は package.json の files から導出しない（files へ足すだけで
 * 自己許可になるため）。このスクリプトに明示した EXPECTED_FILES と、
 * src/*.ts から導出した dist/*.js の明示集合だけを許可する。
 * 使い方: node scripts/check-pack.mjs（prepack で build が走る）
 */
// 引数は --prebuilt（prepackの再ビルドを避ける。判定64 #1096）だけ。
// 未知の引数を黙って無視して検証へ進まない（判定61）。
const prebuilt = process.argv[2] === "--prebuilt";
if (process.argv.length > (prebuilt ? 3 : 2)) {
  console.error("使い方: node scripts/check-pack.mjs [--prebuilt]（それ以外の引数はありません）");
  process.exit(1);
}
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let pkg;
try {
  pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
} catch {
  console.error("エラー: package.json を読めません（存在しないかJSONとして不正です）。");
  process.exit(1);
}
const errors = [];
const check = (cond, message) => { if (!cond) errors.push(message); };
// 判定75 #1557: 前提の形状が違う（src/ が無い・package.json files が
// 配列でない等）と TypeError のスタックトレースで落ちていた。
// check-docs と同じく理由1行で終わらせる。
process.on("uncaughtException", (e) => {
  console.error(`エラー: tarball同梱物チェックを実行できません: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

// 明示許可集合（正本はここ。package.json files はこれと完全一致必須）
const EXPECTED_FILES = [
  "dist", "README.md", "README.en.md", "llms.txt", "LICENSE",
  "scripts/daily-report.mjs", "icon.png", "SUPPORT.md", "CHANGELOG.md",
  "SECURITY.md", "server.json", "manifest.json",
  // 判定64 #1093: リンク先main最新とのずれを避けるため、主要2文書は
  // 導入版と一致する同梱版をtarballへ入れる（他のdocs/は入れない）
  "docs/tools.md", "docs/setup-guide.md",
];
const filesNow = [...(Array.isArray(pkg.files) ? pkg.files : [])].sort();
check(JSON.stringify(filesNow) === JSON.stringify([...EXPECTED_FILES].sort()),
  `package.json files が明示許可集合と一致しません（現在: ${filesNow.join(", ")}）`);

// dist 配下は無条件許可にしない: src/*.ts に対応する dist/*.js だけを許可する
const srcFiles78 = readdirSync(join(root, "src"), { recursive: true })
  .map((f) => String(f).split("\\").join("/"));
// 判定78: .mts/.cts/.tsx等の未対応拡張子はdist導出から漏れて同梱物検査を
// すり抜けるため、黙って無視せず明示的に拒否する（対応する場合は
// tsconfig・導出・許可集合をそろえてから追加すること）。
for (const f of srcFiles78)
  check(!/\.(mts|cts|tsx|jsx)$/.test(f),
    `src/${f} の拡張子は未対応です（dist導出漏れ防止のため拒否します。判定78）`);
const distFiles = srcFiles78
  // 判定72: 型宣言・テストはdist成果物にならないため許可集合から除く
  // （.d.ts を dist/*.d.js と誤認して落ちる／.test.ts を通すのを防ぐ）
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && !f.endsWith(".test.ts") && !f.endsWith(".spec.ts"))
  .map((f) => `dist/${f.replace(/\.ts$/, ".js")}`)
  .sort();
check(distFiles.includes("dist/index.js"), "src/index.ts に対応する dist/index.js が許可集合にありません");

for (const entry of EXPECTED_FILES) {
  check(existsSync(join(root, entry)), `許可集合の ${entry} が実在しません`);
}
// 判定71: 同梱元がシンボリックリンクだと、許可名のままリンク先
// （リポジトリ外の秘密ファイル等）の内容がtarballへ入る恐れがある。
// pack-mcpb の複写元検査（判定70）とそろえ、通常ファイル以外を拒否する。
for (const entry of [...EXPECTED_FILES.filter((e) => e !== "dist"),
    "docs/README.md", ...distFiles]) {
  const st = existsSync(join(root, entry)) ? lstatSync(join(root, entry)) : null;
  check(st !== null && !st.isSymbolicLink() && st.isFile(),
    `tarball同梱元の ${entry} が通常ファイルではありません（シンボリックリンクは拒否します）`);
}
{
  const st = existsSync(join(root, "dist")) ? lstatSync(join(root, "dist")) : null;
  check(st !== null && !st.isSymbolicLink() && st.isDirectory(),
    "tarball同梱元の dist が通常のディレクトリではありません（シンボリックリンクは拒否します）");
}

// 判定70: npm pack（prepackのbuild含む）が失敗したら、npm側の出力を
// そのまま見せて理由1行で終わる。未処理例外のスタックトレースだけでは
// build失敗の原因がログから消える。
// 判定71: Windowsでは npm は .cmd のため execFileSync("npm") が
// 起動できない。npm経由実行時の npm_execpath、無ければNode本体の
// 隣の npm-cli.js を node で直接起動する（POSIXは従来どおり npm）。
const npmCli = process.platform === "win32"
  ? [process.env.npm_execpath,
      join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
      join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")]
      .find((p) => p && basename(p) === "npm-cli.js" && existsSync(p))
  : undefined;
let out;
try {
  out = execFileSync(npmCli ? process.execPath : "npm",
    [...(npmCli ? [npmCli] : []),
    "pack", "--dry-run", "--json", ...(prebuilt ? ["--ignore-scripts"] : [])],
    // 判定73: prepack build の出力が大きい場合に既定上限で
    // 「npm pack失敗」に見えないよう上限を広げる。
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
} catch (e) {
  if (e.stdout) process.stdout.write(e.stdout);
  if (e.stderr) process.stderr.write(e.stderr);
  console.error("エラー: npm pack --dry-run が失敗しました（上のnpm出力を確認してください）。");
  process.exit(1);
}
let packed;
try {
  const parsed = JSON.parse(out);
  // 判定76: 複数パッケージ分の出力や同名・大小文字違いの重複エントリを
  // 先頭だけ見て合格にしない。
  if (!Array.isArray(parsed) || parsed.length !== 1 || !Array.isArray(parsed[0]?.files)
    || !parsed[0].files.every((f) => typeof f?.path === "string"))
    throw new Error("shape");
  packed = parsed[0].files.map((f) => f.path);
  check(new Set(packed.map((path) => path.normalize("NFC").toLowerCase())).size === packed.length,
    "tarball に重複したファイルエントリがあります（大小文字・Unicode正規化の重複含む。判定76）");
  // 判定74 #1516: 同梱物のmodeも検査する。setuid/setgid/sticky・
  // group/other書込み可は配布後に第三者が差し替えられる形のため拒否し、
  // 実行ビットはbinの指す先だけに許す（bin自体は導入時にnpmが実行可能化
  // するため、tarball時点で実行ビット必須にはしない）。
  const binTargets = new Set(Object.values(pkg.bin ?? {}));
  for (const f of parsed[0].files) {
    check(Number.isInteger(f.mode) && f.mode >= 0 && f.mode <= 0o7777,
      `tarball の ${f.path} にmodeがありません（判定74/76）`);
    if (!Number.isInteger(f.mode)) continue;
    check((f.mode & 0o7000) === 0 && (f.mode & 0o022) === 0 && (f.mode & 0o400) !== 0,
      `tarball の ${f.path} のmode ${f.mode.toString(8)} が不正です（setuid等・group/other書込み可・所有者読取不可は拒否。判定74）`);
    check(binTargets.has(f.path) || (f.mode & 0o111) === 0,
      `tarball の ${f.path} に実行ビットがあります（bin以外は拒否。判定74）`);
  }
} catch {
  console.error("エラー: npm pack --dry-run --json の出力形式が想定と異なります。");
  process.exit(1);
}

// 必須: 明示許可集合の全件（dist は明示した .js 全件）＋npmが常時入れる package.json
const allowedSet = new Set([
  "package.json",
  // npmは同梱ディレクトリ配下のREADME.mdを自動で入れるため、docs/README.md
  // （文書索引・導入版と一致）だけを明示例外として許可する（#1093）
  "docs/README.md",
  ...EXPECTED_FILES.filter((e) => e !== "dist"),
  ...distFiles,
]);
for (const need of allowedSet) {
  check(packed.includes(need), `tarball に必須ファイル ${need} がありません`);
}

// 余分混入の禁止: 明示許可集合以外は全て不可（dist 配下の余分ファイルも検出する）
// 判定73: 証明書・鍵束・SSH鍵・認証ファイル（p12/pfx/keystore/
// id_rsa/id_ed25519/.netrc/auth.json）も秘密ファイルとして拒否する。
// 判定77 #1645: 素の mcp.json と階層非依存のクライアント設定
// （**/.cursor/mcp.json 等）も禁止する（ルート直下だけ見ない）。
// 判定78: 大文字小文字違い（AUTH.JSON・.ENV・MCP.JSON等）も秘密ファイル
// として拒否し、secrets.json等の認証情報ファイルも追加する。
const forbidden = /(^|\/)(\.env(\..*)?|\.envrc|\.npmrc|\.netrc|[^/]*\.env(\..*)?|credentials[^/]*|auth\.json|secrets?\.(json|ya?ml|toml)|tokens?\.json|id_(rsa|ed25519|ecdsa|dsa)(\..*)?|[^/]*\.(pem|key|p12|pfx|keystore|crt|cer|der|jks|kdbx|ppk|jsonl|tgz|mcpb|log)|mcp\.json|\.mcp\.json|claude_desktop_config\.json|cline_mcp_settings\.json|mcp_config\.json)$|(^|\/)(\.cursor|\.vscode|\.codex|\.gemini)\/|^(src|test|\.github|node_modules)\//i;
// docs/ は明示許可した2件（tools.md・setup-guide.md）とnpm自動同梱のREADME.md以外を禁止する（#1093）
const forbiddenDocs = /^docs\/(?!(tools|setup-guide|README)\.md$)/;
// binの到達性: package.jsonのbinが指す先が同梱され、shebang付きで
// 実行可能であること。binのタイプミスは同梱物一覧だけでは検出できず、
// 導入後にコマンドが起動しない壊れたtarballになる（判定67）。
for (const [name, target] of Object.entries(pkg.bin ?? {})) {
  check(allowedSet.has(target) && packed.includes(target),
    `package.json bin ${name} の指す先 ${target} がtarballに同梱されていません`);
  // 判定77 #1643: CRLF shebang（#!/usr/bin/env node\r）は導入先で
  // インタプリタ名に \r が混ざり起動しない。1行目の完全一致で照合する。
  const firstLine = existsSync(join(root, target))
    ? readFileSync(join(root, target), "utf8").split("\n")[0] : "";
  check(firstLine === "#!/usr/bin/env node",
    `package.json bin ${name} の指す先 ${target} の1行目が "#!/usr/bin/env node" と完全一致しません（CRLF shebangは不合格。判定77 #1643）`);
}
check(Object.keys(pkg.bin ?? {}).length > 0, "package.json にbinがありません");
// 判定76: bin名が変わっても指す先が同梱されていれば合格していた。
// 文書・導入手順が使うコマンド名と指す先の組を明示集合で照合する。
check(JSON.stringify(Object.entries(pkg.bin ?? {}).sort())
    === JSON.stringify([["base-mcp-jp", "dist/index.js"],
      ["base-mcp-jp-daily-report", "scripts/daily-report.mjs"]].sort()),
  `package.json bin が明示集合と一致しません（現在: ${JSON.stringify(pkg.bin ?? {})}。判定76）`);
check(existsSync(join(root, "dist/index.js"))
  && readFileSync(join(root, "dist/index.js"), "utf8").split("\n")[0] === "#!/usr/bin/env node",
  "dist/index.js の1行目が \"#!/usr/bin/env node\" と完全一致しません（CRLF shebangは不合格。判定77 #1643）");
check(pkg.name === "base-mcp-jp",
  `package.json name が base-mcp-jp ではありません（現在: ${pkg.name}。判定76）`);

for (const path of packed) {
  check(allowedSet.has(path), `tarball に許可リスト外のファイルが混入しています: ${path}`);
  check(!forbidden.test(path) && !forbiddenDocs.test(path),
    `tarball に入れてはいけないファイルがあります: ${path}`);
}

if (errors.length > 0) {
  console.error(`tarball同梱物チェック失敗（${errors.length}件）:`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`tarball同梱物チェック合格: ${packed.length}ファイル（必須あり・余分混入なし）`);
