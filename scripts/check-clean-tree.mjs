#!/usr/bin/env node
/**
 * 公開ゲートの作業ツリー清浄・HEAD一致検査（判定72）。
 * 未コミットの変更や、push されていない HEAD のまま公開すると、
 * 公開物とリポジトリ（CIで検証した内容）が食い違う。prepublishOnly の
 * 先頭で、作業ツリーが清浄で HEAD が upstream と一致することを確認する。
 * 判定77 #1646: git管理外・detached HEAD・upstream未設定／ローカル
 * upstream・古い（消えた／実リモートと食い違う）upstream では素通り
 * させず既定で失敗する。警告してスキップするのは明示フラグ
 * --allow-skip を付けた場合だけ（ローカル検証用。公開時は付けない）。
 * 使い方: node scripts/check-clean-tree.mjs [--allow-skip]
 * 判定78: 加えて、同梱ファイル（package.json files＋docs/README.md）が
 * HEAD追跡済みで内容一致すること（無視された未追跡ファイルの混入防止。
 * dist配下はsrc対応の.js以外を拒否）、ブランチがmainでorigin URLが
 * 正規リポジトリであること、HEADに対するCI（push）の結論が成功である
 * ことを機械確認する。CI結論はghを前提にせずGitHub APIで確認する
 * （確認不能・未完了・失敗は既定で失敗し、--allow-skip時のみ警告）。
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 引数は --allow-skip だけ。未知の引数を黙って無視しない（判定61）。
const allowSkip = process.argv[2] === "--allow-skip";
if (process.argv.length > (allowSkip ? 3 : 2)) {
  console.error("使い方: node scripts/check-clean-tree.mjs [--allow-skip]");
  process.exit(1);
}
// 判定77 #1646: 警告スキップは明示フラグ時のみ。既定は失敗する。
const skipOrFail = (message) => {
  if (allowSkip) {
    console.error(`警告: ${message}（--allow-skip のため作業ツリー清浄・HEAD一致検査をスキップします。公開時はこのフラグを付けず、リポジトリの作業ツリーから実行してください）`);
    process.exit(0);
  }
  console.error(`エラー: ${message}。公開前にpushしてCIの合格を確認してください（ローカル検証でスキップする場合だけ --allow-skip を明示してください）。`);
  process.exit(1);
};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// 判定73: 未追跡ファイルが多いと既定の出力上限（1MB）で落ち、
// 「清浄ではない」ではなく上限エラーに見えてしまうため上限を広げる。
const git = (args) => execFileSync("git", args,
  { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024 }).trim();
process.on("uncaughtException", (e) => {
  console.error(`エラー: 作業ツリー清浄・HEAD一致検査を実行できません: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

let inside = false;
try { inside = git(["rev-parse", "--is-inside-work-tree"]) === "true"; } catch { /* git管理外 */ }
if (!inside)
  skipOrFail("git管理外（またはgit未導入）です");

// 判定74 #1517: skip-worktree（S）／assume-unchanged（小文字）は
// git status に現れないため、清浄に見えても手元の変更が公開物へ混ざる。
// 公開ゲートではどちらも拒否する。
const flagged = git(["ls-files", "-v"]).split("\n").filter(Boolean)
  .filter((line) => line[0] === "S" || (line[0] >= "a" && line[0] <= "z"));
if (flagged.length > 0) {
  console.error(`エラー: skip-worktree／assume-unchanged が設定されたファイルがあります（${flagged.length}件）。公開前に解除してください:`);
  for (const line of flagged.slice(0, 50)) console.error(`  ${line}`);
  console.error("  解除: git update-index --no-skip-worktree <ファイル> ／ git update-index --no-assume-unchanged <ファイル>");
  process.exit(1);
}

const status = git(["status", "--porcelain=v1", "--untracked-files=all"]);
if (status) {
  const lines = status.split("\n");
  console.error(`エラー: 作業ツリーが清浄ではありません（${lines.length}件）。未コミットの変更をコミット（または退避）してから公開してください:`);
  for (const line of lines.slice(0, 50)) console.error(`  ${line}`);
  if (lines.length > 50) console.error(`  …ほか ${lines.length - 50}件（git status で確認してください）`);
  process.exit(1);
}

// 判定77 #1646: detached HEAD では upstream 照合の前提（ブランチ）が
// 無いため素通りさせない。
let branch = null;
try { branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]); } catch { /* detached */ }
if (!branch)
  skipOrFail("detached HEAD です（ブランチ上で実行してください）");

let upstreamRef = null;
try { upstreamRef = git(["rev-parse", "--symbolic-full-name", "@{upstream}"]); }
catch { /* upstream未設定、または設定済みだが参照が消えている */ }
// 判定75 #1559: upstream がローカルブランチ（refs/heads/*）だと、
// push していない HEAD でも「一致」で合格してしまう。リモート追跡
// ブランチ（refs/remotes/*）の場合だけ一致検査を行う。
// 判定77 #1646: 未設定・ローカル・消えた upstream は既定で失敗し、
// 警告スキップは --allow-skip 明示時のみとする。
if (!upstreamRef || !upstreamRef.startsWith("refs/remotes/")) {
  let configuredRemote = null;
  try { configuredRemote = git(["config", "--get", `branch.${branch}.remote`]); }
  catch { /* upstream未設定 */ }
  if (configuredRemote && configuredRemote !== "." && !upstreamRef)
    skipOrFail(`upstream（${configuredRemote}）の設定はありますがリモート追跡参照がありません（古い／消えたupstreamの可能性があります。fetchして確認してください）`);
  skipOrFail(upstreamRef
    ? `upstream（${upstreamRef}）がリモート追跡ブランチではありません`
    : "upstreamブランチが未設定です");
}
const upstream = upstreamRef.replace(/^refs\/remotes\//, "");
const head = git(["rev-parse", "HEAD"]);
const upstreamHead = git(["rev-parse", "@{upstream}"]);
if (head !== upstreamHead) {
  console.error(`エラー: HEAD（${head.slice(0, 12)}）が upstream ${upstream}（${upstreamHead.slice(0, 12)}）と一致しません。pushしてCIの合格を確認してから公開してください。`);
  process.exit(1);
}
// 判定77 #1646: リモート追跡参照が古い（fetchしていない）ままでは、
// 実リモートが進んでいても「一致」で素通りする。実リモートの現在値を
// ls-remote で照合し、食い違い・確認不能は既定で失敗する。
{
  let remoteName = null, mergeRef = null;
  try {
    remoteName = git(["config", "--get", `branch.${branch}.remote`]);
    mergeRef = git(["config", "--get", `branch.${branch}.merge`]);
  } catch { /* 下で失敗させる */ }
  let remoteHead = null;
  if (remoteName && mergeRef) {
    try {
      const out = execFileSync("git", ["ls-remote", remoteName, mergeRef],
        { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
          timeout: 15000, maxBuffer: 16 * 1024 * 1024 }).trim();
      remoteHead = out.split(/\s+/)[0] || null;
    } catch { /* 確認不能 */ }
  }
  if (!remoteHead)
    skipOrFail(`実リモート（${remoteName ?? "?"}）の ${mergeRef ?? "upstream"} を確認できません（古いupstreamの可能性があります）`);
  if (remoteHead !== upstreamHead) {
    console.error(`エラー: upstream ${upstream}（${upstreamHead.slice(0, 12)}）が実リモートの現在値（${remoteHead.slice(0, 12)}）と一致しません（古いupstreamです）。fetch／pushしてCIの合格を確認してから公開してください。`);
    process.exit(1);
  }
}

// 判定78: 同梱物のHEAD追跡・内容一致、ブランチ・リモート同一性、
// CI結論の機械確認。git status が清浄でも、無視された未追跡ファイルは
// status に現れないまま files 経由で公開物へ混ざるため、別に検査する。
const fail78 = (message) => {
  console.error(`エラー: ${message}`);
  process.exit(1);
};
{
  let pkg78;
  try {
    pkg78 = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    fail78("package.json を読めません（同梱物のHEAD追跡検査を実行できません）。");
  }
  const files78 = Array.isArray(pkg78.files) ? pkg78.files : [];
  if (files78.length === 0)
    fail78("package.json files がありません（同梱物のHEAD追跡検査を実行できません）。");
  // dist配下の許可集合はsrc/*.ts対応の.jsだけ（dist自体はgitignore対象の
  // ビルド成果物で、prepublishOnlyではこの検査の後にbuildが走るため、
  // 欠落は問わず、対応外ファイルの混入だけを拒否する）。
  const derivedDist = new Set();
  if (existsSync(join(root, "src"))) {
    for (const f of readdirSync(join(root, "src"), { recursive: true })) {
      const rel = String(f).split("\\").join("/");
      if (rel.endsWith(".ts") && !rel.endsWith(".d.ts")
          && !rel.endsWith(".test.ts") && !rel.endsWith(".spec.ts"))
        derivedDist.add(`dist/${rel.replace(/\.ts$/, ".js")}`);
    }
  }
  const bundledFiles = new Set(["docs/README.md"]);
  for (const entry of files78)
    if (entry !== "dist") bundledFiles.add(entry);
  const ignoredUntracked = git(
    ["ls-files", "--others", "--ignored", "--exclude-standard"])
    .split("\n").filter(Boolean);
  const ignoredBundled = ignoredUntracked.filter((path) =>
    bundledFiles.has(path)
    || (path.startsWith("dist/") && !derivedDist.has(path)));
  if (ignoredBundled.length > 0)
    fail78(`無視された未追跡の同梱ファイルがあります（公開物へ混ざります）: ${ignoredBundled.slice(0, 20).join(", ")}`);
  const tracked = new Set(
    git(["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean));
  const checkTrackedContent = (path) => {
    if (!tracked.has(path))
      fail78(`同梱ファイル ${path} がHEADに追跡されていません（未追跡のまま公開物へ混ざります。コミットしてpushしてください）。`);
    const abs = join(root, ...path.split("/"));
    if (!existsSync(abs) || lstatSync(abs).isSymbolicLink()
        || !lstatSync(abs).isFile())
      fail78(`同梱ファイル ${path} が通常ファイルではありません。`);
    const headBytes = execFileSync("git", ["show", `HEAD:${path}`],
      { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    if (!readFileSync(abs).equals(headBytes))
      fail78(`同梱ファイル ${path} の内容がHEADと一致しません。`);
  };
  const walkFiles = (dir, prefix) => {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) out.push(...walkFiles(join(dir, entry.name), rel));
      else out.push(rel);
    }
    return out;
  };
  for (const entry of files78) {
    const abs = join(root, entry);
    if (!existsSync(abs)) {
      // distはbuild前でもよい（prepublishOnlyのbuildで作る）。他は必須。
      if (entry === "dist") continue;
      fail78(`同梱ファイル ${entry} が実在しません。`);
    }
    if (lstatSync(abs).isDirectory()) {
      for (const rel of walkFiles(abs, entry)) {
        if (entry === "dist") {
          if (!derivedDist.has(rel))
            fail78(`dist配下にsrc対応でない同梱ファイルがあります（無視された未追跡ファイルの混入）: ${rel}`);
        } else checkTrackedContent(rel);
      }
    } else checkTrackedContent(entry);
  }
  checkTrackedContent("docs/README.md"); // npmが自動で同梱する索引
}
// 判定78: ブランチ・リモート同一性（main以外・別リポジトリのoriginから
// 公開しない。upstreamがorigin以外を指す場合も拒否する）。
if (branch !== "main")
  fail78(`公開はmainブランチから行ってください（現在: ${branch}）。`);
{
  let originUrl = null, branchRemote = null;
  try { originUrl = git(["config", "--get", "remote.origin.url"]); } catch { /* 未設定 */ }
  try { branchRemote = git(["config", "--get", `branch.${branch}.remote`]); } catch { /* 未設定 */ }
  const canonicalOrigin =
    /^(https:\/\/github\.com\/5himq\/base-mcp-jp(\.git)?|git@github\.com:5himq\/base-mcp-jp(\.git)?|ssh:\/\/git@github\.com\/5himq\/base-mcp-jp(\.git)?)$/;
  if (!originUrl || !canonicalOrigin.test(originUrl))
    fail78(`origin URLが正規リポジトリ（https://github.com/5himq/base-mcp-jp.git）ではありません（現在: ${originUrl ?? "未設定"}）。`);
  if (branchRemote !== "origin")
    fail78(`mainのupstreamリモートがoriginではありません（現在: ${branchRemote ?? "未設定"}）。`);
}
// 判定78: CI結論の機械確認。ghを前提にせず、GitHub APIでHEADに対する
// pushイベントのCI実行（最新）が完了・成功であることを確認する。
// 取得先の差し替えはローカル検証（127.0.0.1/localhost）だけ許可する。
{
  const ciApiBase = (process.env.CHECK_CLEAN_TREE_CI_API_BASE
    ?? "https://api.github.com").replace(/\/+$/, "");
  let ciApiOk = ciApiBase === "https://api.github.com";
  if (!ciApiOk) {
    try {
      const u = new URL(ciApiBase);
      ciApiOk = (u.protocol === "http:" || u.protocol === "https:")
        && (u.hostname === "127.0.0.1" || u.hostname === "localhost")
        && !u.username && !u.password && !u.search && !u.hash;
    } catch { ciApiOk = false; }
  }
  if (!ciApiOk)
    fail78("CHECK_CLEAN_TREE_CI_API_BASE は https://api.github.com かlocalhost／127.0.0.1だけを指定できます。");
  let ciOk = false, ciDetail = "CI実行がありません";
  try {
    const res = await fetch(
      `${ciApiBase}/repos/5himq/base-mcp-jp/actions/runs?head_sha=${head}&event=push&per_page=20`,
      { headers: { accept: "application/vnd.github+json",
          "user-agent": "base-mcp-jp check-clean-tree" },
        signal: AbortSignal.timeout(15000) });
    if (!res.ok) ciDetail = `GitHub APIがHTTP ${res.status}を返しました`;
    else {
      const data = await res.json();
      const runs = (Array.isArray(data?.workflow_runs) ? data.workflow_runs : [])
        .filter((r) => r?.name === "CI" && r?.head_sha === head);
      const latest = runs[0];
      if (latest?.status === "completed" && latest?.conclusion === "success")
        ciOk = true;
      else if (latest)
        ciDetail = `最新のCI実行が ${latest.status}／${latest.conclusion ?? "結論なし"} です`;
    }
  } catch (e) {
    ciDetail = `GitHub APIへ接続できません（${e instanceof Error ? e.message : String(e)}）`;
  }
  if (!ciOk)
    skipOrFail(`HEAD ${head.slice(0, 12)} のCI合格を確認できません（${ciDetail}）。CIの全ジョブ合格後に公開してください`);
}

console.log(`作業ツリー清浄・HEAD一致チェック合格: HEAD ${head.slice(0, 12)} = ${upstream}（main・正規origin・同梱物HEAD一致・CI合格を確認）`);
