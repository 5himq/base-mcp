#!/usr/bin/env node
/** #556 build前にdistを掃除し、削除済みモジュールの残骸を配布物へ混ぜない。
 * 引数は取らない。--help等の未知引数で削除へ進まない（判定63）。 */
if (process.argv.length > 2) {
  console.error("使い方: node scripts/clean-dist.mjs（引数はありません）");
  process.exit(1);
}
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
rmSync(join(dirname(fileURLToPath(import.meta.url)), "..", "dist"), { recursive: true, force: true });
