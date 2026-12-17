/** 判定150 文書ゲート回帰テスト（候補1859）。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("判定150 check-docs versionFiles 重複", () => {
  it("1859 versionFiles の明示パスに重複が無く、重複検出ゲートがある", () => {
    const checkDocs = read("scripts/check-docs.mjs");
    const decl = checkDocs.match(/const versionFiles = \[([\s\S]*?)\.\.\.readdirSync/)?.[1] ?? "";
    const paths = [...decl.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.filter((p) => p === ".github/ISSUE_TEMPLATE/question.yml")).toHaveLength(1);
    // ゲート自体が重複を不合格にすること（重複除去のみへの退行防止）
    expect(checkDocs).toContain("versionFiles重複検査");
  });
});
