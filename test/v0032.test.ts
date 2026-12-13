import { describe, it, expect } from "vitest";
import { bundleCandidatePlan } from "../src/practical6.js";
import { priceDistribution, fulfillmentAging } from "../src/insights2.js";
import { orderValueDistribution } from "../src/insights3.js";
import { pickingList } from "../src/practical.js";
import { inventoryTurnoverPlan } from "../src/practical7.js";
import { maskPersonalInfo } from "../src/masking.js";
import { maskPiiDeep } from "../src/pii.js";

describe("v0.0.33 候補299〜304",()=>{
 it("299 bundle lift母集団統一",()=>{
   const orders=[{status:"ordered",items:[{item_id:1,quantity:1},{item_id:2,quantity:1}]},{status:"ordered",items:[{item_id:1,quantity:1},{item_id:2,quantity:1}]},...Array.from({length:98},()=>({status:"ordered",items:[]}))];
   expect(bundleCandidatePlan(orders as any).pairs[0].lift).toBe(1);
 });
 it("300 fulfillment_aging発送済み除外",()=>{
   const r=fulfillmentAging([{unique_key:"a",status:"dispatched",ordered_at:new Date(Date.now()-10*86400000).toISOString(),delivery:{dispatched_at:null}}] as any);
   expect(r.undispatched).toBe(0);
 });
 it("301 pickingキャンセル・数量0除外",()=>{
   const r=pickingList([{unique_key:"a",status:"ordered",ordered_at:"2026-01-01"}],{a:{items:[{name:"A",quantity:3,status:"cancelled"},{name:"B",quantity:0}]}});
   expect(r.item_totals).toEqual([]); expect(r.orders[0].item_count).toBe(0);
 });
 it("302 turnover合計は全件",()=>{
   const items=Array.from({length:31},(_,i)=>({id:i+1,name:"x"+i,stock:1,price:1000}));
   const r=inventoryTurnoverPlan(items,[],90,60);
   expect(r.count).toBe(31); expect(r.total_excess_value_yen).toBe(31000); expect(r.shown).toBe(30);
 });
 it("303 中央値統一",()=>{
   expect(priceDistribution([100,200,300,400].map((p,i)=>({id:i,price:p})) as any).median).toBe(250);
   expect(orderValueDistribution([100,200,300,400].map(t=>({status:"ordered",amounts:{total:t}}))).median).toBe(250);
 });
 it("304 深いネストで落ちない",()=>{
   let v:any={name:"x"}; for(let i=0;i<200;i++) v={a:v};
   expect(()=>maskPersonalInfo(v)).not.toThrow();
   expect(()=>maskPiiDeep(v)).not.toThrow();
 });
});
