import {describe,it,expect} from "vitest";
import {orderValueDistribution,shippingFeeAnalysis,orderItemCountDistribution,variationImbalance,stockConcentration,descriptionLengthDistribution} from "../src/insights3.js";
const orders=[{status:"ordered",item_count:1,amounts:{total:1000,shipping_fee:0}},{status:"ordered",item_count:3,amounts:{total:3000,shipping_fee:500}},{status:"cancelled",item_count:9,amounts:{total:99999,shipping_fee:999}}];
const items=[{id:1,name:"a",price:1000,stock:0,detail:"x".repeat(60),variations:[{stock:10},{stock:0}]},{id:2,name:"b",price:500,stock:2,detail:""}];
describe("v0.14 insights",()=>{
 it("order value excludes cancelled",()=>{const r=orderValueDistribution(orders);expect(r.orders).toBe(2);expect(r.median).toBe(3000);});
 it("shipping",()=>{const r=shippingFeeAnalysis(orders);expect(r.free_shipping_rate).toBe(0.5);expect(r.total_shipping_fee_yen).toBe(500);});
 it("item count",()=>{expect(orderItemCountDistribution(orders).multi_item_rate).toBe(0.5);});
 it("variation imbalance",()=>{expect(variationImbalance(items).items_with_sold_out_variation).toBe(1);});
 it("concentration",()=>{expect(stockConcentration(items).top1_share).toBe(0.9091);});
 it("description length",()=>{const r=descriptionLengthDistribution(items);expect(r.by_length["0"]).toBe(1);expect(r.short_items[0].item_id).toBe(2);});
});
