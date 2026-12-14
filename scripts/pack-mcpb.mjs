#!/usr/bin/env node
/**
 * .mcpb を安全に作る（点検B）。
 * 素の `mcpb pack .` は node_modules が無くても成功してしまい、依存欠落で
 * 起動しない束ができる。逆に開発用 node_modules ごと詰めると巨大化する。
 * ここでは staging へ許可リストだけ複写し、本番依存だけ入れてから pack し、
 * 同梱物を機械検証する。使い方: npm run pack:mcpb [-- 出力パス]
 */
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { inflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// 判定77 #1637: 配布JSONの重複キーは読み込み前に拒否する
// （JSON.parse の後勝ちで、読み手によって見える値が変わる束を防ぐ）。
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
const readJson = (name) => {
  let text;
  try {
    text = readFileSync(join(root, name), "utf8");
  } catch {
    console.error(`エラー: ${name} を読めません（存在しないかJSONとして不正です）。`);
    process.exit(1);
  }
  const dups = findDuplicateJsonKeys(text);
  if (dups.length > 0) {
    console.error(`エラー: ${name} に重複キーがあります（判定77 #1637）: ${dups.join(", ")}`);
    process.exit(1);
  }
  try {
    return JSON.parse(text);
  } catch {
    console.error(`エラー: ${name} を読めません（存在しないかJSONとして不正です）。`);
    process.exit(1);
  }
};
// 判定61: --help を出力パスと誤認して pack しない。引数は出力パス1件まで。
// --help は package.json が壊れていても表示できるよう先に判定する（判定73）。
if ((process.argv[2] === "--help" || process.argv[2] === "-h") && process.argv.length === 3) {
  console.log("使い方: npm run pack:mcpb [-- 出力パス]（省略時は base-mcp-jp-<版数>.mcpb）");
  process.exit(0);
}
if (process.argv.length > 3 || (process.argv[2] ?? "").startsWith("-")) {
  console.error("使い方: npm run pack:mcpb [-- 出力パス]（引数は出力パス1件までです）");
  process.exit(1);
}
const pkg = readJson("package.json");
// 判定76: JSONとして読めても形状が違う（null・配列・版数欠落）と
// TypeError のスタックトレースで落ちていた。理由1行で終わらせる。
if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)
    || typeof pkg.name !== "string" || typeof pkg.version !== "string") {
  console.error("エラー: package.json の形状が想定と異なります（name/version が文字列のオブジェクトが必要です）。");
  process.exit(1);
}
// 判定74 #1520: 出力パスに .. 区切りがあると、意図しない場所（リポジトリ外）
// へ束を書く形になる。resolve で正規化して黙って通さず、明示的に拒否する
// （絶対パスでの指定は従来どおり可）。
if ((process.argv[2] ?? "").split(/[\\/]/).includes("..")) {
  console.error("使い方: npm run pack:mcpb [-- 出力パス]（出力パスに .. は使えません。絶対パスで指定してください）");
  process.exit(1);
}
const out = resolve(process.argv[2] ?? join(root, `base-mcp-jp-${pkg.version}.mcpb`));
// 出力先は staging・npm ci の前に検証する。拡張子違い（package.json等の
// 既存ファイル上書き）・存在しない親ディレクトリ・ディレクトリ指定を、
// 高コストな処理の後ではなく即座に拒否する。
if (!out.endsWith(".mcpb")) {
  console.error(`使い方: npm run pack:mcpb [-- 出力パス]（出力パスは .mcpb で終わるファイルにしてください: ${out}）`);
  process.exit(1);
}
if (!existsSync(dirname(out)) || !statSync(dirname(out)).isDirectory()) {
  console.error(`出力先の親ディレクトリがありません: ${dirname(out)}`);
  process.exit(1);
}
// 出力先がシンボリックリンクだと、拡張子検査を通ってもリンク先の
// 既存ファイル（package.json等）を上書きしてしまうため拒否する（判定67）。
try {
  if (lstatSync(out).isSymbolicLink()) {
    console.error(`出力先がシンボリックリンクです（リンク先の上書き防止のため拒否します）: ${out}`);
    process.exit(1);
  }
} catch { /* 存在しない出力先は通常ケース */ }
if (existsSync(out) && statSync(out).isDirectory()) {
  console.error(`出力先がディレクトリです: ${out}`);
  process.exit(1);
}
// manifest と package.json の同一性は staging・npm ci の前に検査する。
// verify:distribution では check-server-json が先に走るが、文書化された
// `npm run pack:mcpb` 単独でも、版上げ時の manifest 更新漏れや
// readonly引数の食い違いのまま束を作らない（判定73）。
{
  const manifest = readJson("manifest.json");
  // 判定76: --readonly を含むだけでは、追加引数（--mock等）や
  // mcp_config.env への有効化フラグ混入、user_config の追加項目を
  // pack-mcpb 単独実行で見落としていた。check-server-json と同じ
  // 明示集合ちょうどで照合する（形状不正もここで理由1行に倒す）。
  const m = (manifest !== null && typeof manifest === "object" && !Array.isArray(manifest))
    ? manifest : {};
  const mcpConfig = m.server?.mcp_config ?? {};
  const tokenConfig = m.user_config?.base_access_token;
  const manifestEnv = (mcpConfig.env !== null && typeof mcpConfig.env === "object"
    && !Array.isArray(mcpConfig.env)) ? mcpConfig.env : {};
  if (m.name !== pkg.name || m.version !== pkg.version
      || m.server?.type !== "node"
      || m.server?.entry_point !== "dist/index.js"
      || mcpConfig.command !== "node"
      || JSON.stringify(mcpConfig.args ?? [])
        !== JSON.stringify(["${__dirname}/dist/index.js", "--readonly"])
      || JSON.stringify(Object.keys(manifestEnv).sort())
        !== JSON.stringify(["BASE_ACCESS_TOKEN"])
      || manifestEnv.BASE_ACCESS_TOKEN !== "${user_config.base_access_token}"
      || JSON.stringify(Object.keys(m.user_config ?? {}).sort())
        !== JSON.stringify(["base_access_token"])
      || tokenConfig?.type !== "string"
      || tokenConfig?.required !== true || tokenConfig?.sensitive !== true) {
    console.error("エラー: manifest.json（名前・版数・entry_point・--readonly引数・"
      + "トークンの必須/sensitive・env/user_configの明示集合）が package.json と一致しません。"
      + "版上げ時は manifest.json もそろえてください。");
    process.exit(1);
  }
}
// 検証に合格するまで最終出力先へ直接書かない。同じディレクトリの一時
// ファイルへpackして同梱物を検証し、合格後にrenameする。検証失敗時に
// 壊れた束が残ったり、既存の正常な束を上書きしたりしないため（判定68）。
const tmpOut = join(dirname(out), `.base-mcpb-${process.pid}-${randomUUID()}.tmp.mcpb`);
const stage = mkdtempSync(join(tmpdir(), "base-mcpb-"));
// 判定71: Windowsでは npm/npx は .cmd のため execFileSync が起動
// できない。npm経由実行時の npm_execpath（npxは同じ場所の
// npx-cli.js）、無ければNode本体の隣の *-cli.js を node で直接
// 起動する（POSIXは従来どおり npm/npx）。
const cliJs = (name) => process.platform === "win32"
  ? [process.env.npm_execpath
        ? join(dirname(process.env.npm_execpath), `${name}-cli.js`) : "",
      join(dirname(process.execPath), `node_modules/npm/bin/${name}-cli.js`),
      join(dirname(process.execPath), `../lib/node_modules/npm/bin/${name}-cli.js`)]
      .find((p) => p && basename(p) === `${name}-cli.js` && existsSync(p))
  : undefined;
const run = (cmd, args, cwd) => {
  const cli = cliJs(cmd);
  return execFileSync(cli ? process.execPath : cmd,
    [...(cli ? [cli] : []), ...args], { cwd, stdio: "inherit" });
};
// #632 再現性: mcpb CLIは版数固定（未固定npxは実行ごとに変わる）。更新時は実測して上げる。
const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";
// #632 python3依存を排除し、ZIP中央ディレクトリをNodeだけで読む。
// 判定70: 終端レコードの件数だけを信じない。件数を少なく偽ると、
// 展開側（中央ディレクトリのサイズで読む実装）が見る余分なエントリを
// 検証側だけが見落とすため、件数・中央ディレクトリのサイズ／開始位置・
// コメント長・ローカルヘッダの名前まで一致を要求する。
const ZIP_CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const zipCrc32 = (buf) => {
  let crc = -1;
  for (const byte of buf) crc = (crc >>> 8) ^ ZIP_CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
};
function listZipEntries(path) {
  const buf = readFileSync(path);
  const broken = () => new Error(".mcpb のZIP中央ディレクトリが壊れています");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) !== 0x06054b50) continue;
    // コメント内に署名バイト列があっても誤認しない。終端レコードは
    // コメント末尾でちょうどファイル末尾に届くものだけを採用する。
    if (i + 22 + buf.readUInt16LE(i + 20) === buf.length) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(".mcpb のZIP終端レコードが見つかりません");
  const countThisDisk = buf.readUInt16LE(eocd + 8);
  const count = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0
    || countThisDisk !== count || count === 0xffff
    || centralSize === 0xffffffff || centralOffset === 0xffffffff
    || centralOffset + centralSize !== eocd)
    throw new Error(".mcpb のZIP中央ディレクトリの件数・サイズが終端レコードと一致しません");
  // 判定77: 特殊エントリはCRC等の破損より先に全件走査して拒否する
  // （先行エントリのCRC不一致で特殊エントリの検出が隠れないように）。
  for (let scan = centralOffset; scan + 46 <= eocd;) {
    if (buf.readUInt32LE(scan) !== 0x02014b50) break;
    const scanNameLen = buf.readUInt16LE(scan + 28);
    const scanEnd = scan + 46 + scanNameLen + buf.readUInt16LE(scan + 30) + buf.readUInt16LE(scan + 32);
    if (scanNameLen === 0 || scanEnd > eocd) break;
    // 判定78: 作成元OSがUnix（3）でなくても、外部属性に特殊種別
    // （シンボリックリンク等）が刻まれていれば展開側が解釈し得るため、
    // OSによらず種別を検査する。
    {
      const scanKind = (buf.readUInt32LE(scan + 38) >>> 16) & 0o170000;
      if (scanKind !== 0 && scanKind !== 0o100000 && scanKind !== 0o040000)
        throw new Error(`通常ファイルでないエントリがあります（シンボリックリンク等は拒否します）: ${buf.toString("utf8", scan + 46, scan + 46 + scanNameLen)}`);
    }
    const scanName = buf.toString("utf8", scan + 46, scan + 46 + scanNameLen);
    if (/(^|\/)(\.env(\..*)?|\.envrc|\.npmrc|\.netrc|[^/]*\.env(\..*)?|credentials[^/]*|auth\.json|secrets?\.(json|ya?ml|toml)|tokens?\.json|id_(rsa|ed25519|ecdsa|dsa)(\..*)?|[^/]*\.(pem|key|p12|pfx|keystore|crt|cer|der|jks|kdbx|ppk|jsonl|tgz|mcpb|log)|mcp\.json|\.mcp\.json|claude_desktop_config\.json|cline_mcp_settings\.json|mcp_config\.json)$|(^|\/)(\.cursor|\.vscode|\.codex|\.gemini)\//i.test(scanName))
      throw new Error(`.mcpb に入れてはいけないファイルがあります: ${scanName}`);
    scan = scanEnd;
  }
  let off = centralOffset;
  const names = [];
  const seenNormalized = new Set(); // 判定77 #1642 正規化重複
  while (off < eocd) {
    if (off + 46 > eocd || buf.readUInt32LE(off) !== 0x02014b50) throw broken();
    const centralFlags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOffset = buf.readUInt32LE(off + 42);
    const end = off + 46 + nameLen + extraLen + commentLen;
    if (nameLen === 0 || end > eocd) throw broken();
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);
    // 判定74 #1520: エントリ名のトラバーサル・絶対パス・区切り文字違いは、
    // 展開側の実装によって束の外へ書かれるため拒否する。
    // 判定75 #1554: "." 区切りや空区切り（a/./b・a//b）も、正規化すると
    // 別エントリと同名になって重複検査をすり抜けるため拒否する
    // （末尾スラッシュのディレクトリエントリだけ許す）。
    const nameParts = name.split("/");
    if (nameParts[nameParts.length - 1] === "") nameParts.pop();
    if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name)
        || nameParts.includes("..") || nameParts.includes(".")
        || nameParts.includes("") || nameParts.length === 0)
      throw new Error(`.mcpb に不正なパスがあります: ${name}`);
    // 判定77 #1642: 大小文字・Unicode正規化・末尾スラッシュ違いの
    // 重複も、展開先での後勝ち上書きになるため拒否する（スモーク同水準）。
    const normalizedKey = name.replace(/\/$/, "").normalize("NFC").toLowerCase();
    if (seenNormalized.has(normalizedKey))
      throw new Error(`.mcpb に重複したエントリがあります: ${name}`);
    seenNormalized.add(normalizedKey);
    // 判定71/78: シンボリックリンク等の特殊ファイルのエントリは、許可名
    // でも展開先でリンク先（束の外）を指すため拒否する。作成元OSに
    // よらず外部属性のファイル種別・modeを検査し、名前（末尾スラッシュ）
    // と種別・DOSディレクトリ属性の不一致、開始ディスク番号が0でない
    // エントリも、読む実装によって解釈が変わるため拒否する。
    {
      const extAttr = buf.readUInt32LE(off + 38);
      const mode = extAttr >>> 16;
      const kind = mode & 0o170000;
      const creatorOs = buf.readUInt16LE(off + 4) >> 8;
      if (buf.readUInt16LE(off + 34) !== 0)
        throw new Error(`.mcpb のZIPエントリの開始ディスク番号が0ではありません: ${name}`);
      if ((name.endsWith("/") && kind === 0o100000)
          || (!name.endsWith("/") && kind === 0o040000)
          || (creatorOs === 0 && ((extAttr & 0x10) !== 0) !== name.endsWith("/")))
        throw new Error(`.mcpb のZIPエントリの名前と種別が一致しません: ${name}`);
      if (kind !== 0 && kind !== 0o100000 && kind !== 0o040000)
        throw new Error(`.mcpb に通常ファイルでないエントリがあります（シンボリックリンク等は拒否します）: ${name}`);
      // 判定74 #1516: modeも検査する。setuid/setgid/sticky・group/other
      // 書込み可は拒否し、実行ビットは入口と定期レポートと依存配下
      // （node_modules/ の実行ファイル）だけに許す。
      const perm = mode & 0o7777;
      if (kind === 0o100000 && ((perm & 0o7000) !== 0 || (perm & 0o022) !== 0
          || (perm & 0o400) === 0))
        throw new Error(`.mcpb の ${name} のmode ${perm.toString(8)} が不正です（setuid等・group/other書込み可・所有者読取不可は拒否します）`);
      if (kind === 0o100000 && (perm & 0o111) !== 0
          && name !== "dist/index.js" && name !== "scripts/daily-report.mjs"
          && !name.startsWith("node_modules/"))
        throw new Error(`.mcpb の ${name} に実行ビットがあります（入口・定期レポート・依存配下以外は拒否します）`);
    }
    // ローカルヘッダ側の名前が中央と違う束は、読む実装によって
    // 見えるファイル名が変わるため拒否する。
    if (localOffset + 30 > centralOffset
      || buf.readUInt32LE(localOffset) !== 0x04034b50) throw broken();
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    if (localOffset + 30 + localNameLen + localExtraLen > centralOffset
      || buf.toString("utf8", localOffset + 30, localOffset + 30 + localNameLen) !== name)
      throw new Error(".mcpb のZIPローカルヘッダと中央ディレクトリの名前が一致しません");
    // 判定77 #1642: 単独ZIP検証をスモーク同水準にする（暗号化フラグ・
    // 圧縮方式・CRC・ローカルヘッダ一致。ディレクトリはサイズ0）。
    const localFlags = buf.readUInt16LE(localOffset + 6);
    // 判定78: 中央とローカルでフラグが違う束は読む実装によって
    // 展開結果（暗号化・data descriptor等）が変わるため拒否する。
    if (centralFlags !== localFlags)
      throw new Error(`.mcpb のZIP中央／ローカルヘッダのフラグが一致しません: ${name}`);
    if ((centralFlags & 1) !== 0 || (localFlags & 1) !== 0)
      throw new Error(`.mcpb に暗号化されたエントリがあります: ${name}`);
    if (method !== 0 && method !== 8)
      throw new Error(`.mcpb の圧縮方式 ${method} に対応していません: ${name}`);
    if (buf.readUInt16LE(localOffset + 8) !== method
        || ((localFlags & 8) === 0
          && (buf.readUInt32LE(localOffset + 14) !== crc
            || buf.readUInt32LE(localOffset + 18) !== compSize
            || buf.readUInt32LE(localOffset + 22) !== uncompSize)))
      throw new Error(".mcpb のZIPローカルヘッダと中央ディレクトリの方式・CRC・サイズが一致しません");
    if (name.endsWith("/")) {
      if (crc !== 0 || compSize !== 0 || uncompSize !== 0)
        throw new Error(`.mcpb のディレクトリエントリのサイズが0ではありません: ${name}`);
    } else {
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > centralOffset) throw broken();
      const comp = buf.subarray(dataStart, dataStart + compSize);
      let data;
      try {
        data = method === 0 ? comp : inflateRawSync(comp,
          /** @type {any} */ ({ maxBuffer: 256 * 1024 * 1024 }));
      } catch {
        throw new Error(`.mcpb のZIP展開に失敗しました: ${name}`);
      }
      if (data.length !== uncompSize || zipCrc32(data) !== crc)
        throw new Error(`.mcpb のCRCが一致しません（破損しています）: ${name}`);
    }
    names.push(name);
    off = end;
  }
  if (off !== eocd || names.length !== count)
    throw new Error(".mcpb のZIP中央ディレクトリの件数・サイズが終端レコードと一致しません");
  return names;
}
try {
  if (!existsSync(join(root, "dist/index.js"))) throw new Error("dist/ がありません。先に npm run build を実行してください。");
  const copyList = ["manifest.json", "package.json", "package-lock.json", "README.md", "README.en.md", "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt", "icon.png", "scripts/daily-report.mjs"]; // #641 llms.txt・icon・daily-report導線を同梱
  // dist 配下は無条件複写・無条件許可にしない: src/*.ts に対応する dist/*.js だけを明示集合とする
  const srcFiles78 = readdirSync(join(root, "src"), { recursive: true })
    .map((f) => String(f).split("\\").join("/"));
  // 判定78: .mts/.cts/.tsx等の未対応拡張子はdist導出から漏れるため
  // 明示的に拒否する（check-pack／smokeと同判定）。
  for (const f of srcFiles78)
    if (/\.(mts|cts|tsx|jsx)$/.test(f))
      throw new Error(`src/${f} の拡張子は未対応です（dist導出漏れ防止のため拒否します。判定78）`);
  const distFiles = srcFiles78
    // 判定72: 型宣言・テストはdist成果物にならないため許可集合から除く
  // （.d.ts を dist/*.d.js と誤認して落ちる／.test.ts を通すのを防ぐ）
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && !f.endsWith(".test.ts") && !f.endsWith(".spec.ts"))
    .map((f) => `dist/${f.replace(/\.ts$/, ".js")}`)
    .sort();
  // 判定70: 複写元がシンボリックリンクだと、stagingへリンク自体が
  // 複写され、pack側がリンク先（リポジトリ外の秘密ファイル等）を
  // 許可名で束へ入れるか、展開先で壊れたリンクになる。通常ファイル
  // 以外は複写前に拒否する。
  const copyRegularFile = (f, hint = "") => {
    const src = join(root, f);
    if (!existsSync(src)) throw new Error(`.mcpb 複写元の ${f} がありません${hint}`);
    const st = lstatSync(src);
    if (st.isSymbolicLink() || !st.isFile())
      throw new Error(`.mcpb 複写元の ${f} が通常ファイルではありません（シンボリックリンクは拒否します）`);
    mkdirSync(dirname(join(stage, f)), { recursive: true });
    cpSync(src, join(stage, f));
    // 判定75 #1555: cpSync は複写元の mode を保つため、umask 002 等で
    // group 書込み可（664）のチェックアウトでは、正常な束でも下の
    // mode 検査（group/other 書込み可を拒否）で落ちる。staging 側で
    // mode を正規化し、束の mode をチェックアウト環境に依存させない
    // （入口と定期レポートだけ実行可）。
    chmodSync(join(stage, f),
      (f === "dist/index.js" || f === "scripts/daily-report.mjs") ? 0o755 : 0o644);
  };
  for (const f of copyList) copyRegularFile(f); // #791 複写元が欠けたら pack 前に止める
  mkdirSync(join(stage, "dist"), { recursive: true });
  for (const f of distFiles) copyRegularFile(f, "（先に npm run build）");
  run("npm", ["ci", "--omit=dev", "--ignore-scripts"], stage); // 本番依存のみ
  rmSync(join(stage, "package-lock.json"));
  rmSync(join(stage, "node_modules/.package-lock.json"), { force: true }); // .mcpbignore と同期し同梱しない
  run("npx", ["-y", "--ignore-scripts", MCPB_CLI, "validate", stage], root);
  run("npx", ["-y", "--ignore-scripts", MCPB_CLI, "pack", stage, tmpOut], root);
  // 同梱物検証: 依存が入り、秘密・開発物が入っていないこと
  const list = listZipEntries(tmpOut);
  // 判定69: 同名エントリが重複するZIPは、ホスト側がどちらを読むか
  // 保証されないため、許可集合の照合前に拒否する。
  if (new Set(list).size !== list.length)
    throw new Error(`.mcpb に重複したエントリがあります: ${list.filter((x, i) => list.indexOf(x) !== i).join(", ")}`);
  // #791 必須は複写リスト全件（package-lock.json は導入後に除去するので除く）＋本番依存
  for (const need of ["manifest.json", "package.json", "README.md", "README.en.md", "LICENSE",
    "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt", "icon.png", "dist/index.js",
    "scripts/daily-report.mjs",
    "node_modules/@modelcontextprotocol/sdk/package.json", "node_modules/zod/package.json"])
    if (!list.includes(need)) throw new Error(`.mcpb に ${need} がありません（依存・文書欠落の壊れた束です）`);
  // #791 余分混入の禁止: 許可集合を明示する。dist は src 対応の .js 明示集合のみ、
  // node_modules は package-lock.json の本番依存（dev でない）パッケージのみ、
  // それ以外は許可リストの完全一致のみ（余分ファイルは全て検出する）
  const allowedFiles = new Set(["manifest.json", "package.json", "README.md", "README.en.md",
    "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt", "icon.png",
    "scripts/daily-report.mjs", ...distFiles]);
  const lock = readJson("package-lock.json"); // 判定77 #1637 重複キー検査込み
  // 本番依存はlockfileのパッケージパスそのもので判定する。先頭パッケージ名
  // だけで判定すると、dev配下にだけある本番依存の親（dev）や、本番配下の
  // 入れ子devまで許可してしまうため、完全なパス接頭辞で照合する。
  const prodPackages = Object.entries(lock.packages ?? {})
    .filter(([path, meta]) => path.startsWith("node_modules/") && !meta.dev)
    .map(([path]) => path);
  const inProdDeps = (path) =>
    prodPackages.some((pkgPath) => path === pkgPath || path.startsWith(`${pkgPath}/`));
  for (const need of distFiles)
    if (!list.includes(need)) throw new Error(`.mcpb に ${need} がありません（dist明示集合の欠落です）`);
  for (const bad of list) {
    if (/(^|\/)(\.env(\..*)?|\.envrc|\.npmrc|\.netrc|[^/]*\.env(\..*)?|credentials[^/]*|auth\.json|secrets?\.(json|ya?ml|toml)|tokens?\.json|id_(rsa|ed25519|ecdsa|dsa)(\..*)?|[^/]*\.(pem|key|p12|pfx|keystore|crt|cer|der|jks|kdbx|ppk|jsonl|tgz|mcpb|log)|mcp\.json|\.mcp\.json|claude_desktop_config\.json|cline_mcp_settings\.json|mcp_config\.json)$|(^|\/)(\.cursor|\.vscode|\.codex|\.gemini)\//i.test(bad) /* 判定71/73/77 依存配下でも秘密・設定ファイルを許可しない（素のmcp.json・階層非依存のクライアント設定含む） */
      || /^(test|src|docs|\.github)\//.test(bad) || bad === "package-lock.json")
      throw new Error(`.mcpb に入れてはいけないファイルがあります: ${bad}`);
    // 判定75 #1554: ディレクトリエントリ（dist/ 等）は、許可ファイル・
    // 本番依存の接頭辞である場合だけ許す。mcpb CLI がディレクトリ
    // エントリを出す形に変わっても、正常な束を混入扱いで落とさない。
    const isAllowedDir = bad.endsWith("/")
      && ([...allowedFiles].some((f) => f.startsWith(bad))
        || bad === "node_modules/"
        || prodPackages.some((pkgPath) => pkgPath.startsWith(bad)
          || bad.startsWith(`${pkgPath}/`)));
    if (!allowedFiles.has(bad) && !inProdDeps(bad) && !isAllowedDir)
      throw new Error(`.mcpb に許可リスト外のファイルが混入しています: ${bad}`);
  }
  renameSync(tmpOut, out); // 同梱物検証の合格後にだけ最終出力先へ置く（判定68）
  console.log(`.mcpb 作成完了: ${out}（${list.length}ファイル、${(statSync(out).size/1048576).toFixed(1)}MB、v${pkg.version}、${MCPB_CLI}）`);
} catch (e) {
  // 判定70: 検証失敗はスタックトレースでなく理由1行で終わる
  // （npm/npx 自体の出力は stdio 継承で既に表示されている）。
  console.error(`エラー: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  rmSync(stage, { recursive: true, force: true });
  rmSync(tmpOut, { force: true }); // 検証失敗時の一時束を残さない（rename後は存在しない）
}
