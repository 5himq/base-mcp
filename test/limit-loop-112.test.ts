/** 判定112（候補1816）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

describe("判定112", () => {
  it("1816 固定外部CLIはプレリリース／ビルドメタデータ付き版数も固定として認める", () => {
    const src = readFileSync(join(root, "scripts/check-docs.mjs"), "utf8");
    const line = src.split("\n").find((l) => l.includes(".test(cli)")) ?? "";
    const start = line.indexOf("check(/") + "check(/".length;
    const end = line.indexOf("/.test(cli)");
    expect(start).toBeGreaterThan("check(/".length - 1);
    expect(end).toBeGreaterThan(start);
    const re = new RegExp(line.slice(start, end));
    expect(re.test("@owner/cli@1.0.0")).toBe(true);
    expect(re.test("@owner/cli@1.0.0-beta.1")).toBe(true);
    expect(re.test("@owner/cli@1.0.0-rc.1+build.5")).toBe(true);
    expect(re.test("@owner/cli@latest")).toBe(false);
    expect(re.test("@owner/cli@^1.0.0")).toBe(false);
    expect(re.test("@owner/cli")).toBe(false);
  });
});
