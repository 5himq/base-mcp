import {describe,it,expect} from "vitest";
import {packingSlipsMasked,salesGoalGap,priceChangeSimulator,stockAllocationPlan,catalogBackupManifest,itemCopyFixPreview} from "../src/practical5.js";
const items=[{id:1,name:"A　日本一",price:1000,stock:2,visible:true,identifier:"a",detail:"説明  文"},
{id:2,name:"B",price:2000,stock:5,visible:true,identifier:"b",detail:"通常"}];
const orders=[{unique_key:"K1",status:"ordered",ordered_at:"2026-12-01",total:3000,items:[{item_id:1,name:"A",quantity:3}]},
{unique_key:"K2",status:"ordered",ordered_at:"2026-12-02",total:2000,items:[{item_id:2,name:"B",quantity:1}],customer_name:"秘密"}];
describe("v0.22",()=>{
 it("packing slips no pii",()=>{const r=packingSlipsMasked(orders);expect(r.count).toBe(2);expect(JSON.stringify(r)).not.toContain("秘密");expect(r.slips[0].text).toContain("x 3");});
 it("sales goal gap",()=>{const r=salesGoalGap(orders,10000,5);expect(r.current_yen).toBe(5000);expect(r.required_per_day_yen).toBe(1000);});
 it("price simulator",()=>{const r=priceChangeSimulator(items,orders,10,-1);expect(r.quantity_factor).toBe(0.9);expect(r.total_before_yen).toBe(5000);});
 it("allocation shortage",()=>{const r=stockAllocationPlan(items,orders);expect(r.shortage_count).toBe(1);expect(r.shortages[0].shortage).toBe(1);});
 it("manifest stable",()=>{expect(catalogBackupManifest(items).root_sha256).toBe(catalogBackupManifest([...items].reverse()).root_sha256);});
 it("copy fix preview",()=>{const r=itemCopyFixPreview(items);expect(r.count).toBe(1);expect(r.items[0].after_name).not.toContain("日本一");});
});
