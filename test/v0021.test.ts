import {describe,it,expect} from "vitest";
import {soldOutVisibleItems,zeroPriceItems,emptyCategories,variationPriceSpread,hiddenWithStock,dispatchChecklist} from "../src/practical4.js";
const items=[{id:1,name:"A",price:0,stock:0,visible:true,categories:[{id:1}],variations:[{price:100},{price:1000}]},
{id:2,name:"B",price:500,stock:4,visible:false,categories:[]}];
describe("v0.21",()=>{
 it("sold out visible",()=>expect(soldOutVisibleItems(items).count).toBe(1));
 it("zero price",()=>expect(zeroPriceItems(items).visible_count).toBe(1));
 it("empty categories",()=>expect(emptyCategories([{id:1,name:"x"},{id:2,name:"y"}],items).count).toBe(1));
 it("variation spread",()=>expect(variationPriceSpread(items,3).items[0].ratio).toBe(10));
 it("hidden with stock",()=>expect(hiddenWithStock(items).total_stock_value).toBe(2000));
 it("dispatch checklist has no pii",()=>{const r=dispatchChecklist([{unique_key:"K1",status:"ordered",total:100,customer_name:"秘密"}]);
   expect(r.count).toBe(1);expect(JSON.stringify(r)).not.toContain("秘密");});
});
