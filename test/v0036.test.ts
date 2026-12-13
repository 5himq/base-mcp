import {describe,it,expect} from "vitest";
import {summarizeSales,findUndispatched,analyzeBestSellers} from "../src/analysis.js";
import {stockAllocationPlan} from "../src/practical5.js";
import {seasonalItemPlan,revenueConcentrationPlan} from "../src/practical8.js";
describe("v0.0.36 候補341-350",()=>{
 it("341 発送済みを未発送にしない",()=>{const o:any={unique_key:"K",status:"ordered",ordered_at:"2026-12-01T00:00:00Z",amounts:{total:1000},dispatched:true,dispatched_at:"2026-12-02",delivery:{dispatched_at:null}};expect(summarizeSales([o]).undispatched_count).toBe(0);expect(findUndispatched([o])).toHaveLength(0);});
 it("342 種類別在庫",()=>{const r=stockAllocationPlan([{id:1,name:"A",stock:10,variations:[{name:"赤",stock:0},{name:"青",stock:10}]}], [{unique_key:"K",status:"ordered",ordered_at:"2026-12-01",dispatched:false}],{K:{items:[{item_id:1,quantity:5,variation_name:"赤"}]}});expect(r.allocations[0].shortage).toBe(5);});
 it("343 数量0明細",()=>{const r=analyzeBestSellers([{unique_key:"K",status:"ordered",ordered_at:"2026-12-01",lines:[{item_id:1,title:"A",price:1000,amount:0,total:0,status:"ordered"}]}] as any,[{id:1,name:"A",stock:5,visible:true,price:1000}] as any);expect(r.ranking).toHaveLength(0);expect(r.dead_stock_candidates).toHaveLength(1);});
 it("344 キャンセル明細のみ",()=>{const orders=[{status:"ordered",ordered_at:"2026-01-10",items:[{item_id:1,price:1000,quantity:10,status:"cancelled"}]},{status:"ordered",ordered_at:"2026-02-10",items:[{item_id:1,price:1000,quantity:3,status:"ordered"}]},{status:"ordered",ordered_at:"2026-02-11",items:[{item_id:2,price:500,quantity:2,status:"cancelled"}]}];expect(seasonalItemPlan([],orders).items[0].active_months).toBe(1);expect(revenueConcentrationPlan([],orders).items_with_sales).toBe(1);});
});
