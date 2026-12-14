import { describe, it, expect } from "vitest";
import { operationsCalendarPlan, bundleCandidatePlan, repeatIntervalPlan, markdownClearancePlan, launchReadinessChecklist, shippingCapacityPlan } from "../src/practical6.js";
const orders=[
 {unique_key:"a",ordered_at:"2026-12-07T10:00:00Z",total:3000,customer_id_hash:"h1",items:[{item_id:1,quantity:1},{item_id:2,quantity:1}]},
 {unique_key:"b",ordered_at:"2026-12-14T10:00:00Z",total:3000,customer_id_hash:"h1",items:[{item_id:1,quantity:1},{item_id:2,quantity:2}]},
 {unique_key:"c",ordered_at:"2026-12-14T11:00:00Z",total:1000,cancelled:true,items:[{item_id:1,quantity:1}]}];
describe("v0.0.23 候補205〜210",()=>{
 it("205 運営カレンダー7日",()=>{const r=operationsCalendarPlan(orders,"2026-12-14");expect(r.days).toHaveLength(7);});
 it("206 共起ペア",()=>{const r=bundleCandidatePlan(orders,2);expect(r.count).toBe(1);expect(r.pairs[0].co_orders).toBe(2);});
 it("207 リピート間隔7日",()=>{const r=repeatIntervalPlan(orders);expect(r.repeat_customers).toBe(1);expect(r.median_interval_days).toBe(7);});
 it("208 滞留値下げ案",()=>{const r=markdownClearancePlan([{id:9,name:"滞留",price:1000,stock:10,visible:true}],orders,90);expect(r.count).toBe(1);expect(r.items[0].schedule).toHaveLength(3);});
 it("209 発売準備",()=>{const r=launchReadinessChecklist([{id:1,name:"新商品テスト",price:500,stock:3,visible:false,detail:"あ".repeat(60),identifier:"X1",image_url:"u"}]);expect(r.items[0].readiness_percent).toBe(100);});
 it("210 発送能力予測",()=>{const r=shippingCapacityPlan([{unique_key:"x",status:"ordered",dispatched:false,items:[{quantity:2}]},{unique_key:"y",status:"ordered",dispatched:false,items:[]}],1,"2026-12-14");expect(r.pending_orders).toBe(2);expect(r.days_needed).toBe(2);expect(r.finish_date).toBe("2026-12-15");});
});
