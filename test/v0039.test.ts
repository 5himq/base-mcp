import {describe,it,expect} from "vitest";
import {maskPiiDeep} from "../src/pii.js";
import {capResultText,buildClientConfig} from "../src/practical.js";
import {stockAllocationPlan} from "../src/practical5.js";
import {findDormantCustomers,analyzeSeasonality} from "../src/analysis.js";
describe("v0.0.39 候補373-383",()=>{
 it("374 pii表記揺れ",()=>{const r:any=maskPiiDeep({Prefecture:"千葉県",CITY:"茂原市","e-mail":"secret@example.com"});expect(r.Prefecture).toBe("***");expect(r.CITY).toBe("***");expect(r["e-mail"]).toBe("***");});
 it("377 cap escape",()=>{expect(capResultText('"'.repeat(5000),1000).length).toBeLessThanOrEqual(1000);});
 it("378 在庫二重割当なし",()=>{const r:any=stockAllocationPlan([{id:1,name:"A",stock:10,variations:[{name:"赤",stock:10}]}],[
  {unique_key:"a",status:"ordered",ordered_at:"2026-01-01",items:[{item_id:1,quantity:10,variation_name:"赤"}]},
  {unique_key:"b",status:"ordered",ordered_at:"2026-01-02",items:[{item_id:1,quantity:10}]}],{});
  expect(r.allocations.reduce((s:any,x:any)=>s+x.allocated,0)).toBe(10);expect(r.shortage_count).toBe(1);});
 it("379 休眠基準日",()=>{const r=findDormantCustomers([{status:"ordered",ordered_at:"2026-01-01T00:00:00+09:00",amounts:{total:100},customer:{mail_address:"a@example.com"}},{status:"ordered",ordered_at:"2026-12-01T00:00:00+09:00",amounts:{total:100},customer:{mail_address:"a@example.com"}}] as any,(m:string)=>m,90,new Date("2026-06-01T00:00:00+09:00"));expect(r.dormant_count).toBe(1);});
 it("380 季節部分月",()=>{const mk=(d:string,t:number)=>({status:"ordered",ordered_at:d,amounts:{total:t}});const r:any=analyzeSeasonality([mk("2026-09-20T00:00:00+09:00",16000),mk("2026-10-10T00:00:00+09:00",31000),mk("2026-11-10T00:00:00+09:00",30000)] as any);expect(r.estimate_first_month_may_be_partial).toBe(true);});
 it("381 windows/codex",()=>{const w:any=buildClientConfig("claude-desktop",true,"win32");expect(w.mcpServers.base.command).toBe("cmd");const c:any=buildClientConfig("codex",true,"linux");expect(c.config_toml).toContain("[mcp_servers.base]");});
});
