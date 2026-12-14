import {describe,it,expect} from "vitest";
import {itemDataQuality,inventoryValuation,duplicateItems,priceDistribution,fulfillmentAging,searchItemsLocal} from "../src/insights2.js";
const items=[{id:1,name:"赤い 帽子",price:1000,stock:3,visible:true,detail:"説明",images:[{id:1}]},{id:2,name:"赤い帽子",price:2000,stock:0,visible:true},{id:3,name:"靴",price:0,stock:5,visible:false,detail:"",images:[]}];
describe("v0.13 insights",()=>{
 it("quality",()=>{const r=itemDataQuality(items);expect(r.items_with_problems).toBe(2);expect(r.by_problem.image_missing).toBe(2);});
 it("valuation",()=>{expect(inventoryValuation(items).total_value_yen).toBe(3000);});
 it("dup",()=>{expect(duplicateItems(items).duplicate_groups).toBe(1);});
 it("price",()=>{expect(priceDistribution(items).median).toBe(1500);});
 it("aging",()=>{const r=fulfillmentAging([{unique_key:"a",status:"ordered",ordered_at:"2026-12-01T00:00:00Z"}],new Date("2026-12-13T00:00:00Z"));expect(r.buckets["8d+"]).toBe(1);});
 it("search",()=>{expect(searchItemsLocal(items,"帽子").hits).toBe(2);});
});
