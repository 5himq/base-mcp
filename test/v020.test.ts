import { describe, it, expect } from "vitest";
import { stocktakeSheet, duplicateIdentifiers, uncategorizedItems, priceOutliers, variationStockGaps, safeWritePlan } from "../src/practical3.js";
const items=[
 {id:1,name:"=悪意",identifier:"A-1",price:1000,stock:3,visible:true,categories:[{id:1}],variations:[{id:11,name:"赤",stock:0},{id:12,name:"青",stock:2}]},
 {id:2,name:"B",identifier:"A-1",price:1100,stock:5,visible:true,categories:[]},
 {id:3,name:"C",identifier:null,price:900,stock:1,visible:false,categories:[]},
 {id:4,name:"D",identifier:"D-1",price:100000,stock:1,visible:true,categories:[{id:1}]},
 {id:5,name:"E",identifier:"E-1",price:1050,stock:1,visible:true,categories:[{id:1}]},
];
describe("v0.20",()=>{
 it("stocktake csv is formula-safe",()=>{const r:any=stocktakeSheet(items,"csv");expect(r.csv).toContain("'=悪意");expect(r.count).toBe(5);});
 it("duplicate identifiers",()=>{const r=duplicateIdentifiers(items);expect(r.duplicate_count).toBe(1);expect(r.missing_count).toBe(1);});
 it("uncategorized visible first",()=>{const r=uncategorizedItems(items);expect(r.items[0].item_id).toBe(2);expect(r.visible_count).toBe(1);});
 it("price outliers",()=>{const r=priceOutliers(items,5);expect(r.items.map(x=>x.item_id)).toEqual([4]);});
 it("variation gaps",()=>{const r=variationStockGaps(items);expect(r.count).toBe(1);expect(r.items[0].mismatch).toBe(true);});
 it("safe write plan executes nothing",()=>{const r=safeWritePlan(["delete_item","update_stock","notify_low_stock","list_items"]);
   expect(r.executed).toBe(false);expect(r.operations[0].risk).toBe("danger");
   expect(r.operations[0].required_args.join()).toContain("confirm_target_id");
   expect(r.operations[1].risk).toBe("write");expect(r.operations[2].risk).toBe("external_send");});
});
