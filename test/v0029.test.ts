import { describe,it,expect } from "vitest";
import { normalizeOrder } from "../src/normalize.js";
import { salesGoalGap } from "../src/practical5.js";
import { operationsCalendarPlan } from "../src/practical6.js";
import { validateItemCsv, parseProtectedItemIds } from "../src/practical.js";
import { maskPersonalInfo } from "../src/masking.js";
import { scrubPiiText } from "../src/pii.js";
import { parseShopProfiles } from "../src/profiles.js";
describe("v0.0.29 候補265〜273 実欠陥是正",()=>{
 it("265 実形状注文を正規化し集計が0にならない",()=>{
  const o=normalizeOrder({unique_key:"k",status:"dispatched",ordered_at:"2026-12-01T00:00:00Z",
   amounts:{total:3500},lines:[{item_id:101,title:"A",price:1500,amount:2}],
   delivery:{dispatched_at:"2026-12-02T00:00:00Z"},customer:{mail_address:"a@example.invalid"}});
  expect(o.total).toBe(3500); expect(o.items[0].quantity).toBe(2);
  expect(o.dispatched).toBe(true); expect(o.customer_id_hash).toBeTruthy();
  expect(salesGoalGap([o],10000,10).current_yen).toBe(3500); });
 it("266 運営カレンダーの週数は実期間",()=>{
  const orders=Array.from({length:70},(_,i)=>({ordered_at:"2026-12-07T03:00:00Z",total:100}));
  const r=operationsCalendarPlan(orders,"2026-12-14",70);
  expect(Math.max(...r.days.map((d:any)=>d.expected_orders))).toBe(7); });
 it("268 CSV空価格・16進・未閉じ引用符・重複ヘッダーを弾く",()=>{
  expect(validateItemCsv("name,price,stock\nA,,").ok).toBe(false);
  expect(validateItemCsv("name,price\nA,0x10").ok).toBe(false);
  expect(validateItemCsv('name,price\n"A,100').ok).toBe(false);
  expect(validateItemCsv("name,price,price\nA,100,999").ok).toBe(false); });
 it("270 マスキング表記揺れと電話形式",()=>{
  const m:any=maskPersonalInfo({customer:{name_first:"Taro",mailAddress:"taro@example.com",address:{building:"Sun 101"}}});
  expect(m.customer.name_first).not.toBe("Taro");
  expect(m.customer.mailAddress).not.toContain("taro@");
  expect(m.customer.address.building).toBe("***");
  expect(scrubPiiText("090 1234 5678")).not.toContain("1234");
  expect(scrubPiiText("+81-90-1234-5678")).not.toContain("1234"); });
 it("271 安全設定fail-closedとプロファイル衝突",()=>{
  expect(()=>parseProtectedItemIds("123,abc")).toThrow(/不正/);
  expect(()=>parseShopProfiles({BASE_MCP_SHOPS:"a-b,a_b"})).toThrow(/衝突/);
  expect(()=>parseShopProfiles({BASE_MCP_PROFILES:"x=AWS_SECRET_ACCESS_KEY"})).toThrow(/不正/); });
});
