import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
import { recommendTools } from "../src/quality.js";
import { isToolAllowed } from "../src/tool-profiles.js";
describe("v0.0.26 候補235〜240",()=>{
 it("235 全ツールにプロファイル割当",()=>{const s=readFileSync("src/server.ts","utf8");const tools=[...new Set([...s.matchAll(/(?:registerTool|itemTool|orderTool|practicalItemTool)\(\s*"([a-z_]+)"/g)].map(m=>m[1]))];
  for(const t of tools) expect(["catalog","orders","analytics","marketing"].some(p=>isToolAllowed(t,{profile:p as any,readonly:false}))||isToolAllowed(t,{profile:"catalog",readonly:false})).toBe(true);});
 it("236 需要予測ヒント",()=>{expect(recommendTools("需要予測して")).toContain("demand_forecast_plan");expect(recommendTools("発送SLAを見たい")).toContain("fulfillment_sla_plan");});
 it("239 モック注文に集計フィールド",()=>{const m=readFileSync("src/mock.ts","utf8");expect(m).toContain("customer_id_hash");expect(m).toContain("dispatched_at");});
});
