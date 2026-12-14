import {describe,it,expect} from "vitest";
import {cohortRetentionPlan} from "../src/practical7.js";
import {reorderSuggestions} from "../src/practical2.js";
import {stockAllocationPlan} from "../src/practical5.js";
import {priceDistribution} from "../src/insights2.js";
import {analyzeSeasonality,analyzeShop} from "../src/analysis.js";
import {buildClientConfig} from "../src/practical.js";
import {soldOutVisibleItems} from "../src/practical4.js";
describe("v0.0.40 候補384-401",()=>{
 it("392 同月リピート",()=>{const r:any=cohortRetentionPlan([
  {status:"ordered",ordered_at:"2026-01-01T00:00:00+09:00",customer_id_hash:"a"},
  {status:"ordered",ordered_at:"2026-01-20T00:00:00+09:00",customer_id_hash:"a"}]);
  expect(r.cohorts[0].repeaters).toBe(1);});
 it("393 ID/名前衝突",()=>{const r:any=reorderSuggestions(
  [{id:1,name:"A",stock:0},{id:2,name:"1",stock:0}],
  [{status:"ordered",items:[{item_id:1,quantity:30}]}]);
  expect(r.items.find((x:any)=>x.item_id===2)).toBeUndefined();
  expect(r.items.find((x:any)=>x.item_id===1)?.sold_in_period).toBe(30);});
 it("394 存在しない種類は不足",()=>{const r:any=stockAllocationPlan(
  [{id:1,name:"A",stock:10,variations:[{name:"赤",stock:10}]}],
  [{unique_key:"a",status:"ordered",ordered_at:"2026-01-01",items:[{item_id:1,quantity:5,variation_name:"青"}]}],{});
  expect(r.allocations[0].allocated).toBe(0);expect(r.allocations[0].shortage).toBe(5);});
 it("395 四分位",()=>{const r:any=priceDistribution([100,200,300,400].map((p,i)=>({id:i+1,name:"x",price:p,stock:1,visible:true})) as any);
  expect(r.p25).toBe(100);expect(r.p75).toBe(300);});
 it("396 当月のみ季節見込み",()=>{const now=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
  const r:any=analyzeSeasonality([{status:"ordered",ordered_at:now+"T00:00:00+09:00",amounts:{total:10000}}] as any);
  expect(r.next_month_simple_estimate).toBe(10000);});
 it("397 種類在庫で売り切れ判定",()=>{const item:any={id:1,name:"A",price:100,stock:0,visible:true,detail:"x",images:[{}],variations:[{id:1,name:"赤",stock:5}]};
  expect(analyzeShop([item],[]).sold_out_visible.length).toBe(0);
  expect(soldOutVisibleItems([item]).count).toBe(0);});
 it("399 print-config貼り付け先",()=>{const v:any=buildClientConfig("vscode");expect(v._note).toContain(".vscode/mcp.json");
  const c:any=buildClientConfig("cursor");expect(c._note).toContain(".cursor/mcp.json");});
});
