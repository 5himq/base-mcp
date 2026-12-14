import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BaseClient } from "../src/client.js";
import { createServer } from "../src/server.js";
import { auditHash, defaultAuditLog, verifyAuditChain } from "../src/dangerous.js";
import { duplicateTokenProfiles } from "../src/profiles.js";
import { buildDoctor } from "../src/practical.js";
import { maskPersonalInfo } from "../src/masking.js";
import { maskPiiDeep } from "../src/pii.js";
import { neutralizeMentions, sendWebhook, estimateNotifyLowStockChunks, MAX_WEBHOOK_CHUNKS } from "../src/webhook.js";
import { TtlCache, PreviewBindingStore } from "../src/quality.js";
import { Scheduler } from "../src/scheduler.js";

const ENV_KEYS = ["BASE_MCP_PROFILES","BASE_MCP_SHOPS","BASE_MCP_TOKEN_SUB","BASE_ACCESS_TOKEN","BASE_ACCESS_TOKEN_FILE",
  "BASE_MCP_ENABLE_WRITE","BASE_MCP_ENABLE_DELETE","BASE_MCP_MAX_RESULT_CHARS","BASE_MCP_WEBHOOK_URL","BASE_MCP_AUDIT_LOG","BASE_MCP_MAX_WRITES_PER_SESSION"];
const savedEnv: Record<string,string|undefined> = {};
beforeEach(()=>{ for(const k of ENV_KEYS){ savedEnv[k]=process.env[k]; delete process.env[k]; } });
afterEach(()=>{ for(const k of ENV_KEYS){ if(savedEnv[k]===undefined) delete process.env[k]; else process.env[k]=savedEnv[k]; } vi.useRealTimers(); });

interface Harness {
  state: any; events: string[]; delays: Record<string,number>;
  onFetch?: (method:string,path:string,count:number)=>void;
  call: (name:string,args?:Record<string,unknown>)=>Promise<{isError:boolean;text:string;data:any}>;
}
async function makeHarness(opts:{token?:string; toolProfile?:any}={}): Promise<Harness> {
  const state:any = { items: [
    { id:101,name:"商品A",detail:"説明A",identifier:"A-1",price:1500,stock:3,visible:true,quantity_limit:null,
      variations:[{id:1001,name:"赤",stock:1,identifier:"A-RED",barcode:"111"},{id:1002,name:"青",stock:2,identifier:"A-BLU",barcode:"222"}],
      images:[{id:501,url:"https://example.invalid/a.png"},{id:502,url:"https://example.invalid/b.png"}],
      categories:[{id:11,name:"グッズ",parent:null}], options:[] },
    { id:102,name:"商品B",detail:"",identifier:null,price:800,stock:50,visible:true,variations:[],images:[],categories:[],options:[] },
    { id:103,name:"商品C",detail:"",identifier:null,price:500,stock:2,visible:false,variations:[],images:[],categories:[],options:[] },
  ], categories:[{id:11,name:"グッズ",parent:null},{id:12,name:"書籍",parent:null}] };
  const events:string[]=[]; const delays:Record<string,number>={}; const counts=new Map<string,number>();
  const harness: Harness = { state, events, delays, call: async()=>{ throw new Error("not ready"); } };
  const fetchFn = (async (input:string|URL|Request, init?:RequestInit)=>{
    const url=new URL(String(input)); const path=url.pathname; const method=init?.method??"GET";
    const auth=new Headers(init?.headers).get("authorization")??"";
    const key=`${method} ${path}`; const count=(counts.get(key)??0)+1; counts.set(key,count);
    harness.onFetch?.(method,path,count);
    events.push(`start ${key}`);
    const delay=delays[key]??0; if(delay) await new Promise(r=>setTimeout(r,delay));
    const json=(data:unknown,status=200)=>{ events.push(`end ${key}`); return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}}); };
    const body=init?.body?JSON.parse(String(init.body)):undefined;
    if(path==="/api/user"){ const shop=auth.includes("sub-token")?"サブ店":auth.includes("main-token")?"メイン店":"テスト店";
      return json({user:{id:1,email:"owner@example.jp"},shop:{name:shop,url:"https://example.invalid"}}); }
    if(path==="/api/orders/search"){ const total=auth.includes("sub-token")?2000:1000;
      return json({orders:[{unique_key:"O1",status:"ordered",ordered_at:"2026-12-10T00:00:00Z",amounts:{total},item_count:1}],pagination:{has_next:false}}); }
    if(path==="/api/items"&&method==="GET"){ const offset=Number(url.searchParams.get("offset")??0),limit=Number(url.searchParams.get("limit")??20);
      return json(structuredClone(state.items.slice(offset,offset+limit))); }
    if(path==="/api/items"&&method==="POST") return json({id:999,...body,visible:false},201);
    if(path==="/api/item_categories"&&method==="GET") return json(structuredClone(state.categories));
    let m=path.match(/^\/api\/items\/(\d+)$/);
    if(m&&method==="GET"){ const it=state.items.find((x:any)=>x.id===Number(m![1])); return it?json(structuredClone(it)):json({detail:"not found"},404); }
    m=path.match(/^\/api\/items\/(\d+)\/stock$/);
    if(m&&method==="PUT"){ const it=state.items.find((x:any)=>x.id===Number(m![1]));
      if(body.variation_id){ const v=it.variations.find((x:any)=>x.id===body.variation_id); if(v)v.stock=body.count; } else it.stock=body.count;
      return json({ok:true}); }
    m=path.match(/^\/api\/items\/(\d+)\/variations$/);
    if(m&&method==="GET"){ const it=state.items.find((x:any)=>x.id===Number(m![1])); return json({variations:structuredClone(it.variations)}); }
    m=path.match(/^\/api\/items\/(\d+)\/variations\/(\d+)$/);
    if(m&&method==="DELETE"){ events.push(`end ${key}`); return new Response(null,{status:204}); }
    if(m&&method==="POST") return json({variation_id:Number(m[2])});
    m=path.match(/^\/api\/items\/(\d+)\/images$/);
    if(m&&method==="GET"){ const it=state.items.find((x:any)=>x.id===Number(m![1])); return json({images:structuredClone(it.images)}); }
    if(m&&(method==="POST"||method==="PUT")) return json({ok:true});
    m=path.match(/^\/api\/items\/(\d+)\/images\/(\d+)$/);
    if(m&&method==="DELETE"){ events.push(`end ${key}`); return new Response(null,{status:204}); }
    m=path.match(/^\/api\/item_categories\/(\d+)$/);
    if(m&&method==="GET"){ const c=state.categories.find((x:any)=>x.id===Number(m![1])); return c?json(structuredClone(c)):json({detail:"not found"},404); }
    if(m&&method==="DELETE"){ events.push(`end ${key}`); return new Response(null,{status:204}); }
    m=path.match(/^\/api\/item_categories\/(\d+)\/items\/(\d+)$/);
    if(m&&method==="PUT") return json({ok:true});
    if(m&&method==="DELETE"){ events.push(`end ${key}`); return new Response(null,{status:204}); }
    m=path.match(/^\/api\/items\/(\d+)$/);
    if(m&&method==="DELETE"){ events.push(`end ${key}`); return new Response(null,{status:204}); }
    return json({detail:`unhandled ${key}`},404);
  }) as typeof fetch;
  const makeClient=(token:string)=>new BaseClient({token,baseUrl:"https://mock.invalid",fetchFn,minIntervalMs:0,sleepFn:async()=>{}});
  const server=createServer(makeClient(opts.token??"test-token"),{clientFactory:makeClient,auditLog:()=>{},toolProfile:opts.toolProfile});
  const [ct,st]=InMemoryTransport.createLinkedPair(); await server.connect(st);
  const mcp=new Client({name:"test",version:"0"}); await mcp.connect(ct);
  harness.call=async(name,args={})=>{ const res=await mcp.callTool({name,arguments:args});
    const text=(res.content as Array<{text:string}>)[0].text;
    let data:any=null; try{ data=JSON.parse(text); }catch{ /* 非JSON */ }
    return {isError:res.isError??false,text,data}; };
  return harness;
}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function waitEvent(events:string[],prefix:string){ for(let i=0;i<200;i++){ if(events.some(e=>e.startsWith(prefix)))return; await sleep(5);} throw new Error(`event not seen: ${prefix} / ${events.join(",")}`); }

describe("候補580-596",()=>{
  it("580 MAX_RESULT_CHARSが実際に効く（設定値・不正値・未設定）",async()=>{
    const h=await makeHarness(); h.state.items[0].detail="あ".repeat(30000);
    process.env.BASE_MCP_MAX_RESULT_CHARS="1000";
    const capped=await h.call("get_item",{item_id:101});
    expect(capped.text.length).toBeLessThanOrEqual(1000); expect(capped.data.truncated).toBe(true); expect(capped.data.max_chars).toBe(1000);
    process.env.BASE_MCP_MAX_RESULT_CHARS="100000";
    const full=await h.call("get_item",{item_id:101});
    expect(full.text.length).toBeGreaterThan(20000);
    process.env.BASE_MCP_MAX_RESULT_CHARS="abc";
    const invalid=await h.call("get_item",{item_id:101});
    expect(invalid.text.length).toBeLessThanOrEqual(20000);
  });

  it("581 監査canonical衝突なし・verify型/列挙検査・旧形式は前半のみ互換",()=>{
    const base={ts:"2026-12-13T00:00:00.000Z",group:"delete" as const,result:"executed" as const};
    const a={...base,tool:"t|delete",target_id:"1"};
    const b={...base,tool:"t",target_id:"delete|1"};
    expect(auditHash(a,1,"0".repeat(64))).not.toBe(auditHash(b,1,"0".repeat(64))); // 旧|連結では衝突した組
    expect(auditHash({...a,profile:""},1,"0".repeat(64))).not.toBe(auditHash(a,1,"0".repeat(64)));
    const dir=mkdtempSync(join(tmpdir(),"audit581-")); const path=join(dir,"a.log");
    const legacyHash=(e:any,seq:number,prev:string)=>createHash("sha256")
      .update([seq,prev,e.ts,e.tool,e.group,e.target_id,e.result,e.profile??""].join("|"),"utf8").digest("hex");
    const writeRows=(rows:any[])=>{ writeFileSync(path,rows.map(r=>JSON.stringify(r)).join("\n")+"\n");
      writeFileSync(`${path}.anchor`,JSON.stringify({entries:rows.length,hash:rows.at(-1).hash})); };
    const e1={...base,tool:"delete_item",target_id:"101"};
    const row1={...e1,seq:1,prev_hash:"0".repeat(64),hash:legacyHash(e1,1,"0".repeat(64))};
    writeRows([row1]); expect(verifyAuditChain(path).ok).toBe(true); // 旧形式互換
    process.env.BASE_MCP_AUDIT_LOG=path;
    defaultAuditLog({...base,tool:"delete_item",target_id:"102"}); // 新形式で追記
    expect(verifyAuditChain(path)).toEqual({ok:true,entries:2});
    const rows=readFileSync(path,"utf8").trim().split("\n").map(l=>JSON.parse(l));
    const e3={...base,tool:"delete_item",target_id:"103"};
    const row3={...e3,seq:3,prev_hash:rows[1].hash,hash:legacyHash(e3,3,rows[1].hash)};
    writeRows([...rows,row3]); expect(verifyAuditChain(path).ok).toBe(false); // 新形式以降の旧形式は不可
    // result列挙外・profile型不正はハッシュ再計算しても不合格
    const badResult={...base,tool:"delete_item",target_id:"101",result:"bogus"};
    writeRows([{...badResult,seq:1,prev_hash:"0".repeat(64),hash:auditHash(badResult as any,1,"0".repeat(64))}]);
    expect(verifyAuditChain(path).error).toContain("resultが列挙外");
    const badProfile={...e1,profile:123};
    writeRows([{...badProfile,seq:1,prev_hash:"0".repeat(64),hash:auditHash(badProfile as any,1,"0".repeat(64))}]);
    expect(verifyAuditChain(path).error).toContain("profileが不正");
    const badGroup={...e1,group:"bogus"};
    writeRows([{...badGroup,seq:1,prev_hash:"0".repeat(64),hash:auditHash(badGroup as any,1,"0".repeat(64))}]);
    expect(verifyAuditChain(path).error).toContain("groupが列挙外");
  });

  it("582 同一対象の異種操作が直列化される（種類/画像/カテゴリ/bulk）",async()=>{
    process.env.BASE_MCP_ENABLE_WRITE="1"; process.env.BASE_MCP_ENABLE_DELETE="1";
    const h=await makeHarness();
    // delete_variation vs update_stock（同一商品）
    h.delays["DELETE /api/items/101/variations/1001"]=80;
    const p1=h.call("delete_variation",{item_id:101,variation_id:1001,confirm:true,confirm_target_id:"101:1001"});
    await waitEvent(h.events,"start DELETE /api/items/101/variations/1001");
    const p2=h.call("update_stock",{item_id:101,count:9,confirm:true});
    await Promise.all([p1,p2]);
    expect(h.events.indexOf("end DELETE /api/items/101/variations/1001"))
      .toBeLessThan(h.events.indexOf("start GET /api/items/101"));
    // delete_item_image vs add_item_image
    h.events.length=0; h.delays["DELETE /api/items/101/images/501"]=80;
    const p3=h.call("delete_item_image",{item_id:101,image_id:501,confirm:true,confirm_target_id:"101:501"});
    await waitEvent(h.events,"start DELETE /api/items/101/images/501");
    const p4=h.call("add_item_image",{item_id:101,file_id:"file-x",confirm:true});
    await Promise.all([p3,p4]);
    expect(h.events.indexOf("end DELETE /api/items/101/images/501"))
      .toBeLessThan(h.events.indexOf("start POST /api/items/101/images"));
    // remove_item_from_category vs add_item_to_category
    h.events.length=0; h.delays["DELETE /api/item_categories/11/items/101"]=80;
    const p5=h.call("remove_item_from_category",{category_id:11,item_id:101,confirm:true,confirm_target_id:"11:101"});
    await waitEvent(h.events,"start DELETE /api/item_categories/11/items/101");
    const p6=h.call("add_item_to_category",{category_id:11,item_id:101,confirm:true});
    await Promise.all([p5,p6]);
    // remove自身の事前GETがあるため、add側のGETは最後の出現で見る
    expect(h.events.indexOf("end DELETE /api/item_categories/11/items/101"))
      .toBeLessThan(h.events.lastIndexOf("start GET /api/items/101"));
    // bulk_update_stock vs update_stock（同一商品）
    h.events.length=0; h.delays["PUT /api/items/102/stock"]=80;
    const p7=h.call("bulk_update_stock",{entries:[{item_id:102,count:40}],confirm:true});
    await waitEvent(h.events,"start PUT /api/items/102/stock");
    const p8=h.call("update_stock",{item_id:102,count:41,confirm:true});
    await Promise.all([p7,p8]);
    const putStarts=h.events.map((e,i)=>e==="start PUT /api/items/102/stock"?i:-1).filter(i=>i>=0);
    expect(putStarts).toHaveLength(2);
    expect(h.events.indexOf("end PUT /api/items/102/stock")).toBeLessThan(putStarts[1]);
  });

  it("583/584 multi_shop暗黙default二重計上なし・active表示とconfirm_profile一致",async()=>{
    process.env.BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB";
    process.env.BASE_ACCESS_TOKEN="main-token"; process.env.BASE_MCP_TOKEN_SUB="sub-token";
    process.env.BASE_MCP_ENABLE_WRITE="1";
    const h=await makeHarness({token:"main-token"});
    const list=await h.call("list_shop_profiles");
    expect(list.data.active_profile).toBe("main");
    expect(list.data.profiles.find((p:any)=>p.name==="main").active).toBe(true);
    const wrong=await h.call("update_stock",{item_id:102,count:1,confirm:true,confirm_profile:"default"});
    expect(wrong.isError).toBe(true);
    const right=await h.call("update_stock",{item_id:102,count:1,confirm:true,confirm_profile:"main"});
    expect(right.isError).toBe(false);
    const multi=await h.call("multi_shop_summary");
    expect(multi.data.shop_count).toBe(2);
    expect(multi.data.shops.map((x:any)=>x.alias)).toEqual(["main","sub"]);
    expect(multi.data.totals.total_sales).toBe(3000);
    await h.call("switch_shop_profile",{profile:"sub",confirm:true});
    const multi2=await h.call("multi_shop_summary"); // 切替後もdefault誤ラベル・二重計上なし
    expect(multi2.data.shops.map((x:any)=>x.alias)).toEqual(["main","sub"]);
    expect(multi2.data.totals.total_sales).toBe(3000);
    expect(multi2.data.active_profile).toBe("sub");
  });

  it("585 同一トークン値の複数プロファイル検出（doctor/一覧/multi、値非表示）",async()=>{
    process.env.BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB";
    process.env.BASE_ACCESS_TOKEN="same-token-value"; process.env.BASE_MCP_TOKEN_SUB="same-token-value";
    expect(duplicateTokenProfiles(process.env)).toEqual([["main","sub"]]);
    const h=await makeHarness({token:"same-token-value"});
    const list=await h.call("list_shop_profiles");
    expect(list.data.duplicate_token_profiles).toEqual([["main","sub"]]);
    expect(list.data.profiles.every((p:any)=>p.duplicate_token)).toBe(true);
    expect(list.text).not.toContain("same-token-value");
    const multi=await h.call("multi_shop_summary");
    expect(multi.data.shop_count).toBe(1);
    expect(multi.data.duplicate_token_profiles_skipped).toEqual(["sub"]);
    expect(multi.data.totals.total_sales).toBe(1000);
    const doctor=buildDoctor(process.env as any);
    const finding=doctor.findings.find(f=>f.code==="duplicate_token_profiles");
    expect(finding?.level).toBe("warn"); expect(JSON.stringify(doctor)).not.toContain("same-token-value");
  });

  it("586 daily-report/doctorがdefault=BASE_MCP_TOKEN_SUB構成を解決",async()=>{
    const doctor=buildDoctor({BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_SUB",BASE_MCP_TOKEN_SUB:"sub-token-value"} as any);
    expect(doctor.ok).toBe(true);
    expect(doctor.findings.some(f=>f.code==="token_present")).toBe(true);
    const missing=buildDoctor({BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_SUB",BASE_ACCESS_TOKEN:"main-token-value"} as any);
    expect(missing.ok).toBe(false);
    expect(missing.findings.find(f=>f.code==="token_missing")?.message).toContain("BASE_MCP_TOKEN_SUB");
    // daily-report: default実体のトークンで呼ぶ（BASE_ACCESS_TOKENへ倒れない）
    const auths:string[]=[];
    const server=createHttpServer((req,res)=>{ auths.push(req.headers.authorization??""); res.setHeader("content-type","application/json");
      res.end(req.url?.startsWith("/api/orders/search")?JSON.stringify({orders:[],pagination:{has_next:false}}):JSON.stringify([])); });
    await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
    try{
      const port=(server.address() as any).port;
      const env={...process.env,BASE_ACCESS_TOKEN:"main-token",BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_SUB",
        BASE_MCP_TOKEN_SUB:"sub-token",BASE_API_BASE_URL:`http://127.0.0.1:${port}`,BASE_MCP_WEBHOOK_URL:""};
      await promisify(execFile)("node",["scripts/daily-report.mjs","--days","7"],{cwd:new URL("..",import.meta.url).pathname,env});
      expect(auths.length).toBeGreaterThan(0); expect(auths.every(a=>a==="Bearer sub-token")).toBe(true);
      await expect(promisify(execFile)("node",["scripts/daily-report.mjs"],{cwd:new URL("..",import.meta.url).pathname,
        env:{...env,BASE_MCP_TOKEN_SUB:""}})).rejects.toThrow(/BASE_MCP_TOKEN_SUB/);
    }finally{ server.close(); }
  });

  it("587 recommend_toolsはreadonly時に未登録書込を推奨しない",async()=>{
    const h=await makeHarness({toolProfile:{profile:"all",readonly:true}});
    const r=await h.call("recommend_tools",{query:"在庫を更新して商品を複製し、未発送を通知したい"});
    for(const w of ["bulk_update_stock","update_stock","adjust_stock","clone_item_draft","create_item_draft","notify_undispatched"])
      expect(r.data.data.recommended_tools).not.toContain(w);
    expect(r.data.data.recommended_tools).toContain("low_stock_items");
  });

  it("588 notify_low_stock予算概算が実分割見込みになる",()=>{
    expect(estimateNotifyLowStockChunks(200,{})).toBeLessThanOrEqual(6); // 旧:120
    expect(estimateNotifyLowStockChunks(1000,{})).toBeLessThanOrEqual(26);
    expect(estimateNotifyLowStockChunks(200,{BASE_MCP_WEBHOOK_URL:"https://hooks.slack.com/services/T/B/X"} as any)).toBeLessThanOrEqual(3);
    expect(estimateNotifyLowStockChunks(1,{})).toBe(1);
  });

  it("589 プレビュー束縛: update_stock/bulk/cloneの状態変化で中止",async()=>{
    process.env.BASE_MCP_ENABLE_WRITE="1";
    const h=await makeHarness();
    const prev=await h.call("update_stock",{item_id:102,count:9});
    expect(prev.data.dry_run).toBe(true); expect(prev.data.current_stock).toBe(50); expect(prev.data.preview_expires_at).toBeTruthy();
    h.state.items[1].stock=40; // プレビュー後に注文等で変化
    const blocked=await h.call("update_stock",{item_id:102,count:9,confirm:true});
    expect(blocked.isError).toBe(true); expect(blocked.text).toContain("プレビュー後に商品状態");
    expect(h.events.some(e=>e.startsWith("start PUT"))).toBe(false);
    await h.call("update_stock",{item_id:102,count:9});
    const okWrite=await h.call("update_stock",{item_id:102,count:9,confirm:true});
    expect(okWrite.isError).toBe(false);
    // bulk: 1件でも変化したら全件書く前に中止
    h.events.length=0;
    const bprev=await h.call("bulk_update_stock",{entries:[{item_id:102,count:8},{item_id:103,count:1}]});
    expect(bprev.data.current_stocks.map((x:any)=>x.stock)).toEqual([9,2]);
    h.state.items[2].stock=7;
    const bblocked=await h.call("bulk_update_stock",{entries:[{item_id:102,count:8},{item_id:103,count:1}],confirm:true});
    expect(bblocked.isError).toBe(true);
    expect(h.events.some(e=>e.startsWith("start PUT"))).toBe(false);
    // clone: 複製元の価格変化で中止
    h.events.length=0;
    await h.call("clone_item_draft",{item_id:101});
    h.state.items[0].price=2000;
    const cblocked=await h.call("clone_item_draft",{item_id:101,confirm:true});
    expect(cblocked.isError).toBe(true); expect(cblocked.text).toContain("プレビュー後に商品状態");
    expect(h.events.some(e=>e==="start POST /api/items")).toBe(false);
    await h.call("clone_item_draft",{item_id:101});
    const cok=await h.call("clone_item_draft",{item_id:101,confirm:true});
    expect(cok.isError).toBe(false); expect(cok.data.payload?.price ?? cok.data.item?.price).toBe(2000);
  });

  it("590 previewHashes上限/TTL（期限切れは再プレビュー要求として区別）",()=>{
    let now=0; const store=new PreviewBindingStore(3,1000,()=>now);
    store.set("a","h1"); store.attachState("a","s1");
    now=500; expect(store.take("a")).toMatchObject({status:"ok",binding:{hash:"h1",state:"s1"}});
    store.set("b","h2"); now=2000;
    expect(store.take("b").status).toBe("expired");
    expect(store.take("b").status).toBe("tombstone"); // #659 墓標（noneと区別し再プレビュー必須）
    for(const k of ["k1","k2","k3","k4"]) store.set(k,"h");
    expect(store.size).toBe(3); expect(store.take("k1").status).toBe("tombstone"); // 判定75 押し出された有効束縛も退避墓標で再プレビュー必須（noneで素通りさせない）
  });

  it("591 マスキング揺れ（ship_name/shippingAddress/delivery/options/account_holder等）",()=>{
    const input={ship_name:"Yamada",shippingAddress:{line1:"Tokyo 1-1",line2:"Room 2",state:"Tokyo",city:"Chiyoda"},
      delivery:{pref:"Tokyo",addr:"Chiyoda 1"},delivery_pref:"Osaka",delivery_addr:"Naniwa 2",
      options:[{name:"名入れ",text:"Yamada Taro"}],option:{text:"Taro"},
      account_holder:"Yamada Taro",representative:"Sato Hanako",birth:"2000-01-01",dob:"2000-01-02",
      name:"商品名"};
    for(const fn of [maskPersonalInfo,maskPiiDeep]){
      const m:any=fn(structuredClone(input)); const s=JSON.stringify(m);
      for(const v of ["Yamada","Tokyo 1-1","Room 2","Chiyoda","Osaka","Naniwa","Taro","Sato","2000-01-01","2000-01-02"])
        expect(s).not.toContain(v);
      expect(m.name).toBe("商品名"); // 個人文脈外の商品名は伏せない
    }
  });

  it("592 Slackメンションのラベル付き形式を無効化",()=>{
    const out=neutralizeMentions("<@U123|taro> <!everyone|all> <!channel|ch> <@&456|role> <#789|room> <!subteam^S1|@group> <https://example.jp|link>");
    expect(out).not.toContain("<@U123"); expect(out).not.toContain("<!everyone");
    expect(out).not.toContain("<!channel"); expect(out).not.toContain("<@&456");
    expect(out).not.toContain("<#789"); expect(out).not.toContain("<!subteam");
    expect(out).not.toContain("<https://example.jp|link>"); // 864: リンク注入も無効化（ラベルは残る）
    expect(out).toContain("taro"); // ラベル自体は残る
  });

  it("593 notify分割総数/総時間上限・429打ち切り開示",async()=>{
    process.env.BASE_MCP_WEBHOOK_URL="https://discord.com/api/webhooks/1/abc";
    let calls=0; const counting=async()=>{calls++;return new Response("{}",{status:200});};
    await expect(sendWebhook("x".repeat(1900*(MAX_WEBHOOK_CHUNKS+1)),counting as any)).rejects.toThrow(/上限/);
    expect(calls).toBe(0); // 部分送信を作らず送信前に止める
    let n=0; const rateLimited=async()=>{ n++; return n===1?new Response(null,{status:204})
      :new Response("{}",{status:429,headers:{"retry-after":"30"}}); };
    const err429=await sendWebhook("a".repeat(1900)+"\n"+"b".repeat(100),rateLimited as any).catch(e=>e);
    expect(err429.message).toContain("429"); expect(err429.message).toContain("1件は送信済み");
    expect(err429.message).toContain("残り1件は未送信"); expect(err429.message).toContain("Retry-After: 30秒");
    expect(err429.partialSent).toBe(1);
    const slow=async()=>{ await sleep(400); return new Response(null,{status:204}); }; // 並列実行時のタイマ揺れを吸収するマージン（1件目完了時点で総時間上限を超えない幅を取る）
    const errTime=await sendWebhook("a".repeat(1900)+"\n"+"b".repeat(1900)+"\n"+"c".repeat(100),slow as any,1000,650).catch(e=>e);
    expect(errTime.message).toContain("総時間上限"); expect(errTime.message).toContain("残り1件は未送信");
  });

  it("594 商品/カテゴリ危険操作の再照合キー拡充",async()=>{
    process.env.BASE_MCP_ENABLE_WRITE="1"; process.env.BASE_MCP_ENABLE_DELETE="1";
    // 商品: 説明文だけの変化でも中止
    let h=await makeHarness();
    h.onFetch=(method,path,count)=>{ if(method==="GET"&&path==="/api/items/101"&&count===2) h.state.items[0].detail="書き換え"; };
    const del=await h.call("delete_item",{item_id:101,confirm:true,confirm_target_id:"101"});
    expect(del.data.executed).toBe(false); expect(del.data.blocked_reason).toContain("変化");
    expect(h.events.some(e=>e.startsWith("start DELETE"))).toBe(false);
    // カテゴリ: 親カテゴリだけの変化でも中止
    h=await makeHarness();
    h.onFetch=(method,path,count)=>{ if(method==="GET"&&path==="/api/item_categories/11"&&count===2) h.state.categories[0].parent={id:99,name:"親"}; };
    const delCat=await h.call("delete_category",{category_id:11,confirm:true,confirm_target_id:"11"});
    expect(delCat.data.executed).toBe(false);
    // 種類: identifierだけの変化でも中止
    h=await makeHarness();
    h.onFetch=(method,path,count)=>{ if(method==="GET"&&path==="/api/items/101/variations"&&count===2) h.state.items[0].variations[0].identifier="CHANGED"; };
    const delVar=await h.call("delete_variation",{item_id:101,variation_id:1001,confirm:true,confirm_target_id:"101:1001"});
    expect(delVar.data.executed).toBe(false);
    // 画像: 並び順（他画像）の変化でも中止
    h=await makeHarness();
    h.onFetch=(method,path,count)=>{ if(method==="GET"&&path==="/api/items/101/images"&&count===2) h.state.items[0].images.reverse(); };
    const delImg=await h.call("delete_item_image",{item_id:101,image_id:501,confirm:true,confirm_target_id:"101:501"});
    expect(delImg.data.executed).toBe(false);
  });

  it("595 scheduler 31日間隔が永遠に不発火にならない",async()=>{
    vi.useFakeTimers();
    const fake:any={get:async()=>[],post:async()=>({orders:[]})};
    const results:any[]=[];
    const sched=new Scheduler(fake,[{name:"j",task:"low_stock_check",schedule:"interval:744h"}],(r)=>results.push(r));
    sched.start();
    await vi.advanceTimersByTimeAsync(25*24*3600_000); // setTimeout上限超え
    expect(results).toHaveLength(0);
    expect((sched as any).timers.size).toBe(1); // 目標固定で再arm済み
    await vi.advanceTimersByTimeAsync(6*24*3600_000+1000); // 合計31日
    expect(results).toHaveLength(1);
    sched.stop();
  });

  it("596 TtlCacheバイト上限",()=>{
    const c=new TtlCache<string>(60_000,()=>0,500,300);
    c.set("a","x".repeat(100));
    expect(c.get("a")).toBeDefined(); expect(c.stats().bytes).toBeLessThanOrEqual(300);
    c.set("b","y".repeat(100)); // 合計超過で古いaを落とす
    expect(c.stats().size).toBe(1); expect(c.stats().bytes).toBeLessThanOrEqual(300);
    expect(c.get("a")).toBeUndefined();
    c.set("huge","z".repeat(1000)); // 単体上限超は保持しない
    expect(c.get("huge")).toBeUndefined();
    c.clear(); expect(c.stats().bytes).toBe(0);
  });
});
