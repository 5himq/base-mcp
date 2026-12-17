/** 判定85（候補1782〜1784）のうち真採用分の回帰テスト。 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("判定85", () => {
  it("1784 daily-reportのINVISIBLE_REが本体values.tsと同集合", () => {
    const extract = (path: string) => {
      const src = readFileSync(new URL(path, import.meta.url), "utf8");
      const m = src.match(/INVISIBLE_RE\s*=\s*(\/\[[^\]]*\]\/gu)/);
      if (!m) throw new Error(`INVISIBLE_RE not found in ${path}`);
      return m[1];
    };
    expect(extract("../scripts/daily-report.mjs")).toBe(extract("../src/values.ts"));
  });
});
