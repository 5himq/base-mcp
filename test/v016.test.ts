import {describe,it,expect} from "vitest";
import {stockLevelDistribution,priceEndingAnalysis,shippingBySubtotalBand,inventoryByVisibility,variationStockDistribution,titleKeywordFrequency} from "../src/insights5.js";
const items=[{id:1,name:"赤い くつ",price:1999,visible:true,stock:0,variations:[{stock:0},{stock:5}]},{id:2,name:"青い くつ",price:2000,visible:false,stock:60}];
const orders=[{status:"ordered",amounts:{subtotal:500,shipping_fee:500}},{status:"dispatched",amounts:{subtotal:6000,shipping_fee:0}},{status:"cancelled",amounts:{subtotal:6000,shipping_fee:0}}];
describe("v0.16 insights",()=>{
 it("stock levels",()=>{const r=stockLevelDistribution(items);expect(r.by_stock_level["3-9"]).toBe(1);expect(r.by_stock_level["50+"]).toBe(1);});
 it("price endings",()=>{const r=priceEndingAnalysis(items);expect(r.ending_99).toBe(1);expect(r.ending_00).toBe(1);});
 it("shipping bands",()=>{const r=shippingBySubtotalBand(orders);expect(r.orders).toBe(2);expect(r.bands[3].free_shipping_rate).toBe(1);});
 it("inventory visibility",()=>{const r=inventoryByVisibility(items);expect(r.hidden.value_yen).toBe(120000);expect(r.hidden_value_share).toBeGreaterThan(0.9);});
 it("variation stock",()=>{const r=variationStockDistribution(items);expect(r.variations).toBe(2);expect(r.sold_out_rate).toBe(0.5);});
 it("title keywords",()=>{const r=titleKeywordFrequency(items);expect(r.top_keywords[0]).toMatchObject({keyword:"くつ",items_with_keyword:2});});
});
