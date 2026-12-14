import {describe,it,expect} from "vitest";
import {fetchItemsWith} from "../src/fetchers.js";
import {writeBudgetRefund} from "../src/budget.js";
describe("v0.0.44",()=>{
 it("fetchItemsWith stops when offset ignored",async()=>{
  let calls=0; const c={get:async()=>{calls++;return Array.from({length:100},(_,i)=>({id:i}));}} as any;
  const r=await fetchItemsWith(c,500); expect(r.length).toBe(100); expect(calls).toBeLessThan(5);
 });
 it("webhook unknown does not refund budget",()=>{
  expect(writeBudgetRefund("Webhook送信の結果不明（送信済みの可能性があります。再送すると重複します）: timeout",true)).toBe(false);
 });
});
import {diffCatalog} from "../src/practical.js";
import {maskPersonalInfo} from "../src/masking.js";
describe("v0.0.44 extra",()=>{
 it("diffCatalog sees variation stock",()=>{
  const r=diffCatalog([{id:1,stock:0,variations:[{stock:9}]}],[{id:1,stock:0,variations:[{stock:5}]}]);
  expect(r.changed.length).toBe(1);
 });
 it("masking user/customers/kana",()=>{
  const r:any=maskPersonalInfo({user:{name:"山田"},customers:[{name:"佐藤"}],customer_name_kana:"ヤマダ"});
  expect(JSON.stringify(r)).not.toContain("山田"); expect(JSON.stringify(r)).not.toContain("佐藤"); expect(JSON.stringify(r)).not.toContain("ヤマダ");
 });
});
