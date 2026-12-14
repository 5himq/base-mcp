#!/usr/bin/env node
/**
 * npm の prepack フック（判定73）。
 * `npm pack` では dist を作り直してから詰める。一方 `npm publish` では
 * prepublishOnly が先に build＋テスト＋配布検証まで済ませているため、
 * prepack で再ビルドすると「検証した dist」と「公開する dist」が
 * 別物になる（同じ内容でも、検証後に作り直した成果物を出す）。
 * publish 時は再ビルドせず、検証済みの dist をそのまま公開する。
 * 使い方: npm の prepack から自動実行（引数はありません）
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv.length > 2) {
  console.error("使い方: node scripts/prepack.mjs（引数はありません。npm の prepack から自動実行されます）");
  process.exit(1);
}

if (process.env.npm_command === "publish") {
  console.log("prepack: npm publish のため再ビルドしません（prepublishOnly で検証済みの dist を公開します）。");
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Windowsでは npm は .cmd のため execFileSync が直接起動できない。
// check-pack と同じく npm-cli.js を node で直接起動する。
const npmCli = process.platform === "win32"
  ? [process.env.npm_execpath,
      join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
      join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")]
      .find((p) => p && basename(p) === "npm-cli.js" && existsSync(p))
  : undefined;
try {
  execFileSync(npmCli ? process.execPath : "npm",
    [...(npmCli ? [npmCli] : []), "run", "build"],
    { cwd: root, stdio: "inherit" });
} catch {
  console.error("エラー: prepack の build が失敗しました（上の出力を確認してください）。");
  process.exit(1);
}
