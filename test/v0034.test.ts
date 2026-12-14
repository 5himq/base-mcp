import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { operationsCalendarPlan } from "../src/practical6.js";
import { demandForecastPlan } from "../src/practical8.js";
import { normalizeOrder } from "../src/normalize.js";
import { pickingList, buildDoctor } from "../src/practical.js";
import { parseShopProfiles } from "../src/profiles.js";
import { shopMemoSnapshot } from "../src/snapshot.js";
import { parseCliArgs } from "../src/cli.js";
const server = readFileSync("src/server.ts", "utf8");
describe("v0.0.34 候補319-330", () => {
  it("319 予算予約・__bulkN漏れなし", () => {
    expect(server).toContain("reservedBulkN");
    expect(server).not.toContain("__bulkN =");
    expect(server).toContain("shipping_lines"); // #701 予算換算からは除外
  });
  it("320 adjust_stock再照合はキャッシュバイパス", () => {
    expect(server).toContain("fetchItemRec(args.item_id,true)");
    expect(readFileSync("src/client.ts","utf8")).toContain("noCache");
  });
  it("321 shop_memo snapshotに本文なし", () => {
    const s = JSON.stringify(shopMemoSnapshot("K1", "山田太郎 090-1234-5678"));
    expect(s).not.toContain("山田太郎"); expect(s).not.toContain("090-1234");
  });
  it("322 監査にprofile", () => { expect(server).toContain("profile: pinnedProfile()"); });
  it("324 profilesエラーに値なし", () => {
    expect(() => parseShopProfiles({ BASE_MCP_PROFILES: "main=SECRET_TOKEN_VALUE_123" } as any)).toThrow(/値は表示しません/);
    try { parseShopProfiles({ BASE_MCP_PROFILES: "main=SECRET_TOKEN_VALUE_123" } as any); } catch (e:any) { expect(e.message).not.toContain("SECRET_TOKEN"); }
  });
  it("325 運営カレンダー曜日出現回数", () => {
    const orders = [{ordered_at:"2026-12-07T01:00:00Z",total:100,status:"ordered"},{ordered_at:"2026-12-14T01:00:00Z",total:100,status:"ordered"}];
    const r = operationsCalendarPlan(orders as any, "2026-12-14", 8);
    expect(r.days[0].expected_orders).toBe(1);
  });
  it("326 需要予測 定常販売は横ばい", () => {
    const orders:any[]=[]; const today=new Date(); 
    for(let k=0;k<90;k++){const d=new Date(today.getTime()-k*86400000); orders.push({ordered_at:d.toISOString(),status:"ordered",items:[{item_id:1,quantity:1,status:"ordered"}]});}
    const r=demandForecastPlan([{id:1,name:"x",price:100,stock:0}] as any, orders, 90, 30);
    expect(r.items[0].trend).toBe("横ばい");
  });
  it("327 未発送定義調停", () => {
    expect(normalizeOrder({status:"dispatched",dispatched:false}).dispatched).toBe(true);
    expect(pickingList([{unique_key:"a",status:"ordered",dispatched:true,ordered_at:"2026-01-01"}] as any).order_count).toBe(0);
  });
  it("328 ピッキング合計は種類別", () => {
    const r=pickingList([{unique_key:"a",status:"ordered",ordered_at:"2026-01-01"}] as any,{a:{items:[{item_id:1,name:"T",quantity:2,variation_name:"S"},{item_id:1,name:"T",quantity:3,variation_name:"L"}]}});
    expect(r.item_totals.length).toBe(2);
  });
  it("329 CLI単発モード排他・重複拒否", () => {
    expect(()=>parseCliArgs(["--help","--doctor"])).toThrow(/単発モード/);
    expect(()=>parseCliArgs(["--mock","--mock"])).toThrow(/重複/);
  });
  it("330 doctorが起動不能設定をerror化", () => {
    const r=buildDoctor({BASE_ACCESS_TOKEN:"dummy123456",BASE_MCP_TOOL_PROFILE:"bogus"} as any);
    expect(r.ok).toBe(false);
    const r2=buildDoctor({BASE_ACCESS_TOKEN:"dummy123456",BASE_MCP_WEBHOOK_URL:"noturl"} as any);
    expect(r2.ok).toBe(false);
  });
});
