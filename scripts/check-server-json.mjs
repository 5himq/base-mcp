#!/usr/bin/env node
/**
 * server.json（公式MCPレジストリ用）と manifest.json（.mcpb用）の
 * ローカル検証（#644）。
 * 公式スキーマ全体の代替ではなく、配布で落としやすい条件だけを機械確認する:
 * 必須項目・説明100文字以内・版数一致・icons形式・秘密系envのisSecret・
 * 配布メタデータ（homepage/repository/author/license/title/support/icons）の
 * package.json／server.json／manifest.json 横断一致・
 * packageArgumentsの読み取り専用既定・必須env（BASE_ACCESS_TOKEN）の宣言・
 * 未宣言env（BASE_MCP_PROFILES等）に触れる説明の手動追加案内。
 * 宣言の最小化も機械強制する: server.json の env は明示した5件ちょうど、
 * packageArguments は --readonly 1件ちょうど、manifest.json の
 * user_config は base_access_token 1件ちょうど・mcp_config の env/args は
 * 明示集合ちょうどとし、追加env・追加引数・user_config経由の
 * 有効化フラグ（書き込み・危険操作・個人情報解除等）を検出して落とす。
 * 使い方: node scripts/check-server-json.mjs
 */
// 引数は取らない。未知の引数を黙って無視して検証へ進まない（判定61）。
if (process.argv.length > 2) {
  console.error("使い方: node scripts/check-server-json.mjs（引数はありません）");
  process.exit(1);
}
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// 判定77 #1637: JSON.parse は重複キーを後勝ちで黙って捨てるため、
// 配布JSON（package/server/manifest/package-lock）は読み込み前に
// 重複キーを検出して拒否する（読み手によって見える値が変わる束を防ぐ）。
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
// 判定73: 前提JSONの欠落・不正はスタックトレースでなく理由1行で終わる。
const readJson = (rel) => {
  let text;
  try {
    text = readFileSync(join(root, rel), "utf8");
  } catch {
    console.error(`エラー: ${rel} を読めません（存在しないかJSONとして不正です）。`);
    process.exit(1);
  }
  const dups = findDuplicateJsonKeys(text);
  if (dups.length > 0) {
    console.error(`エラー: ${rel} に重複キーがあります（判定77 #1637）: ${dups.join(", ")}`);
    process.exit(1);
  }
  try {
    return JSON.parse(text);
  } catch {
    console.error(`エラー: ${rel} を読めません（存在しないかJSONとして不正です）。`);
    process.exit(1);
  }
};
const errors = [];
const check = (cond, message) => { if (!cond) errors.push(message); };
// 判定75 #1556: JSONとして読めても形状が違う（environmentVariables が
// 配列でない・項目が null・description が数値等）と、検証エラー一覧でなく
// TypeError のスタックトレースで落ちていた。形状を正規化して通常の
// 検証エラーとして報告し、想定外の前提失敗も理由1行で終わらせる。
process.on("uncaughtException", (e) => {
  console.error(`エラー: server.json検証を実行できません: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
const asObject = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : {});
const asArray = (v) => (Array.isArray(v) ? v : []);
const asText = (v) => (typeof v === "string" ? v : "");

const pkg = asObject(readJson("package.json"));
const sj = asObject(readJson("server.json"));
// 判定77 #1636: server.json／manifest.json の未知フィールドは、
// 許可キーの明示集合で拒否する（remotes・compatibility.platforms・
// packages[]内への追加宣言等が、宣言最小化の検査をすり抜けて
// レジストリ／ホスト側でだけ有効になる形を防ぐ）。
const checkAllowedKeys = (obj, allowed, where) => {
  for (const key of Object.keys(asObject(obj)))
    check(allowed.includes(key),
      `${where} に未知フィールド ${key} があります（許可キー: ${allowed.join(", ")}。判定77 #1636）`);
};
checkAllowedKeys(sj, ["$schema", "name", "title", "description", "version",
  "websiteUrl", "repository", "packages", "icons"], "server.json");
checkAllowedKeys(sj.repository, ["source", "url"], "server.json repository");
for (const [pi, pack] of asArray(sj.packages).entries()) {
  checkAllowedKeys(pack, ["environmentVariables", "identifier", "runtimeHint",
    "registryType", "transport", "version", "packageArguments"],
    `server.json packages[${pi}]`);
  checkAllowedKeys(asObject(pack).transport, ["type"],
    `server.json packages[${pi}].transport`);
  for (const [ei, env] of asArray(asObject(pack).environmentVariables).entries())
    checkAllowedKeys(env, ["description", "isRequired", "isSecret", "name"],
      `server.json packages[${pi}].environmentVariables[${ei}]`);
  for (const [ai, arg] of asArray(asObject(pack).packageArguments).entries())
    checkAllowedKeys(arg, ["type", "value", "description"],
      `server.json packages[${pi}].packageArguments[${ai}]`);
}
for (const [ii, icon] of asArray(sj.icons).entries())
  checkAllowedKeys(icon, ["src", "mimeType", "sizes"], `server.json icons[${ii}]`);
{
  const manifest77 = asObject(readJson("manifest.json"));
  checkAllowedKeys(manifest77, ["author", "description", "display_name",
    "homepage", "keywords", "license", "manifest_version", "name",
    "repository", "server", "user_config", "version", "icon", "support",
    "compatibility"], "manifest.json");
  checkAllowedKeys(manifest77.author, ["name", "url"], "manifest.json author");
  checkAllowedKeys(manifest77.repository, ["type", "url"], "manifest.json repository");
  checkAllowedKeys(manifest77.server, ["entry_point", "mcp_config", "type"],
    "manifest.json server");
  checkAllowedKeys(asObject(manifest77.server).mcp_config,
    ["args", "command", "env"], "manifest.json server.mcp_config");
  for (const [key, cfg] of Object.entries(asObject(manifest77.user_config)))
    checkAllowedKeys(cfg, ["description", "required", "sensitive", "title", "type"],
      `manifest.json user_config.${key}`);
  checkAllowedKeys(manifest77.compatibility, ["runtimes"],
    "manifest.json compatibility");
  checkAllowedKeys(asObject(manifest77.compatibility).runtimes, ["node"],
    "manifest.json compatibility.runtimes");
}
check(sj.$schema === "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json", "$schema が現行スキーマではありません");
check(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(sj.name ?? ""), "name の形式が不正です");
check(sj.name === pkg.mcpName, "name が package.json mcpName と一致しません");
check(typeof sj.description === "string" && sj.description.length >= 1 && sj.description.length <= 100, "description は1〜100文字です");
check(sj.version === pkg.version, "version が package.json と一致しません");
const sjIcons = asArray(sj.icons).map(asObject);
for (const icon of sjIcons) {
  check(/^https:\/\//.test(asText(icon.src)) && asText(icon.src).length <= 255, `icons.src が不正です: ${icon.src}`);
  check(["image/png", "image/jpeg", "image/jpg", "image/svg+xml", "image/webp"].includes(icon.mimeType), `icons.mimeType が不正です: ${icon.mimeType}`);
  for (const s of asArray(icon.sizes)) check(/^(\d+x\d+|any)$/.test(s), `icons.sizes が不正です: ${s}`);
}
check(sjIcons.length >= 1, "icons がありません");
const p = asObject(asArray(sj.packages)[0]);
check(p.registryType === "npm" && p.identifier === pkg.name, "packages[0] が npm の本パッケージではありません");
// 判定76: runtimeHint は check-docs 側だけにあったため、単独実行でも
// 導入コマンドの前提（npx）がずれた server.json を合格にしない。
check(p.runtimeHint === "npx", `packages[0].runtimeHint は npx です（現在: ${p.runtimeHint}）`);
check(p.version === pkg.version, "packages[0].version が package.json と一致しません");
check(asObject(p.transport).type === "stdio", "packages[0].transport.type は stdio です");
const envs = asArray(p.environmentVariables).map(asObject);
const secretNames = ["BASE_ACCESS_TOKEN", "BASE_MCP_WEBHOOK_URL", "BASE_MCP_WEBHOOK_SECRET"];
for (const e of envs) {
  check(typeof e.name === "string" && e.name.length > 0, "environmentVariables に name のない項目があります");
  check("isRequired" in e, `${e.name} に isRequired がありません`);
  // 判定76: "false" 等の文字列真偽値はレジストリのスキーマで弾かれる
  // 形のため、存在だけでなく boolean 型まで照合する。
  check(typeof e.isRequired === "boolean" && typeof e.isSecret === "boolean",
    `${e.name} の isRequired/isSecret は boolean にしてください（現在: ${JSON.stringify(e.isRequired)}/${JSON.stringify(e.isSecret)}）`);
  if (secretNames.includes(e.name) || /^BASE_MCP_TOKEN_/.test(e.name)) {
    check(e.isSecret === true, `${e.name} は isSecret: true にしてください`);
  }
}
for (const name of ["BASE_ACCESS_TOKEN"]) { // #711 最小集合
  check(envs.some((e) => e.name === name), `environmentVariables に必須の ${name} がありません`);
}
// #792 説明文が未宣言の環境変数を前提にする場合は、手動追加の案内を必須にする
// （レジストリUIからは未宣言envを設定できないため）
{
  const declared = new Set(envs.map((e) => e.name));
  const texts = [...envs.map((e) => asText(e.description)),
    ...asArray(p.packageArguments).map((a) => asText(asObject(a).description))];
  for (const text of texts) {
    for (const m of text.matchAll(/\b(BASE_(?:MCP|ACCESS|API)_[A-Z][A-Z0-9_]*)\b/g)) {
      if (declared.has(m[1])) continue;
      check(/not declared/.test(text) && /manually/.test(text),
        `server.json 説明が未宣言の ${m[1]} に触れていますが、手動追加（not declared / manually）の案内がありません`);
    }
  }
}
const args = asArray(p.packageArguments).map(asObject);
check(args.some((a) => a.type === "positional" && a.value === "--readonly"), "packageArguments に読み取り専用既定（--readonly）がありません");

// 宣言最小化の機械強制（追加env・追加引数・有効化フラグの検出）
{
  const EXPECTED_ENV = ["BASE_ACCESS_TOKEN", "BASE_ACCESS_TOKEN_FILE",
    "BASE_MCP_MASK_PII", "BASE_MCP_READONLY", "BASE_MCP_TOOL_PROFILE"];
  const envNamesNow = envs.map((e) => e.name).sort();
  check(JSON.stringify(envNamesNow) === JSON.stringify([...EXPECTED_ENV].sort()),
    `server.json environmentVariables が明示した最小集合（${EXPECTED_ENV.join(", ")}）と一致しません（現在: ${envNamesNow.join(", ")}）。追加envは宣言せず、手動追加案内に留めてください`);
  check(asArray(sj.packages).length === 1, "server.json packages は1件ちょうどにしてください");
  check(args.length === 1 && args[0]?.type === "positional" && args[0]?.value === "--readonly",
    `server.json packageArguments は --readonly 1件ちょうどにしてください（現在${args.length}件: ${args.map((a) => a.value ?? a.name ?? "?").join(", ")}）`);
  // 有効化フラグ・秘密系の追加宣言を名前でも検出する（最小集合検査の二重化）
  const enabling = /^(BASE_MCP_ENABLE_|BASE_MCP_UNMASK$|BASE_MCP_WEBHOOK_|BASE_MCP_PROFILES$|BASE_MCP_SHOPS$|BASE_MCP_AUDIT_LOG$|BASE_API_BASE_URL$)/;
  for (const e of envs)
    check(!enabling.test(e.name ?? ""), `server.json に有効化・秘密系env ${e.name} を宣言しないでください（宣言最小化）`);
  for (const a of args)
    check(!/--(mock|webhook|scheduler|profile|mask-pii)/.test(String(a.value ?? "")),
      `server.json packageArguments に追加引数 ${a.value} を宣言しないでください（宣言最小化）`);

  // manifest.json（.mcpb）: user_config はトークン1件ちょうど、env/args は明示集合ちょうど
  const manifest = asObject(readJson("manifest.json"));
  const userConfigKeys = Object.keys(asObject(manifest.user_config)).sort();
  check(JSON.stringify(userConfigKeys) === JSON.stringify(["base_access_token"]),
    `manifest.json user_config は base_access_token 1件ちょうどにしてください（現在: ${userConfigKeys.join(", ")}）。user_config経由の有効化フラグは追加しないでください`);
  const tokenCfg = asObject(asObject(manifest.user_config).base_access_token);
  check(tokenCfg.type === "string" && tokenCfg.required === true && tokenCfg.sensitive === true,
    "manifest.json base_access_token は type:string・required・sensitive にしてください");
  for (const [key, cfg] of Object.entries(asObject(manifest.user_config))) {
    check(!/enable|write|delete|publish|dispatch|cancel|unmask|webhook|mock/i.test(key),
      `manifest.json user_config に有効化フラグ ${key} を追加しないでください（宣言最小化）`);
    check(cfg?.type !== "boolean",
      `manifest.json user_config.${key} の boolean 型（有効化フラグ）は採用しません（宣言最小化）`);
  }
  const mcpConfig = asObject(asObject(manifest.server).mcp_config);
  check(manifest.server?.type === "node" && manifest.server?.entry_point === "dist/index.js",
    "manifest.json server は type:node・entry_point:dist/index.js にしてください");
  check(mcpConfig.command === "node", "manifest.json mcp_config.command は node にしてください");
  check(JSON.stringify(mcpConfig.args ?? []) === JSON.stringify(["${__dirname}/dist/index.js", "--readonly"]),
    `manifest.json mcp_config.args は ["\${__dirname}/dist/index.js", "--readonly"] ちょうどにしてください（現在: ${JSON.stringify(mcpConfig.args ?? [])}）`);
  const manifestEnv = asObject(mcpConfig.env);
  check(JSON.stringify(Object.keys(manifestEnv).sort()) === JSON.stringify(["BASE_ACCESS_TOKEN"])
    && manifestEnv.BASE_ACCESS_TOKEN === "${user_config.base_access_token}",
    `manifest.json mcp_config.env は BASE_ACCESS_TOKEN（user_config差し込み）1件ちょうどにしてください（現在: ${Object.keys(manifestEnv).join(", ")}）`);
  check(manifest.version === pkg.version, "manifest.json version が package.json と一致しません");
}


// 配布メタデータの横断一致（#876）: homepage / repository / author /
// license / title / support / icons が package.json・server.json・
// manifest.json で食い違わないこと。表記ゆれ（git+接頭辞・.git接尾辞）
// だけを正規化し、それ以外は完全一致を要求する。
{
  const manifest = asObject(readJson("manifest.json"));
  const normRepo = (url) => String(url ?? "")
    .replace(/^git\+/, "").replace(/\.git$/, "").replace(/\/$/, "");
  const repoUrl = normRepo(pkg.repository?.url);
  check(Boolean(repoUrl), "package.json repository.url がありません（#876）");
  check(pkg.repository?.type === "git", "package.json repository.type は git です（#876）");
  check(normRepo(manifest.repository?.url) === repoUrl && manifest.repository?.type === "git",
    `manifest.json repository が package.json と一致しません（#876、現在: ${manifest.repository?.url}）`);
  check(normRepo(sj.repository?.url) === repoUrl && sj.repository?.source === "github",
    `server.json repository が package.json と一致しません（#876、現在: ${sj.repository?.url}）`);
  check(pkg.bugs?.url === `${repoUrl}/issues`,
    `package.json bugs.url が repository の issues ではありません（#876、現在: ${pkg.bugs?.url}）`);
  check(manifest.support === `${repoUrl}/blob/main/SUPPORT.md`,
    `manifest.json support が repository の SUPPORT.md ではありません（#876、現在: ${manifest.support}）`);

  check(Boolean(pkg.homepage), "package.json homepage がありません（#876）");
  check(manifest.homepage === pkg.homepage,
    `manifest.json homepage が package.json と一致しません（#876、現在: ${manifest.homepage}）`);
  check(sj.websiteUrl === pkg.homepage,
    `server.json websiteUrl が package.json homepage と一致しません（#876、現在: ${sj.websiteUrl}）`);

  const owner = String(pkg.mcpName ?? "").match(/^io\.github\.([^/]+)\//)?.[1];
  check(Boolean(owner), "package.json mcpName から所有者を導出できません（#876）");
  check(pkg.author?.name === owner && pkg.author?.url === `https://github.com/${owner}`,
    `package.json author が mcpName の所有者と一致しません（#876、現在: ${JSON.stringify(pkg.author)}）`);
  check(manifest.author?.name === pkg.author?.name && manifest.author?.url === pkg.author?.url,
    `manifest.json author が package.json と一致しません（#876、現在: ${JSON.stringify(manifest.author)}）`);

  check(Boolean(pkg.license), "package.json license がありません（#876）");
  check(manifest.license === pkg.license,
    `manifest.json license が package.json と一致しません（#876、現在: ${manifest.license}）`);

  check(Boolean(sj.title), "server.json title がありません（#876）");
  check(manifest.display_name === sj.title,
    `manifest.json display_name が server.json title と一致しません（#876、現在: ${manifest.display_name} / ${sj.title}）`);
  check(manifest.name === pkg.name,
    `manifest.json name が package.json name と一致しません（#876、現在: ${manifest.name}）`);
  check(sj.description === pkg.description,
    "server.json description が package.json description と一致しません（#876）");

  check(JSON.stringify(manifest.keywords ?? []) === JSON.stringify(pkg.keywords ?? []),
    "manifest.json keywords が package.json keywords と一致しません（配布メタデータの横断一致）");
  check(manifest.icon === "icon.png",
    `manifest.json icon は icon.png です（#876、現在: ${manifest.icon}）`);
  check(sjIcons.length === 1
    && sjIcons[0]?.src === `${pkg.homepage}${manifest.icon}`
    && sjIcons[0]?.mimeType === "image/png"
    && JSON.stringify(asArray(sjIcons[0]?.sizes)) === JSON.stringify(["512x512"]),
    `server.json icons が homepage＋manifest.icon（512x512 PNG）と一致しません（#876、現在: ${JSON.stringify(sj.icons)}）`);
  // 判定70: verify:distribution 単独でも配布メタデータの実物一致を
  // 確認できるよう、check-docs側だけにあった検査をこちらにも置く。
  // manifest_version・Node互換宣言・icon.png実寸が宣言と食い違う束を
  // レジストリ／.mcpb配布前に落とす。
  check(manifest.manifest_version === "0.3",
    `manifest.json manifest_version は現行の 0.3 です（現在: ${manifest.manifest_version}）`);
  check(manifest.compatibility?.runtimes?.node === pkg.engines?.node,
    `manifest.json compatibility.runtimes.node が package.json engines.node（${pkg.engines?.node}）と一致しません（現在: ${manifest.compatibility?.runtimes?.node}）`);
  {
    const iconPath = join(root, "icon.png");
    let dims = null;
    // 判定76: 先頭24バイト（署名+IHDR寸法）だけでは、切り詰め・CRC破損・
    // IDAT欠落の壊れたPNGでも合格していた。全チャンクの境界・CRC・
    // IDAT有無・IEND終端まで照合する。
    let pngOk = false;
    if (existsSync(iconPath)) {
      const buf = readFileSync(iconPath);
      const crcTable = (() => {
        const table = new Int32Array(256);
        for (let n = 0; n < 256; n++) {
          let c = n;
          for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
          table[n] = c;
        }
        return table;
      })();
      const crc32 = (b) => {
        let crc = -1;
        for (const byte of b) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
        return (crc ^ -1) >>> 0;
      };
      if (buf.length >= 8
          && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        let off = 8, seenIdat = false, seenIend = false, first = true;
        // 判定77 #1638: IHDR重複・bit depth/color typeの妥当性・
        // PLTE必須（color type 3）・IDATのzlib展開と走査線長まで照合する
        // （CRCだけ合う壊れた画像を配布しない）。
        let ihdrCount = 0, plteCount = 0, plteLen = 0, ihdr = null;
        let idatEnded = false; // 判定78: IDAT連続性（間に別チャンクを挟まない）
        const idatParts = [];
        pngOk = true;
        while (off < buf.length) {
          if (off + 12 > buf.length) { pngOk = false; break; }
          const len = buf.readUInt32BE(off);
          const type = buf.toString("ascii", off + 4, off + 8);
          if (!/^[A-Za-z]{4}$/.test(type) || off + 12 + len > buf.length
              || crc32(buf.subarray(off + 4, off + 8 + len)) !== buf.readUInt32BE(off + 8 + len)) {
            pngOk = false; break;
          }
          if (first && (type !== "IHDR" || len !== 13)) { pngOk = false; break; }
          if (type === "IHDR") {
            ihdrCount++;
            if (len !== 13 || ihdrCount > 1) { pngOk = false; break; }
            ihdr = {
              width: buf.readUInt32BE(off + 8), height: buf.readUInt32BE(off + 12),
              bitDepth: buf[off + 16], colorType: buf[off + 17],
              compression: buf[off + 18], filter: buf[off + 19],
              interlace: buf[off + 20],
            };
            dims = `${ihdr.width}x${ihdr.height}`;
          }
          if (type === "PLTE") {
            plteCount++; plteLen = len;
            if (seenIdat || plteCount > 1 || len === 0 || len % 3 !== 0 || len > 768)
              { pngOk = false; break; }
          }
          // 判定78: 未知の必須チャンク（先頭大文字でIHDR/PLTE/IDAT/IEND
          // 以外）は解釈できない画像として拒否する。IDATは連続させる。
          if (/^[A-Z]/.test(type)
              && !["IHDR", "PLTE", "IDAT", "IEND"].includes(type))
            { pngOk = false; break; }
          if (type === "IDAT") {
            if (idatEnded) { pngOk = false; break; }
            seenIdat = true; idatParts.push(buf.subarray(off + 8, off + 8 + len));
          } else if (seenIdat && type !== "IEND") idatEnded = true;
          first = false;
          off += 12 + len;
          if (type === "IEND") { seenIend = len === 0 && off === buf.length; break; }
        }
        if (pngOk && ihdr) {
          const validDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8],
            4: [8, 16], 6: [8, 16] };
          const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
          pngOk = ihdr.width > 0 && ihdr.height > 0
            && (validDepths[ihdr.colorType] ?? []).includes(ihdr.bitDepth)
            && ihdr.compression === 0 && ihdr.filter === 0
            && (ihdr.interlace === 0 || ihdr.interlace === 1)
            && (ihdr.colorType !== 3
              || (plteCount === 1 && plteLen / 3 <= 2 ** ihdr.bitDepth))
            && !((ihdr.colorType === 0 || ihdr.colorType === 4) && plteCount > 0);
          if (pngOk && seenIdat) {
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
              pngOk = raw.length === expected
                && rowStarts.every((pos) => raw[pos] <= 4);
            } catch { pngOk = false; }
          }
        } else pngOk = false;
        pngOk = pngOk && seenIdat && seenIend;
      }
    }
    check(dims === "512x512",
      `icon.png の実寸が server.json icons.sizes（512x512）と一致しません（現在: ${dims ?? "PNGとして読めません"}）`);
    check(pngOk, "icon.png がPNGとして壊れています（チャンク境界・CRC・IHDR重複・未知必須チャンク・IDAT連続性・bit depth/color type・PLTE・IDAT展開と走査線長・IEND終端を確認してください。判定77 #1638／判定78）");
  }
}


// 判定64 #1088/#1089/#1090/#1103: 必須条件の矛盾解消・日英併記・.mcpb分離・手動更新
{
  const hasJa = (t) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(t ?? "");
  const hasEn = (t) => /[A-Za-z]{4,}/.test(t ?? "");
  const token = envs.find((e) => e.name === "BASE_ACCESS_TOKEN") ?? {};
  // isRequired:true と「必須でない」例外の矛盾を、手動設定例外への限定で解消する
  check(token.isRequired === true && token.isSecret === true,
    "BASE_ACCESS_TOKEN は isRequired/isSecret ともに true にしてください（#1088）");
  for (const needle of ["レジストリ経由の導入では必須", "未設定では起動しません",
      "例外は手動設定の場合のみ", "Required (secret) for registry installs",
      "Exceptions apply to manual config only"])
    check(asText(token.description).includes(needle),
      `BASE_ACCESS_TOKEN 説明に必須条件の限定（${needle}）がありません（#1088）`);
  check(!/required to start unless/.test(asText(token.description)),
    "BASE_ACCESS_TOKEN 説明に isRequired と矛盾する無限定の例外表現が残っています（#1088）");
  // 必須・秘密・手動追加条件は日英併記（#1090）
  for (const e of envs)
    check(hasJa(e.description) && hasEn(e.description),
      `server.json ${e.name} の説明が日英併記になっていません（#1090）`);
  for (const a of args)
    check(hasJa(a.description) && hasEn(a.description),
      "server.json packageArguments の説明が日英併記になっていません（#1090）");
  const manifest = asObject(readJson("manifest.json"));
  check(hasJa(manifest.description) && hasEn(manifest.description)
    && hasJa(manifest.user_config?.base_access_token?.description)
    && hasEn(manifest.user_config?.base_access_token?.description),
    "manifest.json description／user_config説明が日英併記になっていません（#1090）");
  check(asText(asObject(asObject(manifest.user_config).base_access_token).description).includes("必須・秘密情報"),
    "manifest.json user_config説明に必須・秘密の明記がありません（#1090）");
  // .mcpbは対応ホスト用、汎用はnpm版と分離（#1089）
  check(asText(manifest.description).startsWith(".mcpb対応ホスト用パッケージです")
    && asText(manifest.description).includes("汎用導入はnpm版")
    && asText(manifest.description).includes(".mcpb-capable hosts only"),
    "manifest.json description が .mcpb対応ホスト用／汎用npm版の分離になっていません（#1089）");
  // 判定72: BASE_MCP_READONLY=0/false でも既定引数 --readonly が残るため
  // 読み取り専用は解除されない旨を日英で明記する（解除方法の誤認防止）
  {
    const readonlyEnv = envs.find((e) => e.name === "BASE_MCP_READONLY") ?? {};
    for (const needle of ["既定引数に --readonly が含まれるため、この変数を0/falseにしても読み取り専用は解除されません",
        "--readonly 引数自体を外してください",
        "setting this variable to 0/false does not disable read-only mode",
        "remove the --readonly argument itself"])
      check(asText(readonlyEnv.description).includes(needle),
        `server.json BASE_MCP_READONLY 説明に既定引数による解除不可の明記（${needle}）がありません（判定72）`);
  }
  // 版固定配布と最新版のみサポートの衝突解消（#1103）
  check(args.some((a) => asText(a.description).includes("更新は手動で版数を上げてください")
      && asText(a.description).includes("修正は最新版にのみ行います")
      && asText(a.description).includes("fixes are made only in the latest release")),
    "server.json 説明に手動更新・修正は最新版のみの明記がありません（#1103）");
  check(asText(manifest.description).includes("更新は新しい.mcpbへの手動差し替えが必要です")
    && asText(manifest.description).includes("修正は最新版にのみ行います"),
    "manifest.json description に手動更新・修正は最新版のみの明記がありません（#1103）");
}

if (errors.length > 0) {
  console.error(`server.json検証失敗（${errors.length}件）:`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`server.json検証合格: ${sj.name} v${sj.version} / 環境変数${envs.length}件`);
