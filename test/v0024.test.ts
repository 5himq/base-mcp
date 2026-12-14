import { describe, it, expect } from "vitest";
import { campaignRoiPlan, freeShippingThresholdPlan, assortmentGapPlan, inventoryTurnoverPlan, cohortRetentionPlan, workQueuePlan } from "../src/practical7.js";
const orders=[
 {unique_key:"a",ordered_at:"2026-11-01T10:00:00Z",total:4000,subtotal:4000,customer_id_hash:"h1",dispatched:true,items:[{item_id:1,quantity:2}]},
 {unique_key:"b",status:"ordered",ordered_at:"2026-12-01T10:00:00Z",total:6000,subtotal:6000,customer_id_hash:"h1",dispatched:false,items:[{item_id:1,quantity:1}]},
 {unique_key:"c",ordered_at:"2026-12-02T10:00:00Z",total:2000,subtotal:2000,customer_id_hash:"h2",dispatched:true,items:[]}];
describe("v0.0.24 候補215〜220",()=>{
 it("215 損益分岐",()=>{const r=campaignRoiPlan(orders,1200,30);expect(r.average_order_yen).toBe(4000);expect(r.break_even_additional_orders).toBe(1);});
 it("216 送料無料ライン候補",()=>{const r=freeShippingThresholdPlan(orders);expect(r.orders).toBe(3);expect(r.candidates.length).toBeGreaterThan(0);});
 it("217 品揃え空白",()=>{const items=[500,1500,2500].map((p,i)=>({id:i+1,name:"x",price:p,stock:1,visible:true,category_name:"A"}));
   const r=assortmentGapPlan(items);expect(r.gaps.map(g=>g.empty_band)).toContain("10000円〜");});
 it("218 回転・余剰",()=>{const r=inventoryTurnoverPlan([{id:1,name:"a",price:1000,stock:100,visible:true}],orders,90,60);
   expect(r.items[0].sold_quantity).toBe(3);expect(r.items[0].excess_units_over_target).toBe(98);});
 it("219 コホート",()=>{const r=cohortRetentionPlan(orders);const nov=r.cohorts.find(c=>c.cohort_month==="2026-11");
   expect(nov?.repeat_rate_percent).toBe(100);});
 it("220 作業キュー優先順位",()=>{const r=workQueuePlan([{id:1,name:"a",price:100,stock:2,visible:true,image_url:"u"}],orders);
   expect(r.queue[0].priority).toBe(1);expect(r.queue.some(q=>q.priority===2)).toBe(true);});
});
