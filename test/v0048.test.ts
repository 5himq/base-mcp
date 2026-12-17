import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { normalizeOrder, isCancelled } from "../src/normalize.js";
import { effectiveStock, stockUnknown } from "../src/stock.js";
import { analyzeCategories, findLowStock, summarizeSales } from "../src/analysis.js";
import { shippingFeeAnalysis } from "../src/insights3.js";
import { emptyCategories } from "../src/practical4.js";
import { assortmentGapPlan } from "../src/practical7.js";
import { diffCatalog, pickingList } from "../src/practical.js";
import { fetchItemsWith, fetchOrdersWith } from "../src/fetchers.js";
import { runScheduledJob } from "../src/scheduler.js";
import { createMockFetch } from "./mock.js";
const read=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");

async function connect(options:any={}) {
  const base=new BaseClient({token:"test-token",baseUrl:"https://mock.invalid",fetchFn:createMockFetch([]),minIntervalMs:0,sleepFn:async()=>{}});
  const server=createServer(base,options);
  const [ct,st]=InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const mcp=new Client({name:"t",version:"0.0.0"});
  await mcp.connect(ct);
  return mcp;
}
async function call(mcp:Client,name:string,args:any={}) {
  const res:any=await mcp.callTool({name,arguments:args});
  const text=res.content[0].text;
  return {isError:!!res.isError,text,data:res.isError?null:JSON.parse(text)};
}

describe("v0.0.50 候補537-557",()=>{
  it("版数と公開表現",()=>{
    expect(JSON.parse(read("package.json")).version).toBe("0.0.76");
    expect(read("CHANGELOG.md")).toContain("## 0.0.50");
    expect(read("README.md")).toContain("MCPに対応したAIならどれでも");
    expect(JSON.parse(read("manifest.json")).server.mcp_config.args).toContain("--readonly");
  });
  it("キャンセル伝播: canceled/cancelled:true/detail.status",()=>{
    expect(isCancelled({status:"canceled"})).toBe(true);
    expect(isCancelled({status:"ordered",cancelled:true})).toBe(true);
    expect(isCancelled({status:"ordered",detail:{status:"canceled"}})).toBe(true);
    const n=normalizeOrder({unique_key:"K",status:"ordered",cancelled:true,ordered_at:"2026-12-01T00:00:00+09:00",lines:[{item_id:1,amount:1,price:100,status:"canceled"}]});
    expect(n.status).toBe("cancelled"); expect(n.lines[0].status).toBe("cancelled"); expect(n.item_count).toBe(0);
    const s=summarizeSales([{unique_key:"a",status:"canceled",ordered_at:"2026-12-01T00:00:00+09:00",amounts:{total:1000},item_count:1},{unique_key:"b",status:"ordered",cancelled:true,ordered_at:"2026-12-01T00:00:00+09:00",amounts:{total:2000},item_count:1}] as any);
    expect(s.order_count).toBe(0); expect(s.cancelled_count).toBe(2); expect(s.undispatched_count).toBe(0);
    const p=pickingList([{unique_key:"a",status:"ordered",cancelled:true,ordered_at:"2026-12-01",items:[{name:"x",quantity:1}]}] as any);
    expect(p.order_count).toBe(0);
  });
  it("種類在庫一部欠落は不明/親フォールバック",()=>{
    const partial={id:1,name:"a",stock:7,variations:[{id:1,stock:0},{id:2}]};
    expect(effectiveStock(partial)).toBe(7); expect(stockUnknown(partial)).toBe(false);
    const unknown={id:2,name:"b",variations:[{id:1,stock:0},{id:2}]};
    expect(stockUnknown(unknown)).toBe(true);
    const low=findLowStock([unknown as any],5);
    expect(low).toHaveLength(1); expect(low[0].variation_name).toBe("種類ID 1");
    const lowParent=findLowStock([{...partial,stock:3} as any],5);
    // #648 親在庫があっても既知の種類在庫0は種類単位で出す（親フォールバックで消さない）
    expect(lowParent).toHaveLength(1); expect(lowParent[0].variation_name).toBe("種類ID 1"); expect(lowParent[0].stock).toBe(0);
  });
  it("カテゴリ階層: 親集計・重複排除・同名別id・empty判定",()=>{
    const items=[{id:1,name:"a",price:100,stock:2,visible:true,detail:"x",images:[{url:"u"}],categories:[{id:12,name:"子",parent:{id:11,name:"親"}},{id:12,name:"子",parent:{id:11,name:"親"}}]},
      {id:2,name:"b",price:100,stock:1,visible:true,detail:"x",images:[{url:"u"}],categories:[{id:21,name:"同名"},{id:22,name:"同名"}]}] as any;
    const r=analyzeCategories(items,[{unique_key:"k",status:"ordered",ordered_at:"2026-12-01",lines:[{item_id:1,amount:2,price:100,total:200}]}] as any);
    const parent=r.categories.find(c=>c.category_id===11)!; const child=r.categories.find(c=>c.category_id===12)!;
    expect(child.item_count).toBe(1); expect(parent.item_count).toBe(1); expect(parent.sales).toBe(200); expect(child.parent_category_id).toBe(11);
    expect(r.categories.filter(c=>c.category_name==="同名")).toHaveLength(2);
    const empty=emptyCategories([{id:11,name:"親"},{id:12,name:"子",parent:{id:11}},{id:13,name:"空"},{id:13,name:"空"}],[{categories:[{id:12,name:"子"}]}]);
    expect(empty.categories.map((c:any)=>c.category_id)).toEqual([13]);
    const gapItems=Array.from({length:3},(_,i)=>({id:i,name:"x",price:500,visible:true,categories:[{id:31,name:"同名"},{id:31,name:"同名"}]}));
    expect(assortmentGapPlan(gapItems as any).categories).toBe(1);
  });
  it("送料分析: total欠落を分母から除外し開示",()=>{
    const r=shippingFeeAnalysis([
      {status:"ordered",amounts:{shipping_fee:500,total:1000}},
      {status:"ordered",amounts:{shipping_fee:500}},
      {status:"canceled",amounts:{shipping_fee:999,total:999}},
    ] as any);
    expect(r.orders).toBe(2); expect(r.sales_denominator_orders).toBe(1);
    expect(r.sales_total_missing_orders).toBe(1); expect(r.shipping_fee_share_of_sales).toBe(0.5);
  });
  it("キー欠落レコードは重複排除で消えない",async()=>{
    const fake:any={get:async()=>[{name:"a"},{name:"b"},{id:1,name:"c"},{id:1,name:"c2"}],
      post:async()=>({orders:[{status:"ordered",ordered_at:"2026-12-01"},{status:"ordered",ordered_at:"2026-12-01"}],pagination:{has_next:false}})};
    expect(await fetchItemsWith(fake,10)).toHaveLength(3);
    expect((await fetchOrdersWith(fake)).orders).toHaveLength(2);
    const d=diffCatalog([{name:"a"},{name:"b"}],[{name:"c"}]);
    expect(d.missing_keys).toEqual({current:2,previous:1}); expect(d.counts.current).toBe(2);
  });
  it("scheduler pagination欠落満杯は打ち切り開示",async()=>{
    const orders=Array.from({length:200},(_,i)=>({unique_key:`k${i}`,status:"ordered",ordered_at:new Date().toISOString(),amounts:{total:100}}));
    const fake:any={post:async()=>({orders})}; // paginationなし
    const r=await runScheduledJob(fake,{name:"j",task:"undispatched_check",schedule:"daily:09:00"});
    expect(r.detail.truncated).toBe(1); expect(r.summary).toContain("途中集計");
  });
  it("Resourcesはツールプロファイルでゲートされる",async()=>{
    const orders=await connect({toolProfile:{profile:"orders",readonly:false}});
    const names=(await orders.listResources()).resources.map(r=>r.uri);
    expect(names).toContain("base://shop");
    expect(names).not.toContain("base://items");
    expect(names).not.toContain("base://categories");
    const catalog=await connect({toolProfile:{profile:"catalog",readonly:false}});
    const cnames=(await catalog.listResources()).resources.map(r=>r.uri);
    expect(cnames).toContain("base://items"); expect(cnames).toContain("base://categories");
  });
  it("Resource item_id桁上限・値埋め込みなし",async()=>{
    const mcp=await connect();
    await expect(mcp.readResource({uri:"base://items/1234567890123456789"})).rejects.toThrow(/18桁以内/);
    await expect(mcp.readResource({uri:"base://items/1234567890123456789"})).rejects.not.toThrow(/1234567890123456789/);
  });
  it("bulk_price_adjust_preview打ち切り開示",async()=>{
    const mcp=await connect();
    const r=await call(mcp,"bulk_price_adjust_preview",{percent:10});
    expect(r.isError).toBe(false);
    expect(r.data.meta.items_scanned).toBeGreaterThan(0);
    expect(r.data.meta.items_truncated_possible).toBe(false);
  });
  it("estimate_scale: 一部linesありでも取得割合で拡大",async()=>{
    // 100件中先頭50件は一覧に明細あり。明細取得は等間隔50件（偶数index）→ represented=75、scale=1.3333（判定71 小数第4位まで保持）
    const orders=Array.from({length:100},(_,i)=>({unique_key:`K${i}`,status:"ordered",ordered_at:"2026-12-10T00:00:00+09:00",item_count:1,amounts:{total:1000,subtotal:1000,shipping_fee:0},...(i<50?{lines:[{id:i+1,item_id:101,title:"x",price:1000,amount:1,total:1000,status:"ordered"}]}:{})}));
    const fetchFn=async(url:any,init:any={})=>{
      const u=String(url);
      const json=(body:any)=>new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json"}});
      if(u.includes("/api/orders/search"))return json({orders,pagination:{has_next:false}});
      const m=u.match(/\/api\/orders\/(K\d+)/); if(m){const o=orders.find(x=>x.unique_key===m[1])!;return json({...o,lines:(o as any).lines??[{id:999,item_id:101,title:"x",price:1000,amount:1,total:1000,status:"ordered"}]});}
      if(u.includes("/api/items"))return json([{id:101,name:"x",price:1000,stock:10,visible:true}]);
      return json({});
    };
    const base=new BaseClient({token:"t",baseUrl:"https://mock.invalid",fetchFn:fetchFn as any,minIntervalMs:0,sleepFn:async()=>{}});
    const server=createServer(base); const [ct,st]=InMemoryTransport.createLinkedPair();
    await server.connect(st); const mcp=new Client({name:"t",version:"0.0.0"}); await mcp.connect(ct);
    const r=await call(mcp,"bundle_candidate_plan",{days:30});
    expect(r.isError).toBe(false);
    expect(r.data.data.details_stats.represented).toBe(75);
    expect(r.data.data.details_stats.estimate_scale).toBe(1.3333);
    const b=await call(mcp,"best_sellers",{max_order_details:10});
    expect(b.data.details_estimate_scale).toBe(10); // 明細のみ集計は eligible/fetched
  });
  it("update_order_amounts送料二重計上なし・shipping_lines反映",async()=>{
    const mcp=await connect();
    const r=await call(mcp,"update_order_amounts",{unique_key:"ORDER001",
      lines:[{id:1,price:1500,amount:2,shipping_fee:500,options:[]}],
      shipping_lines:[{order_line_ids:[1],shipping_fee:300}],
      amounts:{shipping_fee:999,coupon_discount:{amount:0},adjustment:{amount:0}}});
    expect(r.isError).toBe(false);
    const proposed=r.data.preview?.proposed??r.data.proposed;
    expect(proposed.proposed_shipping_fee).toBe(300);
    expect(proposed.proposed_total_estimate).toBe(3300);
  });
  it("文書: readonly前提・例外・スコープ・画像未完結・保管限定",()=>{
    expect(read("docs/setup-guide.md")).toContain("--readonly` を外してください");
    expect(read("README.md")).toContain("clear_cache");
    expect(read("README.md")).not.toContain("上記 ＋");
    expect(read("README.en.md")).not.toContain("above +");
    expect(read("docs/tools.md")).toContain("このツールだけでは完結しません");
    expect(read("README.en.md")).not.toContain("only in your PC's config file");
    expect(read("SECURITY.md")).toContain("非公開の連絡先を希望します");
    expect(read("docs/examples/github-actions-daily-report.yml")).toContain("base-mcp-jp@0.0.76");
    expect(read(".gitignore")).toContain(".env.*");
    expect(read("package.json")).toContain("clean-dist");
  });
});
