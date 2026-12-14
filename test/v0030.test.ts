import { describe,it,expect } from "vitest";
import { normalizeOrder } from "../src/normalize.js";
import { maskPersonalInfo, hideEmailFields } from "../src/masking.js";
import { parseSchedule, parseScheduleConfig } from "../src/scheduler.js";
import { parseCliArgs } from "../src/cli.js";
import { analyzeSeasonality } from "../src/analysis.js";
describe("v0.0.30 候補275〜288",()=>{
 it("275 正規化で点数・送料・小計、キャンセル明細除外",()=>{const o=normalizeOrder({amounts:{subtotal:3000,shipping_fee:500,total:3500},lines:[{price:1500,amount:2},{price:100,amount:0,status:"cancelled"}]});expect(o.item_count).toBe(2);expect(o.shipping_fee).toBe(500);expect(o.subtotal).toBe(3000);});
 it("276 interval上限・重複名・threshold型",()=>{expect(()=>parseSchedule("interval:100000h")).toThrow();expect(()=>parseScheduleConfig('[{"name":"a","task":"low_stock_check","schedule":"daily:09:00"},{"name":"a","task":"low_stock_check","schedule":"daily:09:00"}]')).toThrow();expect(()=>parseScheduleConfig('[{"name":"a","task":"low_stock_check","schedule":"daily:09:00","threshold":"5"}]')).toThrow();});
 it("277 マスキング表記揺れ・自由文・delivery",()=>{const m:any=hideEmailFields(maskPersonalInfo({email_address:"a@example.com",customerMailAddress:"b@example.com",mobilePhone:"09012345678",delivery:{name:"Yamada"},shop_memo:"call a@example.com"}));expect(m.email_address).toBe("***");expect(m.customerMailAddress).not.toContain("b@");expect(m.mobilePhone).not.toContain("0901234");expect(m.delivery.name).not.toBe("Yamada");expect(m.shop_memo).not.toContain("@");});
 it("283 CLI厳密化",()=>{expect(()=>parseCliArgs(["--profile=","catalog"])).toThrow();expect(()=>parseCliArgs(["--webhook-port=0x1F90","--webhook-receiver"])).toThrow();expect(()=>parseCliArgs(["--profile=a","--profile=b"])).toThrow();expect(()=>parseCliArgs(["--webhook-port=8080"])).toThrow();});
 it("284 翌月見込み欠月0・当月除外",()=>{const r=analyzeSeasonality([{status:"dispatched",ordered_at:"2026-09-10T00:00:00Z",amounts:{total:90000}},{status:"dispatched",ordered_at:"2026-11-10T00:00:00Z",amounts:{total:90000}}] as never,{from:"2026-09-01",to:"2026-11-30"});expect(r.next_month_simple_estimate).toBe(60000);});
});
import { BaseClient } from "../src/client.js";
import { readFileSync } from "node:fs";
describe("候補285〜288",()=>{
 it("285 empty_categoriesは公式パスを使う",()=>{const s=readFileSync("src/server.ts","utf8");expect(s).not.toContain('get("/api/categories")');});
 it("286 clearCache後はinflightに相乗りしない",async()=>{let calls=0;const fetchFn=async()=>{calls++;const n=calls;await new Promise(r=>setTimeout(r,20));return new Response(JSON.stringify([{id:n}]),{status:200});};const c=new BaseClient({token:"t",fetchFn:fetchFn as typeof fetch,minIntervalMs:0,sleepFn:async()=>{}});const p1=c.get("/api/items");await new Promise(r=>setTimeout(r,5));c.clearCache();const p2=c.get("/api/items");expect(await p1).toEqual([{id:1}]);expect(await p2).toEqual([{id:2}]);expect(calls).toBe(2);});
 it("288 接続失敗がエラー率に反映される",async()=>{const c=new BaseClient({token:"t",fetchFn:(async()=>{throw new Error("down");}) as typeof fetch,minIntervalMs:0,maxRetries:0,sleepFn:async()=>{}});await expect(c.get("/api/user")).rejects.toThrow();const m=c.metricsSummary();expect(m.requests).toBe(1);expect(m.errors).toBe(1);expect(m.error_rate).toBe(1);});
});
