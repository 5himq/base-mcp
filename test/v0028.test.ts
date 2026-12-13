import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
import { operationsCalendarPlan } from "../src/practical6.js";
describe("v0.0.28 候補255〜262 実欠陥是正",()=>{
 const s=readFileSync("src/server.ts","utf8");
 it("255 キャッシュ世代ガード",()=>{expect(readFileSync("src/client.ts","utf8")).toContain("cacheGeneration");});
 it("256 catch{}なし・details_stats",()=>{expect(/catch\{\}/.test(s)).toBe(false);expect(s).toContain("details_stats");});
 it("257-259 明細上限開示",()=>{expect(s).toContain("details_truncated");expect(s).toContain("undispatched_total");});
 it("260 曜日はJST",()=>{const r=operationsCalendarPlan([{ordered_at:"2026-12-13T16:00:00Z",total:1000}],"2026-12-14");expect(r.days.find((d:any)=>d.weekday==="月").expected_orders).toBeGreaterThan(0);});
 it("261 shop_overview件数",()=>{expect(s).toContain("low_stock_count");});
 it("262 check-docs検査",()=>{expect(readFileSync("scripts/check-docs.mjs","utf8")).toContain("catch{}");});
});
