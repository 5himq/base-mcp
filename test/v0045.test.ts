import {describe,it,expect,vi,afterEach} from "vitest";
import {readFileSync} from "node:fs";
import {acquireAuditLock} from "../src/dangerous.js";
import {summarizeEvent,startWebhookReceiver} from "../src/webhook-receiver.js";
import {writeBudgetRefund} from "../src/budget.js";
import {sendWebhook} from "../src/webhook.js";
import {maskPersonalInfo} from "../src/masking.js";
import {maskPiiDeep,scrubPiiText} from "../src/pii.js";
import {BaseClient} from "../src/client.js";
import {analyzeBestSellers,analyzeCategories,analyzeCustomers,analyzeSeasonality,analyzeShop,findLowStock} from "../src/analysis.js";
import {bundleCandidatePlan,markdownClearancePlan} from "../src/practical6.js";
import {inventoryTurnoverPlan} from "../src/practical7.js";
import {demandForecastPlan} from "../src/practical8.js";
import {normalizeOrder} from "../src/normalize.js";
import {variationImbalance} from "../src/insights3.js";
import {variationStockDistribution} from "../src/insights5.js";
import {buildDoctor} from "../src/practical.js";
import {runScheduledJob} from "../src/scheduler.js";
import {createServer} from "../src/server.js";
import {createMockClient} from "../src/mock.js";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {InMemoryTransport} from "@modelcontextprotocol/sdk/inMemory.js";

async function connect(server:any){const c=new Client({name:"t",version:"1"});const [a,b]=InMemoryTransport.createLinkedPair();await Promise.all([server.connect(a),c.connect(b)]);return c;}
const text=(r:any)=>r.content[0].text as string;
afterEach(()=>{vi.unstubAllGlobals();delete process.env.BASE_MCP_WEBHOOK_URL;delete process.env.BASE_MCP_ENABLE_WRITE;delete process.env.BASE_MCP_ENABLE_DELETE;});

describe("v0.0.45 候補463-478",()=>{
 it("463 監査ロックは親ディレクトリ無しでも期限で戻る",()=>{
  const t0=Date.now();expect(()=>acquireAuditLock("/nonexistent-dir-463/audit.log.lock",120)).toThrow(/ロック/);expect(Date.now()-t0).toBeLessThan(3000);
 });
 it("464 深いネストでもsummarizeEvent/受信が落ちない",async()=>{
  let deep:any={type:"order"};let cur=deep;for(let i=0;i<5000;i++){cur.next={};cur=cur.next;}
  expect(()=>summarizeEvent(deep)).not.toThrow();
  const recv=await startWebhookReceiver({port:0,allowUnauthenticated:true,onEvent:()=>{throw new Error("boom");}});
  try{
   const body='{"type":"order","id":"x","a":'+'{"b":'.repeat(2000)+'1'+'}'.repeat(2000)+'}';
   const res=await fetch(`http://127.0.0.1:${recv.port()}/webhook`,{method:"POST",headers:{"content-type":"application/json"},body});
   expect([200,400]).toContain(res.status);
   const health=await fetch(`http://127.0.0.1:${recv.port()}/health`);expect(health.status).toBe(200);
  }finally{await recv.close();}
 });
 it("465 Webhookタイムアウト/500は予算返却しない",async()=>{
  expect(writeBudgetRefund("Webhook送信がタイムアウトしました。通知が届いたかどうか不明です",true)).toBe(false);
  expect(writeBudgetRefund("Webhook送信失敗: HTTP 500",true)).toBe(false);
  process.env.BASE_MCP_WEBHOOK_URL="https://discord.com/api/webhooks/1/x";
  await expect(sendWebhook("hi",async()=>new Response("e",{status:500}))).rejects.toMatchObject({outcomeUnknown:true});
 });
 it("466 マスキング揺れ",()=>{
  const o={address1:"A1",address_1:"A2",shipping_address1:"A3",payer:{name:"Payer"},member:{name:"Member"},gift:{name:"Gift"},addresses:["住所X",{city:"千代田"}],access_token:"t",token:"t2",password:"pw",secret:"s",api_key:"k",authorization:"Bearer x",name:"商品",title:"連絡 090.1234.5678"};
  for(const fn of [maskPersonalInfo,maskPiiDeep]){const s=JSON.stringify(fn(o));for(const v of ["A1","A2","A3","Payer","Member","Gift","住所X","千代田","090.1234"])expect(s).not.toContain(v);expect(s).toContain("商品");}
  expect(scrubPiiText("090.1234.5678")).not.toContain("1234");
 });
 it("468 redirect manual（client/webhook/daily-report）",async()=>{
  let seen:any;const client=new BaseClient({token:"dummy",baseUrl:"http://localhost",minIntervalMs:0,fetchFn:async(_u:any,init:any)=>{seen=init;return new Response("{}",{status:200,headers:{"content-type":"application/json"}});}});
  await client.get("/api/user");expect(seen.redirect).toBe("manual");
  process.env.BASE_MCP_WEBHOOK_URL="https://discord.com/api/webhooks/1/x";let seen2:any;
  await sendWebhook("hi",async(_u:any,init:any)=>{seen2=init;return new Response("{}",{status:200});});expect(seen2.redirect).toBe("manual");
  expect(readFileSync("scripts/daily-report.mjs","utf8").match(/redirect: "manual"/g)?.length).toBe(2);
 });
 it("470 派生指標へ拡大推定・dead_stock不確実",()=>{
  const orders=[{status:"ordered",ordered_at:new Date().toISOString(),items:[{item_id:1,quantity:10},{item_id:2,quantity:1}]}];
  expect(bundleCandidatePlan(orders,5,10).pairs[0].estimated_co_orders).toBe(10);
  const item={id:1,name:"A",price:1000,stock:100,visible:true};
  expect(markdownClearancePlan([item],orders,90,10).items[0]?.sold_quantity ?? 100).toBe(100);
  expect(inventoryTurnoverPlan([item],orders,90,60,10).items[0].sold_quantity).toBe(100);
  const dem=demandForecastPlan([item],orders,90,30,10);expect(dem.items[0].sold_recent_half+dem.items[0].sold_early_half).toBe(100);
  expect(analyzeBestSellers([],[item as any],true).judgment_uncertain).toBe(true);
  expect(analyzeBestSellers([],[item as any]).judgment_uncertain).toBe(false);
 });
 it("472 顧客集計 customer_id_hash/customer.email",()=>{
  const orders=[{unique_key:"1",status:"ordered",ordered_at:"2026-12-01",amounts:{total:100},customer_id_hash:"abc"},
   {unique_key:"2",status:"ordered",ordered_at:"2026-12-02",amounts:{total:200},customer_id_hash:"abc"},
   {unique_key:"3",status:"ordered",ordered_at:"2026-12-03",amounts:{total:300},customer:{email:"a@example.com"}},
   {unique_key:"4",status:"ordered",ordered_at:"2026-12-04",amounts:{total:400},customer:{email:"A@example.com"}}] as any;
  const r=analyzeCustomers(orders,(m)=>"h:"+m);expect(r.unique_customers).toBe(2);expect(r.repeat_customers).toBe(2);expect(r.top_repeat.map(x=>x.customer_hash).sort()).toEqual(["abc","h:a@example.com"]);
 });
 it("473/474 空配列相互補完・数値文字列",()=>{
  const a=normalizeOrder({items:[],lines:[{item_id:1,title:"A",price:"100",amount:"2",total:"200"}]});
  expect(a.items[0].quantity).toBe(2);expect(a.lines[0].amount).toBe(2);expect(a.lines[0].total).toBe(200);expect(typeof a.lines[0].total).toBe("number");
  const b=normalizeOrder({lines:[],items:[{item_id:1,name:"A",price:"100",quantity:"3",total:"300"}]});
  expect(b.lines[0].amount).toBe(3);expect(b.lines[0].total).toBe(300);
  expect(variationStockDistribution([{variations:[{stock:"3"},{stock:"4"}]}] as any).total_units).toBe(7);
  expect(variationImbalance([{id:1,name:"A",variations:[{stock:"3"},{stock:"4"}]}] as any).items[0].total_stock).toBe(7);
  expect(findLowStock([{id:1,name:"A",stock:"2",variations:[{id:1,name:"赤",stock:"1"}]}] as any,5)[0].stock).toBe(1);
 });
 it("475/476 文書・doctor・help",()=>{
  const cl=readFileSync("CHANGELOG.md","utf8");const heads=[...cl.matchAll(/^## (\d+\.\d+\.\d+)/gm)].map(m=>m[1]);
  expect(new Set(heads).size).toBe(heads.length);expect(heads.slice(0,3)).toEqual(["0.0.75","0.0.74","0.0.73"]);
  const cd=readFileSync("scripts/check-docs.mjs","utf8");expect(cd.indexOf("末尾検査は合格ログより前")).toBeLessThan(cd.indexOf("docs整合性チェック合格"));
  const setup=readFileSync("docs/setup-guide.md","utf8");for(const s of ["--help","--version","BASE_ACCESS_TOKEN","base-mcp-jp-daily-report"])expect(setup).toContain(s);
  expect(buildDoctor({BASE_ACCESS_TOKEN:"1234567890abc",BASE_FOO:"1"} as any,"22.0.0").findings.some(f=>f.code==="unknown_env")).toBe(true);
  expect(readFileSync("CONTRIBUTING.md","utf8")).toContain("^22.12.0 || ^24.0.0 || >=26.0.0");
  expect(readFileSync("README.en.md","utf8")).toContain("| `readonly` | 100 |");
 });
 it("477 カテゴリ分離・曜日分母・visible不明・scheduler本日",async()=>{
  const cat=analyzeCategories([{id:1,name:"A",stock:1,price:100,visible:true,categories:[]}] as any,
   [{unique_key:"k",status:"ordered",ordered_at:"2026-12-01",lines:[{item_id:1,amount:1,total:100},{item_id:999,amount:1,total:200}]}] as any);
  expect(cat.categories.find(c=>c.category_name==="カテゴリなし")?.sales).toBe(100);
  expect(cat.categories.find(c=>c.category_name==="商品未取得")?.sales).toBe(200);
  const season=analyzeSeasonality([{unique_key:"k",status:"ordered",ordered_at:"2026-12-07T00:00:00+09:00",amounts:{total:700}}] as any,{from:"2026-12-01",to:"2026-12-14"});
  expect(Object.values(season.by_weekday).reduce((s,v)=>s+v.occurrences,0)).toBe(14);
  const shop=analyzeShop([{id:1,name:"A",stock:0,price:100},{id:2,name:"B",stock:0,price:100,visible:true},{id:3,name:"C",stock:0,price:100,visible:false}] as any,[]);
  expect([shop.visible_count,shop.hidden_count,shop.unknown_count]).toEqual([1,1,1]);
  const now=new Date();const today=now.toISOString();
  const orders=Array.from({length:200},(_,i)=>({unique_key:"k"+i,status:"ordered",ordered_at:i<5?today:"2020-01-01T00:00:00Z",amounts:{total:100}}));
  const fake:any={post:async()=>({orders,pagination:{has_next:true}})};
  const r=await runScheduledJob(fake,{name:"j",task:"daily_sales_summary",schedule:"daily:09:00"},now);
  expect(r.detail.truncated).toBe(0);
 });
 it("467/469/471/478 サーバー配線",async()=>{
  const s=readFileSync("src/server.ts","utf8");
  expect(s).toContain("maskPii ? scrubPiiText(text) : text");
  expect(s).toContain("mockMode ? () => {}");
  expect(s).toContain("failed>0");
  expect(s).toContain("itemReverify(item_id, item)");
  // 469: モック危険操作で監査スパイが呼ばれない
  process.env.BASE_MCP_ENABLE_WRITE="1";process.env.BASE_MCP_ENABLE_DELETE="1";
  const audit:any[]=[];const c=await connect(createServer(createMockClient(),{mock:true,auditLog:(e)=>audit.push(e)}));
  const tools=await c.listTools();expect(tools.tools.length).toBe(138);
  const r:any=await c.callTool({name:"delete_item",arguments:{item_id:101,confirm:true,confirm_target_id:"101"}});
  expect(text(r)).toContain('"executed":true');expect(audit.length).toBe(0);
  await c.close();
 });
});
