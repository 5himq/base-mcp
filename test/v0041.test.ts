import {describe,it,expect} from "vitest";
import {maskPersonalInfo} from "../src/masking.js";
import {maskPiiDeep,scrubPiiText} from "../src/pii.js";
import {summarizeEvent} from "../src/webhook-receiver.js";
import {buildDoctor,diffCatalog} from "../src/practical.js";
import {reorderSuggestions,slowMovingItems,itemHealthCheck} from "../src/practical2.js";
import {workQueuePlan} from "../src/practical7.js";
import {hiddenWithStock} from "../src/practical4.js";
import {itemDataQuality} from "../src/insights2.js";
import {analyzeBestSellers} from "../src/analysis.js";
import {writeFileSync,mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

describe("v0.0.41 候補402-414",()=>{
 it("402 非定型キー・キー自体・括弧電話・webhook要約",()=>{
  const m:any=maskPersonalInfo({shipping_name:"Yamada Taro",purchaser_name:"Sato Hanako",customer_zip:"100-0001",contact:{name:"Tanaka"},name:"商品名"});
  expect(m.shipping_name).not.toContain("Yamada");expect(m.purchaser_name).not.toContain("Sato");
  expect(m.customer_zip).not.toContain("0001");expect(m.contact.name).not.toContain("Tanaka");expect(m.name).toBe("商品名");
  const k:any=maskPiiDeep({"taro@example.com":{count:1},"090-1234-5678":2});
  expect(Object.keys(k).join()).not.toContain("taro@example.com");expect(Object.keys(k).join()).not.toContain("090-1234");
  expect(scrubPiiText("tel (090)1234-5678")).not.toContain("090");
  const s=summarizeEvent({id:"taro@example.com",type:"090-1234-5678"});
  expect(s.id+s.type).not.toContain("taro@example.com");expect(s.id+s.type).not.toContain("090-1234");
 });
 it("403 diff重複キー明示",()=>{
  const r:any=diffCatalog([{id:1,identifier:"X",name:"A"},{id:2,identifier:"X",name:"B"}],[{id:1,identifier:"X",name:"A"}]);
  expect(r.duplicate_keys.current).toEqual(["code:X"]);
 });
 it("405 種類在庫で判定統一",()=>{
  const item:any={id:1,name:"A",price:100,stock:0,visible:true,detail:"x".repeat(40),identifier:"A1",images:[{id:1}],variations:[{name:"赤",stock:5}]};
  expect(itemHealthCheck([item]).items_needing_attention.length).toBe(0);
  expect(itemDataQuality([item]).by_problem.visible_but_out_of_stock).toBeUndefined();
  expect(workQueuePlan([item],[]).queue.find((q:any)=>q.priority===3)).toBeUndefined();
  expect(hiddenWithStock([{...item,visible:false}]).count).toBe(1);
  expect(analyzeBestSellers([],[item]).dead_stock_candidates.length).toBe(1);
 });
 it("408 doctor実起動整合",()=>{
  expect(buildDoctor({BASE_ACCESS_TOKEN:"1234567890abc",BASE_MCP_TOOL_PROFILE:" orders "},"22.0.0").ok).toBe(true); // 判定72 実起動と同じくtrim+小文字正規化
  expect(buildDoctor({BASE_ACCESS_TOKEN:"1234567890abc"},"22.0.0",["--profile=readonly"]).configuration.readonly).toBe(true);
  const dir=mkdtempSync(join(tmpdir(),"base-mcp-"));const f=join(dir,"token");writeFileSync(f,"1234567890abc\n");
  expect(buildDoctor({BASE_ACCESS_TOKEN:"",BASE_ACCESS_TOKEN_FILE:f},"22.0.0").ok).toBe(true);
 });
 it("413 標本拡大推定と滞留不確実",()=>{
  const r:any=reorderSuggestions([{id:1,name:"A",stock:100}],[{status:"ordered",items:[{item_id:1,quantity:50}]}],30,7,20);
  expect(r.items[0].sold_in_period).toBe(1000);expect(r.sample_scale).toBe(20);
  const s:any=slowMovingItems([{id:1,name:"A",price:100,stock:1,visible:true}],[],1,true);
  expect(s.judgment_uncertain).toBe(true);
 });
});
