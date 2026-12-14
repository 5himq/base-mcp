import { describe, it, expect } from "vitest";
import { demandForecastPlan, priceLadderPlan, customerLtvPlan, seasonalItemPlan, revenueConcentrationPlan, fulfillmentSlaPlan } from "../src/practical8.js";
const orders=[
 {unique_key:"a",ordered_at:"2026-10-01T10:00:00Z",dispatched_at:"2026-10-02T10:00:00Z",total:4000,customer_id_hash:"h1",dispatched:true,items:[{item_id:1,price:1000,quantity:2}]},
 {unique_key:"b",ordered_at:"2026-12-01T10:00:00Z",dispatched_at:"2026-12-06T10:00:00Z",total:6000,customer_id_hash:"h1",dispatched:true,items:[{item_id:1,price:1000,quantity:4}]},
 {unique_key:"c",ordered_at:"2026-12-02T10:00:00Z",total:2000,customer_id_hash:"h2",dispatched:false,items:[{item_id:2,price:500,quantity:1}]}];
const items=[{id:1,name:"a",price:1000,stock:1,visible:true},{id:2,name:"b",price:500,stock:10,visible:true},{id:3,name:"c",price:9000,stock:5,visible:true}];
describe("v0.0.25 候補225〜230",()=>{
 it("225 需要予測",()=>{const r=demandForecastPlan(items,orders,90,30);const a=r.items.find(i=>i.item_id===1);
   expect(a?.trend).toBe("増加");expect(a!.shortfall_units).toBeGreaterThan(0);});
 it("226 価格階段",()=>{const r=priceLadderPlan(items);expect(r.visible_items).toBe(3);expect(r.tiers).toHaveLength(3);});
 it("227 LTV",()=>{const r=customerLtvPlan(orders);expect(r.customers).toBe(2);expect(r.average_ltv_yen).toBe(6000);expect(r.repeat_customers).toBe(1);});
 it("228 季節性",()=>{const r=seasonalItemPlan(items,orders);const a=r.items.find(i=>i.item_id===1) /* 判定72 数値化 */;
   expect(a?.peak_month).toBe(12);});
 it("229 売上集中",()=>{const r=revenueConcentrationPlan(items,orders);expect(r.top1_share_percent).toBeGreaterThan(90);});
 it("230 発送SLA",()=>{const r=fulfillmentSlaPlan(orders,3);expect(r.measured_orders).toBe(2);expect(r.over_sla_orders).toBe(1);});
});
