#!/usr/bin/env node
/**
 * 配布物実行スモーク（判定72）。
 * 同梱物一覧の照合（check-pack／pack-mcpb）だけでは「導入した物が
 * 実際に起動するか」を確認できないため、実配布物の形で実行する:
 *  1. npm tarball を作り、一時ディレクトリへ展開して両bin
 *     （base-mcp-jp --version/--self-test、
 *       base-mcp-jp-daily-report --version/--dry-run）を実行する。
 *  2. .mcpb（pack-mcpb の成果物）を展開して
 *     node dist/index.js --version/--self-test を実行する。
 * 展開時は重複エントリ・境界・CRC・サイズを検査し、展開した束の
 * package.json／manifest.json の名前・版数等も照合する（判定73）。
 * ネットワークは使わない: tarball側の本番依存は、導入済みの
 * node_modules（npm ci の成果物）から lockfile の本番依存集合だけを
 * 複写して満たす。.mcpb 側は束内の node_modules をそのまま使う。
 * 前提: dist/ がビルド済みで、.mcpb が作成済みであること
 * （verify:distribution／CI distribution ジョブの並びで満たされる）。
 * 使い方: node scripts/check-distribution-smoke.mjs
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync } from "node:zlib";

// 引数は取らない。未知の引数を黙って無視して検証へ進まない（判定61）。
if (process.argv.length > 2) {
  console.error("使い方: node scripts/check-distribution-smoke.mjs（引数はありません）");
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let pkg;
try {
  pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
} catch {
  console.error("エラー: package.json を読めません（存在しないかJSONとして不正です）。");
  process.exit(1);
}
// 失敗は例外で伝え、finally の一時ディレクトリ後片付けを必ず通す
const fail = (msg) => { throw new Error(msg); };

// 展開先の外へ書かない（tar/zip のパス traversal・絶対パスを拒否する）。
// Windowsでは "\" も区切りになるため、"..\evil" 形式やドライブ指定
// （C:...）・制御文字を含む名前も拒否する（判定73）。
// 判定74 #1522: 展開サイズの上限。壊れた束・圧縮爆弾で一時領域を
// 埋めないよう、1ファイル・合計・件数の上限を超えたら展開を止める。
const MAX_EXTRACT_FILE_BYTES = 64 * 1024 * 1024;
const MAX_EXTRACT_TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_EXTRACT_ENTRIES = 20000;
const safeJoin = (base, name) => {
  // 判定75 #1553: "." 区切りや空区切り（a/./b・a//b）を黙って正規化すると、
  // 同名ファイルの重複検査（生の名前で照合）をすり抜けて後勝ち上書きになる。
  // 末尾スラッシュ（ディレクトリエントリ）だけを許し、それ以外は拒否する。
  const rawParts = name.split("/");
  if (rawParts[rawParts.length - 1] === "") rawParts.pop();
  const parts = rawParts;
  if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name)
      || /[\u0000-\u001f\u007f]/.test(name)
      || parts.includes("..") || parts.includes(".") || parts.includes("")
      || parts.length === 0)
    throw new Error(`配布物に不正なパスがあります: ${name}`);
  return join(base, ...parts);
};

// ZIPのCRC-32（展開データの破損を、実行スモークの成否に頼らず検出する）
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = (buf) => {
  let crc = -1;
  for (const byte of buf) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
};

/** .tgz（ustar/pax/GNU longname）を展開する。外部tarに依存しない。 */
function extractTarGz(path, dest) {
  const buf = gunzipSync(readFileSync(path),
    /** @type {any} */ ({ maxBuffer: MAX_EXTRACT_TOTAL_BYTES + 1024 * 1024 }));
  let off = 0, longName = null, totalBytes = 0, entryCount = 0;
  const seenFiles = new Set(); // 同名ファイルの後勝ち上書きで検証をすり抜けない
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const str = (s, e) => header.toString("utf8", s, e).replace(/\0.*$/, "");
    // 判定77 #1641: tarヘッダのチェックサム・ustarマジック・8進形式を
    // 検証する（読む実装によって解釈が変わる壊れたヘッダを通さない）。
    const octalField = (start, end) => {
      const raw = header.subarray(start, end);
      if (raw[0] & 0x80) return null; // base-256形式は受け付けない
      const text = raw.toString("ascii").replace(/\0.*$/, "").trim();
      return /^[0-7]+$/.test(text) ? parseInt(text, 8) : null;
    };
    const storedChecksum = octalField(148, 156);
    let checksum = 0;
    for (let i = 0; i < 512; i++)
      checksum += (i >= 148 && i < 156) ? 0x20 : header[i];
    const magic = header.toString("ascii", 257, 263);
    if (storedChecksum === null || storedChecksum !== checksum
        || (magic !== "ustar\0" && magic !== "ustar ")
        || octalField(100, 108) === null || octalField(124, 136) === null
        || octalField(136, 148) === null)
      throw new Error("tarball のヘッダが壊れています（チェックサム／ustarマジック／8進形式。判定77 #1641）");
    const size = octalField(124, 136);
    if (!Number.isFinite(size) || size < 0
        || off + 512 + size > buf.length)
      throw new Error("tarball のヘッダが壊れています");
    if (++entryCount > MAX_EXTRACT_ENTRIES)
      throw new Error(`tarball のエントリ数が上限（${MAX_EXTRACT_ENTRIES}件）を超えています`);
    if (size > MAX_EXTRACT_FILE_BYTES || (totalBytes += size) > MAX_EXTRACT_TOTAL_BYTES)
      throw new Error("tarball の展開サイズが上限を超えています");
    const type = String.fromCharCode(header[156] || 48);
    const prefix = str(345, 500);
    let name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    longName = null;
    const data = buf.subarray(off + 512, off + 512 + size);
    if (type === "L") { longName = data.toString("utf8").replace(/\0.*$/, ""); }
    else if (type === "x" || type === "g") {
      // pax 拡張ヘッダ: path= があれば次のエントリ名として使う
      const m = data.toString("utf8").match(/\d+ path=([^\n]+)\n/);
      if (m) longName = m[1];
    } else if (type === "5") {
      mkdirSync(safeJoin(dest, name), { recursive: true });
    } else if (type === "0" || type === "\0" || type === "") {
      // 判定76: 大小文字・Unicode正規化で同名になるエントリも、展開先
      // （Windows/macOS）で後勝ち上書きになるため重複として拒否する。
      const seenKey = name.normalize("NFC").toLowerCase();
      if (seenFiles.has(seenKey))
        throw new Error(`tarball に重複したファイルエントリがあります: ${name}`);
      seenFiles.add(seenKey);
      const out = safeJoin(dest, name);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, data);
      const mode = octalField(100, 108) ?? 0o644;
      if (mode & 0o111) chmodSync(out, 0o755);
    } else {
      throw new Error(`tarball に通常ファイルでないエントリがあります（type=${type}）: ${name}`);
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
}

/** .mcpb（ZIP）を展開する。外部unzipに依存しない。 */
function extractZip(path, dest) {
  const buf = readFileSync(path);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50
      && i + 22 + buf.readUInt16LE(i + 20) === buf.length) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(".mcpb のZIP終端レコードが見つかりません");
  const countThisDisk = buf.readUInt16LE(eocd + 8);
  const count = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  let off = buf.readUInt32LE(eocd + 16);
  // 件数だけを信じない（pack-mcpb と同じく中央ディレクトリの実範囲と照合）
  // 判定76: 件数を少なく偽ると、中央ディレクトリ末尾の余分なエントリを
  // smoke だけが見落として合格していた（pack-mcpb 側は検出する）。
  // ディスク番号・このディスクの件数・走査後の終端位置まで照合する。
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0
      || countThisDisk !== count
      || count === 0xffff || centralSize === 0xffffffff || off === 0xffffffff
      || off + centralSize !== eocd)
    throw new Error(".mcpb のZIP中央ディレクトリの件数・サイズが終端レコードと一致しません");
  if (count > MAX_EXTRACT_ENTRIES)
    throw new Error(`.mcpb のエントリ数が上限（${MAX_EXTRACT_ENTRIES}件）を超えています`);
  const seenNames = new Set();
  let totalBytes = 0;
  for (let n = 0; n < count; n++) {
    if (off + 46 > eocd || buf.readUInt32LE(off) !== 0x02014b50)
      throw new Error(".mcpb のZIP中央ディレクトリが壊れています");
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOffset = buf.readUInt32LE(off + 42);
    if (off + 46 + nameLen + extraLen + commentLen > eocd)
      throw new Error(".mcpb のZIP中央ディレクトリが壊れています");
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);
    // 判定76: 末尾スラッシュの有無・大小文字・Unicode正規化で同名に
    // なるエントリも重複として拒否する（展開先での後勝ち上書き防止）。
    const seenKey = name.replace(/\/$/, "").normalize("NFC").toLowerCase();
    if (seenNames.has(seenKey))
      throw new Error(`.mcpb に重複したエントリがあります: ${name}`);
    seenNames.add(seenKey);
    // シンボリックリンク等の特殊エントリは展開しない（pack-mcpb と同方針）。
    // 判定78: 作成元OSによらず外部属性の種別・modeを検査し、名前と
    // 種別・DOSディレクトリ属性の不一致、開始ディスク番号が0でない
    // エントリも拒否する（読む実装によって解釈が変わる束を通さない）。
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
        throw new Error(`.mcpb に通常ファイルでないエントリがあります: ${name}`);
      if (kind === 0o100000) {
        const perm = mode & 0o7777;
        if ((perm & 0o7000) !== 0 || (perm & 0o022) !== 0 || (perm & 0o400) === 0)
          throw new Error(`.mcpb の ${name} のmode ${perm.toString(8)} が不正です（setuid等・group/other書込み可・所有者読取不可は拒否します）`);
        if ((perm & 0o111) !== 0 && name !== "dist/index.js"
            && name !== "scripts/daily-report.mjs"
            && !name.startsWith("node_modules/"))
          throw new Error(`.mcpb の ${name} に実行ビットがあります（入口・定期レポート・依存配下以外は拒否します）`);
      }
    }
    if (name.endsWith("/")) {
      // 判定76: ディレクトリエントリも展開先境界を検査する
      // （"../evil/" 等を黙って無視せず不正パスとして拒否する）。
      // 判定77 #1641: ディレクトリエントリにもフラグ（暗号化）・
      // 圧縮方式・サイズ0・ローカルヘッダ一致を要求する。
      const centralFlags = buf.readUInt16LE(off + 8);
      if ((centralFlags & 1) !== 0)
        throw new Error(`.mcpb に暗号化されたエントリがあります: ${name}`);
      if (method !== 0 && method !== 8)
        throw new Error(`.mcpb の圧縮方式 ${method} に対応していません`);
      if (crc !== 0 || compSize !== 0 || uncompSize !== 0)
        throw new Error(`.mcpb のディレクトリエントリのサイズが0ではありません: ${name}`);
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50)
        throw new Error(".mcpb のZIPローカルヘッダが壊れています");
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localFlags = buf.readUInt16LE(localOffset + 6);
      if (centralFlags !== localFlags)
        throw new Error(`.mcpb のZIP中央／ローカルヘッダのフラグが一致しません: ${name}`);
      if (localOffset + 30 + localNameLen > buf.length
        || buf.toString("utf8", localOffset + 30, localOffset + 30 + localNameLen) !== name
        || (localFlags & 1) !== 0
        || buf.readUInt16LE(localOffset + 8) !== method
        || ((localFlags & 8) === 0
          && (buf.readUInt32LE(localOffset + 14) !== crc
            || buf.readUInt32LE(localOffset + 18) !== compSize
            || buf.readUInt32LE(localOffset + 22) !== uncompSize)))
        throw new Error(".mcpb のZIPローカルヘッダと中央ディレクトリが一致しません（ディレクトリエントリ。判定77 #1641）");
      mkdirSync(safeJoin(dest, name), { recursive: true });
    } else {
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50)
        throw new Error(".mcpb のZIPローカルヘッダが壊れています");
      // ローカルヘッダ側の名前が中央と違う束は、読む実装によって見える
      // ファイル名が変わるため拒否する（pack-mcpb と同判定。判定75 #1553）。
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      if (localOffset + 30 + localNameLen > buf.length
        || buf.toString("utf8", localOffset + 30, localOffset + 30 + localNameLen) !== name)
        throw new Error(".mcpb のZIPローカルヘッダと中央ディレクトリの名前が一致しません");
      // 判定76: ローカルヘッダ側の方式・CRC・サイズが中央と違う束や、
      // 暗号化フラグ付きの束は、読む実装によって展開結果が変わるため
      // 拒否する（data descriptor 形式ではローカル側が0の場合がある）。
      const centralFlags = buf.readUInt16LE(off + 8);
      const localFlags = buf.readUInt16LE(localOffset + 6);
      if (centralFlags !== localFlags)
        throw new Error(`.mcpb のZIP中央／ローカルヘッダのフラグが一致しません: ${name}`);
      if ((centralFlags & 1) !== 0 || (localFlags & 1) !== 0)
        throw new Error(`.mcpb に暗号化されたエントリがあります: ${name}`);
      if (buf.readUInt16LE(localOffset + 8) !== method
          || ((localFlags & 8) === 0
            && (buf.readUInt32LE(localOffset + 14) !== crc
              || buf.readUInt32LE(localOffset + 18) !== compSize
              || buf.readUInt32LE(localOffset + 22) !== uncompSize)))
        throw new Error(".mcpb のZIPローカルヘッダと中央ディレクトリの方式・CRC・サイズが一致しません");
      const dataStart = localOffset + 30
        + localNameLen + buf.readUInt16LE(localOffset + 28);
      if (dataStart > buf.length || dataStart + compSize > buf.length)
        throw new Error(".mcpb のZIPデータ範囲が壊れています");
      if (uncompSize > MAX_EXTRACT_FILE_BYTES
          || (totalBytes += uncompSize) > MAX_EXTRACT_TOTAL_BYTES)
        throw new Error(".mcpb の展開サイズが上限を超えています");
      const comp = buf.subarray(dataStart, dataStart + compSize);
      let data;
      try {
        data = method === 0 ? comp
          : method === 8 ? inflateRawSync(comp, /** @type {any} */ ({ maxBuffer: MAX_EXTRACT_FILE_BYTES }))
          : (() => { throw new Error(`.mcpb の圧縮方式 ${method} に対応していません`); })();
      } catch (e) {
        if (e instanceof Error && e.message.startsWith(".mcpb の圧縮方式")) throw e;
        throw new Error(`.mcpb のZIP展開に失敗しました: ${name}`);
      }
      if (data.length !== uncompSize)
        throw new Error(`.mcpb の展開後サイズが中央ディレクトリと一致しません: ${name}`);
      if (crc32(data) !== crc)
        throw new Error(`.mcpb のCRCが一致しません（破損しています）: ${name}`);
      const out = safeJoin(dest, name);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, data);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  // 判定76: 件数分の走査で中央ディレクトリ末尾に届かない束
  // （余分なエントリが隠れている）は合格にしない。
  if (off !== eocd)
    throw new Error(".mcpb のZIP中央ディレクトリの件数・サイズが終端レコードと一致しません");
}

// npm の場所は親プロセスの PATH（テストの偽npm差し替えも含む）から
// 絶対パスで特定する。子プロセス環境は下の cleanEnv で最小化するため、
// 固定PATH（Node本体の隣＋標準ディレクトリ）に npm が無い環境
// （node と npm の配置が分かれている場合）でも起動できるようにする。
// PATHで見つからなければ npm-cli.js（npm_execpath／Node本体の隣）を
// node で直接起動する（Windowsでは npm は .cmd のためこちらが必須）。
const npmFromPath = process.platform !== "win32"
  ? (process.env.PATH ?? "").split(delimiter).filter(Boolean)
      .map((d) => join(d, "npm")).find((p) => existsSync(p))
  : undefined;
const npmCli = npmFromPath ? undefined
  : [process.env.npm_execpath,
      join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
      join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")]
      .find((p) => p && basename(p) === "npm-cli.js" && existsSync(p));

// 判定78: 子プロセス環境は許可集合だけに最小化する。親の環境を
// 引き継ぐと、秘密env（トークン・鍵）やNODE_OPTIONS/NODE_PATH等の
// 挙動変更が展開した配布物の実行へ持ち込まれる。PATHも固定し
// （Node本体の隣＋標準ディレクトリだけ）、HOME・一時領域・npm
// キャッシュは作業用一時ディレクトリへ寄せる。
const work = mkdtempSync(join(tmpdir(), "base-mcp-smoke-"));
mkdirSync(join(work, "home"), { recursive: true });
const cleanEnv = {
  PATH: [dirname(process.execPath),
    ...(process.platform === "win32"
      ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")]
      : ["/usr/local/bin", "/usr/bin", "/bin"])].join(delimiter),
  HOME: join(work, "home"),
  TMPDIR: work,
  LANG: "C.UTF-8",
  TZ: "Asia/Tokyo",
  npm_config_cache: join(work, "npm-cache"),
  npm_config_userconfig: join(work, "home", ".npmrc"),
  ...(process.platform === "win32" ? {
    SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
    windir: process.env.windir ?? process.env.SystemRoot ?? "C:\\Windows",
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    ComSpec: join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"),
  } : {}),
};

const run = (label, cmd, args, cwd) => {
  try {
    return execFileSync(cmd, args,
      { cwd, encoding: "utf8", env: cleanEnv, timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    if (e.stdout) process.stdout.write(e.stdout);
    if (e.stderr) process.stderr.write(e.stderr);
    fail(`配布物実行スモーク失敗: ${label}`);
  }
};
const expectVersion = (label, out) => {
  if (!out.includes(pkg.version))
    fail(`配布物実行スモーク失敗: ${label} の出力に版数 ${pkg.version} がありません: ${out.trim()}`);
};
const expectSelfTest = (label, out) => {
  let parsed;
  try { parsed = JSON.parse(out); } catch { fail(`配布物実行スモーク失敗: ${label} の出力がJSONではありません`); }
  if (parsed?.ok !== true)
    fail(`配布物実行スモーク失敗: ${label} が ok:true を返しませんでした`);
};

// 判定74 #1523: 同じ版数の古い束（版上げ忘れ・作り直し忘れ）は版数照合
// だけでは検出できない。展開した束のファイル（依存配下を除く）が現在の
// リポジトリの実物とバイト一致するか照合する。
const assertBundleMatchesSource = (label, bundleDir, skipDirs = []) => {
  const walk = (dir, prefix = "") => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!skipDirs.includes(rel)) walk(join(dir, entry.name), rel);
      } else if (entry.isFile()) {
        const source = join(root, ...rel.split("/"));
        if (!existsSync(source)
            || !readFileSync(join(dir, entry.name)).equals(readFileSync(source)))
          fail(`${label} の ${rel} が現在のリポジトリと一致しません（同じ版数の古い束の可能性があります。作り直してください）。`);
      } else {
        fail(`${label} に通常ファイルでないエントリがあります: ${rel}`);
      }
    }
  };
  walk(bundleDir);
};

// 判定77 #1640: 同梱物の欠落・余分を期待集合と双方向照合する
// （入口だけ動く欠落束を合格にしない。依存配下 node_modules は除く）。
const collectBundleFiles = (bundleDir, skipDirs = []) => {
  const files = new Set();
  const walk = (dir, prefix = "") => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!skipDirs.includes(rel)) walk(join(dir, entry.name), rel);
      } else if (entry.isFile()) files.add(rel);
    }
  };
  walk(bundleDir);
  return files;
};
const assertBundleComplete = (label, bundleDir, expected, skipDirs = []) => {
  const actual = collectBundleFiles(bundleDir, skipDirs);
  const missing = [...expected].filter((f) => !actual.has(f)).sort();
  const extra = [...actual].filter((f) => !expected.has(f)).sort();
  if (missing.length > 0 || extra.length > 0)
    fail(`${label} の同梱物が期待集合と一致しません（判定77 #1640）`
      + `${missing.length ? ` 欠落: ${missing.join(", ")}` : ""}`
      + `${extra.length ? ` 余分: ${extra.join(", ")}` : ""}。作り直してください。`);
};
// 判定78: dist期待集合はdist実物の走査でなくsrc/*.tsから導出する
// （余分なdistファイルが期待集合へ自己許可で入らない）。
// .mts/.cts/.tsx等の未対応拡張子は導出漏れになるため明示拒否する。
const sourceDistFiles = () => {
  if (!existsSync(join(root, "src"))) return [];
  const srcFiles = readdirSync(join(root, "src"), { recursive: true })
    .map((f) => String(f).split("\\").join("/"));
  for (const f of srcFiles)
    if (/\.(mts|cts|tsx|jsx)$/.test(f))
      fail(`src/${f} の拡張子は未対応です（dist導出漏れ防止のため拒否します。判定78）`);
  return srcFiles
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts")
      && !f.endsWith(".test.ts") && !f.endsWith(".spec.ts"))
    .map((f) => `dist/${f.replace(/\.ts$/, ".js")}`)
    .sort();
};

try {
  if (!existsSync(join(root, "dist/index.js")))
    fail("dist/ がありません。先に npm run build を実行してください。");
  if (!existsSync(join(root, "node_modules")))
    fail("node_modules/ がありません。先に npm ci を実行してください（本番依存の複写元）。");
  const mcpbPath = join(root, `base-mcp-jp-${pkg.version}.mcpb`);
  if (!existsSync(mcpbPath))
    fail(`${basename(mcpbPath)} がありません。先に npm run pack:mcpb を実行してください。`);

  // 1) tarball を作って一時導入し、両binを実行する
  const packOut = run("npm pack",
    npmCli ? process.execPath : (npmFromPath ?? "npm"),
    [...(npmCli ? [npmCli] : []),
      "pack", "--ignore-scripts", "--json", "--pack-destination", work],
    root);
  // 判定77 #1648: npm pack 出力は複数件・filenameの封じ込め破りを
  // check-pack と同形状で検証する（先頭だけ見て合格にしない）。
  let tarballName;
  try {
    const parsed = JSON.parse(packOut);
    if (!Array.isArray(parsed) || parsed.length !== 1
        || parsed[0]?.name !== pkg.name || parsed[0]?.version !== pkg.version
        || !Array.isArray(parsed[0]?.files)
        || !parsed[0].files.every((f) => typeof f?.path === "string"))
      throw new Error("shape");
    const paths = parsed[0].files.map((f) => f.path);
    if (new Set(paths.map((x) => x.normalize("NFC").toLowerCase())).size !== paths.length)
      throw new Error("duplicate");
    tarballName = parsed[0].filename;
  } catch {
    fail("npm pack --json の出力形式が想定と異なります（1件ちょうど・名前/版数・files一覧。判定77 #1648）。");
  }
  if (typeof tarballName !== "string"
      || tarballName !== `${pkg.name}-${pkg.version}.tgz`
      || basename(tarballName) !== tarballName
      || !existsSync(join(work, tarballName)))
    fail("npm pack の成果物（tarball）が見つかりません（filenameは封じ込めた期待名ちょうど。判定77 #1648）。");
  const appDir = join(work, "app");
  const pkgDir = join(appDir, "node_modules", pkg.name);
  mkdirSync(pkgDir, { recursive: true });
  const extractDir = join(work, "tarball");
  mkdirSync(extractDir, { recursive: true });
  extractTarGz(join(work, tarballName), extractDir);
  // npm tarball は package/ 配下に中身が入る
  cpSync(join(extractDir, "package"), pkgDir, { recursive: true });
  // 本番依存は lockfile の本番集合だけを導入済み node_modules から複写する
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  for (const [path, meta] of Object.entries(lock.packages ?? {})) {
    if (!path.startsWith("node_modules/") || meta.dev) continue;
    const src = join(root, path);
    if (!existsSync(src)) fail(`本番依存 ${path} が node_modules にありません。npm ci を実行してください。`);
    // symlink のままだと複写先が元の node_modules を指し、
    // 「一時導入した物」の検証にならないため拒否する（判定73）。
    if (!lstatSync(src).isDirectory())
      fail(`本番依存 ${path} が通常ディレクトリではありません（symlink等）。npm ci を実行してください。`);
    cpSync(src, join(appDir, path), { recursive: true, dereference: false });
  }
  // bin は展開した package.json の宣言から導出し、実物を実行する。
  // 展開した束自体の名前・版数も照合する（古い束でも入口だけ動けば
  // 合格する、という取り違えを防ぐ。判定73）。
  let installedPkg;
  try {
    installedPkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  } catch {
    fail("tarball の package.json を読めません（存在しないかJSONとして不正です）。");
  }
  if (installedPkg.name !== pkg.name || installedPkg.version !== pkg.version)
    fail(`tarball の package.json（${installedPkg.name}@${installedPkg.version}）が`
      + `現在の package.json（${pkg.name}@${pkg.version}）と一致しません。`);
  const binTarget = (name) => {
    const target = installedPkg.bin?.[name];
    if (!target) fail(`tarball の package.json に bin ${name} がありません。`);
    // 判定74 #1521: binの指す先が展開先の外（../等・絶対パス）だと、
    // 束の外の任意ファイルを実行してしまうため封じ込める。
    const abs = resolve(pkgDir, target);
    const rel = relative(pkgDir, abs);
    if (isAbsolute(target) || rel === "" || rel === ".."
        || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      fail(`tarball の bin ${name} の指す先 ${target} が展開先の外を指しています。`);
    if (!existsSync(abs)) fail(`tarball の bin ${name} の指す先 ${target} が同梱されていません。`);
    return abs;
  };
  const runBin = (name, args) => {
    const target = binTarget(name);
    if (process.platform === "win32")
      return run(`${name} ${args.join(" ")}`, process.execPath, [target, ...args], appDir);
    // npm が作る .bin シムと同じ形（symlink＋shebang実行）で起動する
    const binDir = join(appDir, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    const shim = join(binDir, name);
    if (!existsSync(shim)) symlinkSync(target, shim);
    chmodSync(target, 0o755);
    return run(`${name} ${args.join(" ")}`, shim, args, appDir);
  };
  {
    // 判定78: 期待集合は明示許可集合（check-packのEXPECTED_FILESと
    // 同一）。package.json filesや実物走査から導出すると、filesへ
    // 足す／実物を置くだけで自己許可になるため導出しない。
    const EXPECTED_TARBALL_FILES = [
      "README.md", "README.en.md", "llms.txt", "LICENSE",
      "scripts/daily-report.mjs", "icon.png", "SUPPORT.md", "CHANGELOG.md",
      "SECURITY.md", "server.json", "manifest.json",
      "docs/tools.md", "docs/setup-guide.md",
      // npmが同梱ディレクトリ配下から自動で入れる索引
      "docs/README.md",
      "package.json",
    ];
    const expected = new Set([...EXPECTED_TARBALL_FILES, ...sourceDistFiles()]);
    assertBundleComplete("tarball", pkgDir, expected);
  }
  assertBundleMatchesSource("tarball", pkgDir);
  expectVersion("base-mcp-jp --version", runBin("base-mcp-jp", ["--version"]));
  expectSelfTest("base-mcp-jp --self-test", runBin("base-mcp-jp", ["--self-test"]));
  expectVersion("base-mcp-jp-daily-report --version",
    runBin("base-mcp-jp-daily-report", ["--version"]));
  runBin("base-mcp-jp-daily-report", ["--dry-run"]);

  // 2) .mcpb を展開して入口を実行する（束内 node_modules を使う）
  const mcpbDir = join(work, "mcpb");
  mkdirSync(mcpbDir, { recursive: true });
  extractZip(mcpbPath, mcpbDir);
  // 束内 manifest 自体も照合する。古い manifest（版数・readonly引数・
  // トークン必須の食い違い）の束は、入口が動いても合格にしない（判定73）。
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(mcpbDir, "manifest.json"), "utf8"));
  } catch {
    fail(".mcpb の manifest.json を読めません（存在しないかJSONとして不正です）。");
  }
  // 判定76: --readonly を含むだけの束（追加引数・env有効化フラグ・
  // user_config追加項目入り）を smoke 合格にしない。宣言がある項目は
  // 明示集合の範囲内だけを許す（完全一致は pack-mcpb/check-server-json）。
  const m = (manifest !== null && typeof manifest === "object" && !Array.isArray(manifest))
    ? manifest : {};
  const mcpConfig = m.server?.mcp_config ?? {};
  const tokenConfig = m.user_config?.base_access_token;
  const manifestEnv = (mcpConfig.env !== null && typeof mcpConfig.env === "object"
    && !Array.isArray(mcpConfig.env)) ? mcpConfig.env : {};
  const mcpbArgs = Array.isArray(mcpConfig.args) ? mcpConfig.args : [];
  // 判定78: manifest単独でも入口引数・readonly・トークンenv宣言を
  // 明示集合ちょうどで照合する（省略・追加のどちらも合格にしない。
  // pack-mcpb／check-server-jsonと同水準）。
  if (m.name !== pkg.name || m.version !== pkg.version
      || m.server?.type !== "node"
      || m.server?.entry_point !== "dist/index.js"
      || mcpConfig.command !== "node"
      || JSON.stringify(mcpbArgs)
        !== JSON.stringify(["${__dirname}/dist/index.js", "--readonly"])
      || JSON.stringify(Object.keys(manifestEnv).sort())
        !== JSON.stringify(["BASE_ACCESS_TOKEN"])
      || manifestEnv.BASE_ACCESS_TOKEN !== "${user_config.base_access_token}"
      || JSON.stringify(Object.keys(m.user_config ?? {}).sort())
        !== JSON.stringify(["base_access_token"])
      || tokenConfig?.type !== "string"
      || tokenConfig?.required !== true || tokenConfig?.sensitive !== true)
    fail(".mcpb の manifest.json（名前・版数・entry_point・--readonly引数・"
      + "トークンの必須/sensitive・env/user_configの明示集合）が現在の package.json と一致しません。"
      + "npm run pack:mcpb で作り直してください。");
  {
    const copyList = ["manifest.json", "package.json", "README.md", "README.en.md",
      "LICENSE", "SECURITY.md", "SUPPORT.md", "CHANGELOG.md", "llms.txt",
      "icon.png", "scripts/daily-report.mjs"];
    // 判定78: 実在するものだけを期待集合にしない（欠落を自己許可しない）
    const expected = new Set([...copyList, ...sourceDistFiles()]);
    assertBundleComplete(".mcpb", mcpbDir, expected, ["node_modules"]);
  }
  assertBundleMatchesSource(".mcpb", mcpbDir, ["node_modules"]);
  const entry = join(mcpbDir, "dist/index.js");
  if (!existsSync(entry)) fail(".mcpb に dist/index.js がありません。");
  expectVersion(".mcpb node dist/index.js --version",
    run(".mcpb --version", process.execPath, [entry, "--version"], mcpbDir));
  expectSelfTest(".mcpb node dist/index.js --self-test",
    run(".mcpb --self-test", process.execPath, [entry, "--self-test"], mcpbDir));

  console.log(`配布物実行スモーク合格: tarball両bin（--version/--self-test/daily-report --dry-run）＋.mcpb展開実行（v${pkg.version}、ネットワーク不使用）`);
} catch (e) {
  console.error(`エラー: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
