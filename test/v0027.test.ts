import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
describe("v0.0.27 候補245〜253 途中集計の未開示是正",()=>{
 const s=readFileSync("src/server.ts","utf8");
 it("245-247 truncatedを捨てるfetchOrdersがない",()=>{expect(/const \{ orders \} = await fetchOrders/.test(s)).toBe(false);});
 it("248-249 items_truncated_possibleをmetaに含む",()=>{expect(s).toContain("items_truncated_possible:items.length>=max");});
 it("250 picking_list details_failed",()=>{expect(s).toContain("details_failed:detailsFailed");});
 it("251 スケジューラ途中集計",()=>{expect(readFileSync("src/scheduler.ts","utf8")).toContain("取得上限のため途中集計");});
 it("253 check-docs機械検査",()=>{expect(readFileSync("scripts/check-docs.mjs","utf8")).toContain("truncated を捨てる");});
});
