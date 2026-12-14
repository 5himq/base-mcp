import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { analyzeShop, analyzeCategories, analyzeSeasonality, buildSalesReport } from "../src/analysis.js";
import { inventoryValuation, priceDistribution } from "../src/insights2.js";
import { variationImbalance, stockConcentration, descriptionLengthDistribution } from "../src/insights3.js";
import { itemVisibilitySummary } from "../src/insights4.js";
import { priceEndingAnalysis, inventoryByVisibility, variationStockDistribution } from "../src/insights5.js";
import { parseProtectedItemIds, validateItemCsv } from "../src/practical.js";
import { reorderSuggestions, slowMovingItems } from "../src/practical2.js";
import { variationStockGaps, safeWritePlan } from "../src/practical3.js";
import { priceChangeSimulator, stockAllocationPlan } from "../src/practical5.js";
import { bundleCandidatePlan, markdownClearancePlan } from "../src/practical6.js";
import { assortmentGapPlan, inventoryTurnoverPlan, workQueuePlan } from "../src/practical7.js";
import { demandForecastPlan, seasonalItemPlan, revenueConcentrationPlan } from "../src/practical8.js";
import { draftSnsPost } from "../src/suggest.js";

const unknownItem:any={id:1,name:"不明",price:1000,visible:true,detail:"説明",images:[{id:1}],variations:[{id:11,stock:0},{id:12,stock:""}]};

describe("判定52 集計A",()=>{
 it("1 sales_report注文0件でクラッシュしない",()=>{
  expect(buildSalesReport([])).toContain("売上合計: 0円");
  const r:any=analyzeSeasonality([]); expect(r.next_month_simple_estimate).toBe(0); expect(r.estimate_basis).toBe("データなし");
 });
 it("2 analyzeShop price null/空文字を0円に混ぜない・12 detail空文字はdescriptionへ",()=>{
  const items:any[]=[
   {id:1,name:"a",visible:true,stock:1,price:null,detail:"",description:"説明文",images:[{id:1}]},
   {id:2,name:"b",visible:true,stock:1,price:"",detail:"説明",images:[{id:1}]},
   {id:3,name:"c",visible:true,stock:1,price:"1000",detail:"説明",images:[{id:1}]},
   {id:4,name:"d",visible:true,stock:1,price:3000,detail:"説明",images:[{id:1}]},
  ];
  const r=analyzeShop(items,[]);
  expect(r.price_stats).toEqual({min:1000,max:3000,average:2000});
  expect(r.no_detail_visible_total).toBe(0);
  expect(descriptionLengthDistribution(items as any).by_length["0"]).toBe(0);
 });
 it("3 stockUnknownを売り切れ確定しない（insights4/practical7）",()=>{
  const v=itemVisibilitySummary([unknownItem]);
  expect(v.visible_out_of_stock).toBe(0); expect(v.visible_stock_unknown).toBe(1);
  const q=workQueuePlan([unknownItem],[]);
  expect(q.queue.find((x:any)=>x.priority===3)).toBeUndefined();
  expect(q.queue.find((x:any)=>x.priority===6)?.count).toBe(1);
 });
 it("4 種類stock空文字を0確定しない",()=>{
  const imb=variationImbalance([{id:1,name:"a",variations:[{stock:5},{stock:""}]}] as any);
  expect(imb.items[0].sold_out_variations).toBe(0);
  expect(imb.items[0].unknown_stock_variations).toBe(1);
  const dist=variationStockDistribution([{id:1,variations:[{stock:5},{stock:""}]}] as any);
  expect(dist.variations).toBe(1); expect(dist.unknown_stock_variations).toBe(1); expect(dist.by_stock_level["0"]).toBe(0);
 });
 it("5 在庫評価系は不明を下限として開示する",()=>{
  const val=inventoryValuation([unknownItem]);
  expect(val.stock_unknown_items).toBe(1); expect(val.total_is_lower_bound).toBe(true); expect(val.note).toContain("下限");
  expect(val.top[0].stock_unknown).toBe(true);
  const conc=stockConcentration([unknownItem]);
  expect(conc.stock_unknown_items).toBe(1); expect(conc.total_is_lower_bound).toBe(true);
  const byVis=inventoryByVisibility([unknownItem]);
  expect(byVis.stock_unknown_items).toBe(1); expect(byVis.visible.stock_unknown_items).toBe(1);
  const cat=analyzeCategories([{...unknownItem,categories:[{id:1,name:"分類"}]}] as any);
  expect(cat.categories[0].stock_unknown_count).toBe(1); expect(cat.categories[0].no_detail_count).toBe(0);
 });
 it("6 文字列価格を分布から除外しない",()=>{
  const d=priceDistribution([{id:1,price:"1000"},{id:2,price:3000},{id:3,price:null},{id:4,price:""}] as any);
  expect(d.priced).toBe(2); expect(d.median).toBe(2000);
  const e=priceEndingAnalysis([{id:1,price:"1999"},{id:2,price:""}] as any);
  expect(e.priced).toBe(1); expect(e.ending_99).toBe(1);
 });
 it("7 assortmentは親カテゴリへも集計する",()=>{
  const items=[100,200,300].map((p,i)=>({id:i+1,visible:true,price:p,categories:[{id:2,name:"子",parent:{id:1,name:"親"}}]}));
  const r=assortmentGapPlan(items as any);
  expect(r.categories).toBe(2);
  expect(r.gaps.some(g=>g.category==="親"&&g.category_items===3)).toBe(true);
  const byParentId=[100,200,300].map((p,i)=>({id:i+1,visible:true,price:p,categories:[{id:2,name:"子",parent_id:"01",parent_name:"親"}]}));
  expect(assortmentGapPlan(byParentId as any).categories).toBe(2);
 });
 it("9 SNS割引率1%未満を1%OFFと偽らない",()=>{
  const r=draftSnsPost({name:"商品",announcementType:"sale",originalPrice:10000,salePrice:9960,taxIncluded:true});
  const text=r.body_drafts.map(d=>d.text).join("\n");
  expect(text).toContain("0.4%OFF"); expect(text).not.toContain("（1%OFF");
  expect(r.facts_used.join()).toContain("0.4%OFF");
 });
 it("11 商品ID数値文字列照合の横展開（practical2/5/6/7/8）",()=>{
  const order=(items:any[])=>[{unique_key:"K",status:"ordered",ordered_at:new Date().toISOString(),items}];
  expect(reorderSuggestions([{id:12,name:"a",stock:1}],order([{item_id:"0012",quantity:30}]),30,7).items[0]?.sold_in_period).toBe(30);
  expect(slowMovingItems([{id:12,name:"a",price:100,stock:5}],order([{item_id:"0012",quantity:1}])).count).toBe(0);
  expect(priceChangeSimulator([{id:12,name:"a",price:1000}],order([{item_id:"0012",quantity:2}]),10,-1).total_before_yen).toBe(2000);
  const alloc=stockAllocationPlan([{id:12,name:"a",stock:5}],order([{item_id:"0012",quantity:3}]));
  expect(alloc.allocations[0].allocated).toBe(3); expect(alloc.shortage_count).toBe(0);
  const bundle=bundleCandidatePlan([...order([{item_id:"001",quantity:1},{item_id:2,quantity:1}]),...order([{item_id:1,quantity:1},{item_id:"002",quantity:1}])],2);
  expect(bundle.count).toBe(1); expect(bundle.pairs[0].item_ids).toEqual(["1","2"]);
  expect(markdownClearancePlan([{id:1,name:"a",price:1000,stock:100}],order([{item_id:"001",quantity:1}]),90).items[0].sold_quantity).toBe(1);
  expect(inventoryTurnoverPlan([{id:1,name:"a",price:1000,stock:100}],order([{item_id:"001",quantity:1}]),90,60).items[0].sold_quantity).toBe(1);
  const dem=demandForecastPlan([{id:1,name:"a",price:100,stock:0}],order([{item_id:"001",quantity:10}]),90,30);
  expect(dem.items[0].sold_recent_half+dem.items[0].sold_early_half).toBe(10);
  const sea=seasonalItemPlan([{id:1,name:"A"}],order([{item_id:"001",quantity:3,price:100}]));
  expect(sea.items[0].item_id).toBe(1); // 判定72 数値化 expect(sea.items[0].name).toBe("A");
  const rev=revenueConcentrationPlan([{id:1,name:"A"}],order([{item_id:"001",quantity:3,price:100}]));
  expect(rev.top_items[0].item_id).toBe(1); // 判定72 数値化 expect(rev.top_items[0].name).toBe("A");
 });
 it("13 未来期間の季節見込みを出さない",()=>{
  const r:any=analyzeSeasonality([],{from:"2099-01-01",to:"2099-03-31"});
  expect(r.estimate_period_in_future).toBe(true);
  expect(r.estimate_basis).toContain("未来");
 });
 it("14 variation_stock_gaps親在庫欠落を不一致確定しない",()=>{
  const r=variationStockGaps([{id:1,name:"a",visible:true,variations:[{id:11,stock:3},{id:12,stock:2}]}]);
  expect(r.count).toBe(1);
  expect(r.items[0].parent_stock).toBeNull();
  expect(r.items[0].parent_stock_missing).toBe(true);
  expect(r.items[0].mismatch).toBe(false);
  expect(r.items[0].stock_unknown).toBe(true);
  const empty=variationStockGaps([{id:2,name:"b",visible:true,stock:5,variations:[{id:21,stock:""},{id:22,stock:2}]}]);
  expect(empty.items[0].zero_stock_variations).toEqual([]);
 });
 it("572 CSV余分列・未知ヘッダーはエラー",()=>{
  const unknown=validateItemCsv("name,price,foo\nA,100,x\n");
  expect(unknown.ok).toBe(false);
  expect(unknown.errors.some(e=>e.message.includes("未知のヘッダー"))).toBe(true);
  const extra=validateItemCsv("name,price\nA,100,extra\n");
  expect(extra.ok).toBe(false);
  expect(extra.errors.some(e=>e.message.includes("余分な列"))).toBe(true);
  expect(extra.drafts).toHaveLength(0);
 });
 it("574 parseProtectedItemIdsエラーに不正値を再掲しない",()=>{
  let message="";
  try{ parseProtectedItemIds("1,secret-value"); }catch(e){ message=(e as Error).message; }
  expect(message).toContain("不正");
  expect(message).not.toContain("secret-value");
 });
 it("579 safe_write_plan未知notify分類と危険操作案内",()=>{
  const r=safeWritePlan(["notify_foo","notify_low_stock","delete_item"]);
  expect(r.operations[0].risk).toBe("read_or_unknown");
  expect(r.operations[1].risk).toBe("external_send");
  const danger=r.operations[2];
  expect(danger.required_args.join()).toContain("confirm_profile");
  expect(danger.advice).toContain("confirm_profile");
  expect(danger.advice).toContain("BASE_MCP_PROTECTED_ITEM_IDS");
  expect(danger.advice).toContain("BASE_MCP_MAX_WRITES_PER_SESSION");
 });
 it("8 daily-reportキャンセル判定・在庫判定が本体と一致",async()=>{
  const server=createServer((req,res)=>{
   res.setHeader("content-type","application/json");
   if(req.url?.startsWith("/api/orders/search")){
    res.end(JSON.stringify({orders:[
     {unique_key:"c1",status:"canceled",amounts:{total:9999}},
     {unique_key:"c2",status:"ordered",cancelled:true,amounts:{total:8888}},
     {unique_key:"c3",status:"ordered",detail:{status:"cancelled"},amounts:{total:7777}},
     {unique_key:"ok",status:"ordered",amounts:{total:1000}},
    ],pagination:{has_next:false}}));
   }else if(req.url?.startsWith("/api/items")){
    res.end(JSON.stringify([
     {id:1,name:"親フォールバック",stock:10,variations:[{stock:1},{stock:""}]},
     {id:2,name:"在庫不明",variations:[{stock:0},{stock:""}]},
     {id:3,name:"僅少",stock:2,variations:[]},
    ]));
   }else{ res.statusCode=404; res.end("{}"); }
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
   const port=(server.address() as any).port;
   const {stdout}=await promisify(execFile)("node",["scripts/daily-report.mjs","--days","7"],{
    cwd:new URL("..",import.meta.url).pathname,
    env:{...process.env,BASE_ACCESS_TOKEN:"test-token",BASE_API_BASE_URL:`http://127.0.0.1:${port}`,BASE_MCP_WEBHOOK_URL:""},
   });
   expect(stdout).toContain("1,000円 / 1件");
   expect(stdout).toContain("未発送: 1件");
   expect(stdout).toContain("在庫僅少（先頭100商品）: 1件（在庫不明1件は僅少に数えていません）");
  }finally{ server.close(); }
 });
});
