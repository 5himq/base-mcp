import { describe, it, expect } from "vitest";
import { reorderSuggestions, slowMovingItems, exportOrdersMasked, bulkPriceAdjustPreview, itemHealthCheck, duplicateVariationNames } from "../src/practical2.js";
const items=[{id:1,name:"A",price:1000,stock:2,detail:"x".repeat(40),identifier:"a",images:[1],visible:true},
{id:2,name:"B",price:500,stock:10,detail:"",visible:true,variations:[{name:"赤"},{name:"赤"}]}];
const orders=[{status:"ordered",unique_key:"k1",total:1000,order_items:[{item_id:1,amount:30}]}];
describe("v0.19",()=>{
 it("reorder",()=>{const r=reorderSuggestions(items,orders,30,7);expect(r.items[0].item_id).toBe(1);});
 it("slow",()=>{expect(slowMovingItems(items,orders).items[0].item_id).toBe(2);});
 it("export masked",()=>{const r:any=exportOrdersMasked([{...orders[0],customer_name:"秘密"}], "csv");expect(r.csv).not.toContain("秘密");expect(r.personal_info_included).toBe(false);});
 it("price preview caps",()=>{expect(bulkPriceAdjustPreview(items,10).items[0].after).toBe(1100);expect(()=>bulkPriceAdjustPreview(items,60)).toThrow();});
 it("health",()=>{expect(itemHealthCheck(items).items_needing_attention[0].item_id).toBe(2);});
 it("dup variations",()=>{expect(duplicateVariationNames(items).count).toBe(1);});
});
