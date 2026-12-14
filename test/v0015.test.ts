import {describe,it,expect} from "vitest";
import {orderStatusBreakdown,cancellationAnalysis,itemVisibilitySummary,imageCoverage,titleLengthDistribution,variationCoverage} from "../src/insights4.js";
const orders=[{status:"ordered",amounts:{total:1000}},{status:"dispatched",amounts:{total:2000}},{status:"cancelled",amounts:{total:500}}];
const items=[{id:1,name:"短い",visible:true,stock:0,images:[{id:1},{id:2}],variations:[{stock:0},{stock:0}]},{id:2,name:"a".repeat(35),visible:false,stock:3}];
describe("v0.15 insights",()=>{
 it("status",()=>{expect(orderStatusBreakdown(orders).by_status[0].share).toBe(0.3333);});
 it("cancellation",()=>{const r=cancellationAnalysis(orders);expect(r.cancellation_rate).toBe(0.3333);expect(r.cancelled_amount_yen).toBe(500);});
 it("visibility",()=>{const r=itemVisibilitySummary(items);expect(r.visible_out_of_stock).toBe(1);expect(r.hidden_with_stock).toBe(1);});
 it("images",()=>{expect(imageCoverage(items).without_image).toBe(1);});
 it("title",()=>{expect(titleLengthDistribution(items).by_length["30-59"]).toBe(1);});
 it("variations",()=>{expect(variationCoverage(items).total_variations).toBe(2);});
});
