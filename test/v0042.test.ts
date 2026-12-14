import {describe,it,expect} from "vitest";
import {readFileSync,writeFileSync,mkdtempSync,existsSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {effectiveStock} from "../src/stock.js";
import {fetchItemsWith,fetchOrdersWith} from "../src/fetchers.js";
import {analyzeCustomers,analyzeSeasonality,findLowStock} from "../src/analysis.js";
import {inventoryValuation} from "../src/insights2.js";
import {stockLevelDistribution,variationStockDistribution} from "../src/insights5.js";
import {soldOutVisibleItems} from "../src/practical4.js";
import {markdownClearancePlan,repeatIntervalPlan} from "../src/practical6.js";
import {inventoryTurnoverPlan,cohortRetentionPlan} from "../src/practical7.js";
import {demandForecastPlan,customerLtvPlan} from "../src/practical8.js";
import {stockAllocationPlan} from "../src/practical5.js";
import {maskPersonalInfo} from "../src/masking.js";
import {maskPiiDeep} from "../src/pii.js";
import {writeBudgetRefund} from "../src/budget.js";
import {orderStateKey} from "../src/order-state.js";
import {acquireAuditLock,defaultAuditLog,verifyAuditChain} from "../src/dangerous.js";
import {summarizeEvent} from "../src/webhook-receiver.js";
import {buildDoctor,buildClientConfig} from "../src/practical.js";

describe("v0.0.42 候補415-429",()=>{
 it("415 明細標本開示がサーバー実装にある",()=>{
  const s=readFileSync("src/server.ts","utf8");
  expect(s).toContain("details_sampled"); expect(s).toContain("estimate_scale");
  expect(s).toContain("estimate_note");
 });
 it("416 在庫形状統一: 種類在庫なしは親、親0種類正は種類合計",()=>{
  expect(effectiveStock({stock:7,variations:[{name:"赤"}]})).toBe(7);
  expect(effectiveStock({stock:0,variations:[{stock:3},{stock:4}]})).toBe(7);
  expect(effectiveStock({stock:5,variations:[]})).toBe(5);
  const noVarStock={id:1,name:"A",price:100,stock:7,visible:true,variations:[{name:"赤"}]};
  expect(inventoryValuation([noVarStock as any]).total_units).toBe(7);
  expect(stockLevelDistribution([noVarStock as any]).total_units).toBe(7);
  expect(variationStockDistribution([noVarStock as any]).variations).toBe(0);
  expect(soldOutVisibleItems([noVarStock]).count).toBe(0);
  expect(findLowStock([{id:1,name:"A",stock:0,variations:[{id:1,name:"赤"}] as any}],5)[0].variation_name).toBeNull();
  const parent0={id:1,name:"A",price:100,stock:0,visible:true,variations:[{name:"赤",stock:10}]};
  expect(soldOutVisibleItems([parent0]).count).toBe(0);
  expect(markdownClearancePlan([parent0],[],90).count).toBe(1);
  expect(inventoryTurnoverPlan([parent0],[],90,60).items[0].stock).toBe(10);
  const alloc=stockAllocationPlan([parent0],[{unique_key:"K",status:"ordered",ordered_at:"2026-12-01"}],
    {K:{items:[{item_id:1,quantity:5,variation_name:"赤"}]}});
  expect(alloc.allocations[0].allocated).toBe(5);
  const dem=demandForecastPlan([parent0],[{status:"ordered",ordered_at:new Date().toISOString(),items:[{item_id:1,quantity:10}]}],90,30);
  expect(dem.items[0].stock).toBe(10);
 });
 it("417 fetchItems同一バッチ重複排除・fetchOrders paginationなし続き取得",async()=>{
  const pages=[Array.from({length:100},(_,i)=>({id:i%50,name:"x",stock:1})),
               Array.from({length:60},(_,i)=>({id:50+i,name:"x",stock:1}))];
  let call=0;
  const fakeItems:any={get:async()=>pages[call++]??[]};
  const items=await fetchItemsWith(fakeItems,500);
  expect(items.length).toBe(110); expect(new Set(items.map(i=>i.id)).size).toBe(110);
  const orderPages=[Array.from({length:200},(_,i)=>({unique_key:`k${i}`,status:"ordered",ordered_at:"2026-12-01"})),
                    Array.from({length:3},(_,i)=>({unique_key:`k${200+i}`,status:"ordered",ordered_at:"2026-12-01"}))];
  let oc=0; const fakeOrders:any={post:async()=>({orders:orderPages[oc++]??[]})}; // paginationなし
  const r=await fetchOrdersWith(fakeOrders,"2026-12-01","2026-12-13",5);
  expect(r.orders.length).toBe(203); expect(r.truncated).toBe(false);
  let oc2=0; const fakeFull:any={post:async()=>({orders:Array.from({length:200},(_,i)=>({unique_key:`p${oc2}-${i}`,status:"ordered",ordered_at:"2026-12-01"}))})};
  const r2=await fetchOrdersWith(fakeFull,"2026-12-01","2026-12-13",2);
  expect(r2.truncated).toBe(true);
 });
 it("418 リピート率分母は識別可能のみと明示",()=>{
  const orders:any[]=[
   {status:"ordered",ordered_at:"2026-12-01",customer:{mail_address:"a@example.com"},amounts:{total:100}},
   {status:"ordered",ordered_at:"2026-12-02",customer:{mail_address:"a@example.com"},amounts:{total:100}},
   {status:"ordered",ordered_at:"2026-12-03",customer:{},amounts:{total:100}}];
  const r=analyzeCustomers(orders,(m)=>m);
  expect(r.repeat_rate_denominator_customers).toBe(1); expect(r.unidentified_orders).toBe(1);
  expect(r.note).toContain("分母");
  expect(repeatIntervalPlan([{customer_id_hash:"a",ordered_at:"2026-12-01"},{ordered_at:"2026-12-02"}]).unidentified_orders).toBe(1);
  expect(cohortRetentionPlan([{customer_id_hash:"a",ordered_at:"2026-12-01T00:00:00+09:00"},{ordered_at:"2026-12-02"}]).repeat_rate_denominator_customers).toBe(1);
  expect(customerLtvPlan([{customer_id_hash:"a",total:100},{total:100}]).unidentified_orders).toBe(1);
 });
 it("419 曜日別は出現回数で割る平均併記",()=>{
  // 2026-12-07(月)〜2026-12-20(日): 月曜2回・他各2回。月曜だけ売上
  const orders:any[]=[
   {status:"ordered",ordered_at:"2026-12-07T03:00:00Z",amounts:{total:1000}},
   {status:"ordered",ordered_at:"2026-12-14T03:00:00Z",amounts:{total:3000}},
   {status:"ordered",ordered_at:"2026-12-20T03:00:00Z",amounts:{total:500}}];
  const r:any=analyzeSeasonality(orders,{from:"2026-12-07",to:"2026-12-20"}); // #479 対象期間明示
  expect(r.by_weekday["月"].occurrences).toBe(2);
  expect(r.by_weekday["月"].avg_sales_per_occurrence).toBe(2000);
  expect(r.by_weekday["月"].avg_orders_per_occurrence).toBe(1);
  expect(r.by_weekday["火"].occurrences).toBe(2);
  expect(r.by_weekday["火"].avg_sales_per_occurrence).toBe(0);
 });
 it("420 氏名系キー表記揺れを通常+PII両方マスク",()=>{
  const input={familyName:"Yamada",givenName:"Taro",surname:"Sato",FIRSTNAME:"Hanako",
    payer_name:"PayerX",user_name:"UserX",member_name:"MemberX",furigana:"ヤマダ",
    "氏名":"山田太郎","住所":"東京都千代田区1-1",EMAILADDRESS:"taro@example.com",name:"商品名"};
  for(const fn of [maskPersonalInfo,maskPiiDeep]){
    const m:any=fn(structuredClone(input));
    const s=JSON.stringify(m);
    for(const secret of ["Yamada","Taro","Sato","Hanako","PayerX","UserX","MemberX","ヤマダ","山田太郎","千代田区","taro@example.com"])
      expect(s).not.toContain(secret);
    expect(m.name).toBe("商品名");
  }
 });
 it("421 bulk全件結果不明失敗で予算返却しない",()=>{
  const unknown=JSON.stringify({succeeded:0,failed:2,results:[{ok:false,error:"書き込みが実行されたかどうかは不明です（結果不明）"},{ok:false,error:"HTTP 400"}]});
  expect(writeBudgetRefund(unknown,false)).toBe(false);
  const known=JSON.stringify({succeeded:0,failed:2,results:[{ok:false,error:"HTTP 400"},{ok:false,error:"HTTP 403"}]});
  expect(writeBudgetRefund(known,false)).toBe(true);
  expect(writeBudgetRefund(JSON.stringify({succeeded:1,failed:1,results:[{ok:true},{ok:false,error:"x"}]}),false)).toBe(false);
  expect(writeBudgetRefund(JSON.stringify({dry_run:true}),false)).toBe(true);
 });
 it("422 注文再照合キーにcustomer/配送先/日時/amounts/明細price含む",()=>{
  const base:any={unique_key:"K",status:"ordered",ordered_at:"2026-12-01",customer:{mail_address:"a@example.com"},
    delivery:{address:"A",date:"2026-12-10"},amounts:{total:1000},lines:[{id:1,status:"ordered",amount:1,price:1000}]};
  const k=orderStateKey(base);
  expect(orderStateKey({...base,customer:{mail_address:"b@example.com"}})).not.toBe(k);
  expect(orderStateKey({...base,delivery:{address:"B",date:"2026-12-10"}})).not.toBe(k);
  expect(orderStateKey({...base,delivery:{address:"A",date:"2026-12-11"}})).not.toBe(k);
  expect(orderStateKey({...base,amounts:{total:2000}})).not.toBe(k);
  expect(orderStateKey({...base,lines:[{id:1,status:"ordered",amount:1,price:2000}]})).not.toBe(k);
  expect(orderStateKey(structuredClone(base))).toBe(k);
 });
 it("423 監査ロック所有トークン・他人のロック削除禁止・anchor tmp一意化",()=>{
  const dir=mkdtempSync(join(tmpdir(),"base-mcp-")); const lock=join(dir,"a.lock");
  writeFileSync(lock,"999999:othertoken");
  expect(()=>acquireAuditLock(lock,100)).toThrow();
  expect(readFileSync(lock,"utf8")).toBe("999999:othertoken"); // 他人のロックを消していない
  const dir2=mkdtempSync(join(tmpdir(),"base-mcp-")); const log=join(dir2,"audit.jsonl");
  process.env.BASE_MCP_AUDIT_LOG=log;
  try{
    defaultAuditLog({ts:new Date().toISOString(),tool:"t",group:"delete",target_id:"1",result:"executed"});
    defaultAuditLog({ts:new Date().toISOString(),tool:"t",group:"delete",target_id:"2",result:"executed"});
  }finally{delete process.env.BASE_MCP_AUDIT_LOG;}
  expect(verifyAuditChain(log).ok).toBe(true);
  expect(readdirSync(dir2).filter(f=>f.includes(".tmp"))).toEqual([]);
  expect(existsSync(`${log}.lock`)).toBe(false);
 });
 it("424 Webhook長いIDはハッシュ化キーで衝突しない",()=>{
  const prefix="x".repeat(250);
  const a=summarizeEvent({id:prefix+"A",type:"order"});
  const b=summarizeEvent({id:prefix+"B",type:"order"});
  expect(a.id).not.toBe(b.id); expect(a.id).toContain("sha256:"); expect(a.id.length).toBeLessThanOrEqual(200);
 });
 it("425 server.json --readonlyはpackageArguments",()=>{
  const sj=JSON.parse(readFileSync("server.json","utf8"));
  expect(sj.packages[0].packageArguments[0].value).toBe("--readonly");
  expect(sj.packages[0].runtimeArguments).toBeUndefined();
 });
 it("426 daily-report --dry-runはトークン有でも実API呼ばず見本",()=>{
  const out=execFileSync("node",["scripts/daily-report.mjs","--dry-run"],
    {encoding:"utf8",env:{...process.env,BASE_ACCESS_TOKEN:"dummy-token-value",BASE_API_BASE_URL:"https://example.invalid"}});
  expect(out).toContain("dry-run見本"); expect(out).toContain("実API");
 });
 it("427 doctorがschedule形式検証",()=>{
  const dir=mkdtempSync(join(tmpdir(),"base-mcp-")); const f=join(dir,"schedule.json");
  writeFileSync(f,JSON.stringify([{name:"x",task:"delete_item",schedule:"daily:09:00"}]));
  const bad=buildDoctor({BASE_MCP_MOCK:"1",BASE_MCP_SCHEDULE_FILE:f});
  expect(bad.ok).toBe(false);
  expect(bad.findings.some((x:any)=>x.code==="schedule_file_invalid")).toBe(true);
  writeFileSync(f,JSON.stringify([{name:"x",task:"low_stock_check",schedule:"daily:09:00"}]));
  expect(buildDoctor({BASE_MCP_MOCK:"1",BASE_MCP_SCHEDULE_FILE:f}).findings.some((x:any)=>x.code==="schedule_file_invalid")).toBe(false);
  writeFileSync(f,JSON.stringify([{name:"x",task:"low_stock_check",schedule:"everyday"}]));
  expect(buildDoctor({BASE_MCP_MOCK:"1",BASE_MCP_SCHEDULE_FILE:f}).ok).toBe(false);
 });
 it("428 print-config _note案内と出力構造一致",()=>{
  const c:any=buildClientConfig("cursor");
  expect(c._note).toContain("_noteを除く"); expect(c._note).toContain("mcpServers.base");
  const v:any=buildClientConfig("vscode");
  expect(v._note).toContain("servers.base"); expect(v.servers.base).toBeTruthy();
  const x:any=buildClientConfig("codex");
  expect(x._note).toContain("config_toml"); expect(x._note).toContain("貼りません");
 });
 it("429 .mcpbignoreに.npmrc/*.jsonl等",()=>{
  const ig=readFileSync(".mcpbignore","utf8").split("\n");
  for(const p of [".npmrc","*.jsonl","*.anchor.tmp*","*.pem","*.key"])expect(ig).toContain(p);
 });
});
