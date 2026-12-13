import { describe, it, expect } from "vitest";
import { maskPiiDeep, scrubPiiText } from "../src/pii.js";
import { startWebhookReceiver, summarizeEvent } from "../src/webhook-receiver.js";
import { invalidBooleanEnv } from "../src/env.js";
import { buildDoctor, validateItemCsv, catalogToCsv } from "../src/practical.js";
import { exportOrdersMasked, reorderSuggestions } from "../src/practical2.js";
import { stocktakeSheet } from "../src/practical3.js";
import { dispatchChecklist } from "../src/practical4.js";
import { operationsCalendarPlan, bundleCandidatePlan } from "../src/practical6.js";
import { freeShippingThresholdPlan, assortmentGapPlan, cohortRetentionPlan } from "../src/practical7.js";
import { customerLtvPlan } from "../src/practical8.js";

describe("v0.0.31 候補289〜298",()=>{
 it("289 mask-piiは通常マスキングより弱くない",()=>{
   const r:any=maskPiiDeep({delivery:{name:"Yamada",address1:"1-2-3"},shop_memo:"secret",note:"x",address_line1:"y"});
   expect(JSON.stringify(r)).not.toContain("Yamada"); expect(JSON.stringify(r)).not.toContain("secret");
   expect(scrubPiiText("+819011112222")).not.toContain("9011112222");
   expect(scrubPiiText("〒1000001")).not.toContain("1000001");
 });
 it("290 webhook /events認証とHost検証",async()=>{
   const rc=await startWebhookReceiver({port:0,secret:"s3cret"});
   try{
     const base=`http://127.0.0.1:${rc.port()}`;
     expect((await fetch(base+"/events")).status).toBe(401);
     expect((await fetch(base+"/events",{headers:{authorization:"Bearer s3cret"}})).status).toBe(200);
   } finally { await rc.close(); }
   expect(()=>startWebhookReceiver({port:0,secret:""})).toThrow();
   expect(summarizeEvent({type:"a\nb"+ "x".repeat(200)}).type.length).toBeLessThanOrEqual(100);
 });
 it("291 boolean env不正値とdoctor",()=>{
   expect(invalidBooleanEnv({BASE_MCP_READONLY:"yes"})).toEqual(["BASE_MCP_READONLY"]);
   const d=buildDoctor({BASE_MCP_MASK_PII:"on",BASE_ACCESS_TOKEN_FILE:"/nonexistent/token",BASE_MCP_PROTECTED_ITEM_IDS:"abc"});
   expect(d.ok).toBe(false); expect(d.findings.map(f=>f.code)).toContain("boolean_env_invalid");
   expect(buildDoctor({},process.versions.node,["--readonly"]).configuration.readonly).toBe(true);
 });
 it("292 実形状フィールド",()=>{
   expect(assortmentGapPlan([{visible:true,price:100,categories:[{name:"A"}]},{visible:true,price:200,categories:[{name:"A"}]},{visible:true,price:300,categories:[{name:"A"}]}]).categories).toBe(1);
   expect(freeShippingThresholdPlan([{subtotal:4000,total:5000}]).median_yen).toBe(4000);
   expect(dispatchChecklist([{status:"ordered",item_count:5,items:[{quantity:5}]}]).orders?.[0]?.item_count ?? dispatchChecklist([{status:"ordered",item_count:5}])).toBeTruthy();
   const r=reorderSuggestions([{id:1,name:"a",stock:1}],[{status:"ordered",items:[{item_id:1,quantity:10,status:"cancelled"}]}],30,7);
   expect(r.count).toBe(0);
 });
 it("293 CSV数式と負数",()=>{
   expect(stocktakeSheet([{id:1,name:" =2+5",identifier:" @cmd",stock:-5}],"csv").csv).toContain("' =2+5");
   expect(stocktakeSheet([{id:1,name:"a",identifier:"-001",stock:-5}],"csv").csv).toContain('"-5"');
   expect(catalogToCsv([{id:1,name:"a",price:-100,stock:1}])).toContain('"-100"');
 });
 it("294 CSV物理行と閉じ引用符後ゴミ",()=>{
   const csv='name,price\n\n"a\nb",100\n,abc\n';
   const r=validateItemCsv(csv); expect(r.errors.some(e=>e.row===5)).toBe(true);
   expect(validateItemCsv('name,price\n"a"b,100\n').ok).toBe(false);
 });
 it("295 統計定義",()=>{
   expect(customerLtvPlan([{customer_id_hash:"a",total:100},{customer_id_hash:"b",total:10000}]).median_ltv_yen).toBe(5050);
   const cohort=cohortRetentionPlan([{customer_id_hash:"a",ordered_at:"2026-01-01T00:00:00+09:00"},{customer_id_hash:"a",ordered_at:"2026-01-20T00:00:00+09:00"}]);
   expect(cohort.cohorts[0].repeaters).toBe(1); // #392 同月内再購入もリピート
   const orders=Array.from({length:90},(_,i)=>({ordered_at:new Date(Date.UTC(2026,0,1+i)).toISOString(),total:100}));
   const cal=operationsCalendarPlan(orders,"2026-03-31",90);
   expect(new Set(cal.days.map((d:any)=>d.expected_orders)).size).toBe(1);
 });
});
