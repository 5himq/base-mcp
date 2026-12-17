/** 判定114（候補1818）の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

describe("判定114", () => {
  it("1818 server.json packageArguments説明の日本語readonly件数を実数と照合する検査がある", () => {
    const src = readFileSync(join(root, "scripts/check-docs.mjs"), "utf8");
    expect(src).toContain("${toolCount}件中${readonlyCount}件");
    const serverJson = JSON.parse(readFileSync(join(root, "server.json"), "utf8"));
    const desc: string = serverJson.packages[0].packageArguments[0].description;
    const ja = desc.match(/(\d+)件中(\d+)件/);
    const en = desc.match(/(\d+) of (\d+) tools/);
    expect(ja).not.toBeNull();
    expect(en).not.toBeNull();
    // 日本語表記（総数中readonly）と英語表記（readonly of 総数）が同じ実数を指す
    expect(Number(ja![1])).toBe(Number(en![2]));
    expect(Number(ja![2])).toBe(Number(en![1]));
  });
});
