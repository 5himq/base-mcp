import {describe,it,expect} from "vitest";
import {buildDoctor,buildClientConfig,catalogToCsv,cloneDraftPayload,adjustedStock,parseProtectedItemIds,parseWriteBudget,validateItemCsv} from "../src/practical.js";
import {parseCliArgs} from "../src/cli.js";
describe("v0.17 practical/safety/onboarding",()=>{
 it("doctor flags typo env and quoted token without disclosing",()=>{
  const r=buildDoctor({BASE_ACCESS_TOKEN:'"secret-value"',BASE_MCP_ENABLE_WRIT:"1"},"20.0.0");
  expect(r.ok).toBe(false); expect(JSON.stringify(r)).not.toContain("secret-value");
  expect(r.findings.map(f=>f.code)).toContain("unknown_env");
 });
 it("doctor ok minimal",()=>{expect(buildDoctor({BASE_ACCESS_TOKEN:"1234567890abc"},"22.0.0").ok).toBe(true);});
 it("config generator readonly placeholder",()=>{
  const c:any=buildClientConfig("cursor"); expect(c.mcpServers.base.args).toContain("--readonly");
  expect(c.mcpServers.base.env.BASE_ACCESS_TOKEN).toContain("ここに");
  const v:any=buildClientConfig("vscode"); expect(v.servers.base.type).toBe("stdio");
 });
 it("cli doctor/config/audit",()=>{
  expect(parseCliArgs(["--doctor"]).doctor).toBe(true);
  expect(parseCliArgs(["--print-config=cursor"]).printConfig).toBe("cursor");
  expect(()=>parseCliArgs(["--print-config=unknown"])).toThrow();
  expect(parseCliArgs(["--verify-audit=/tmp/a.log"]).verifyAudit).toBe("/tmp/a.log");
 });
 it("catalog csv escapes formula",()=>{
  const csv=catalogToCsv([{id:1,name:"=cmd",price:100,stock:2,visible:true,categories:[{name:"A"}]}]);
  expect(csv).toContain('"\'=cmd"');
 });
 it("clone draft defaults stock 0 and no identifier",()=>{
  const p:any=cloneDraftPayload({name:"A",price:500,stock:9,identifier:"X",detail:"d"});
  expect(p).toMatchObject({name:"A（コピー）",stock:0,visible:false}); expect(p.identifier).toBeUndefined();
 });
 it("adjust stock guards stale and negative",()=>{
  expect(adjustedStock(10,10,-3)).toBe(7);
  expect(()=>adjustedStock(9,10,-1)).toThrow(/想定と違います/);
  expect(()=>adjustedStock(1,1,-2)).toThrow(/マイナス/);
 });
 it("protected/budget parse",()=>{
  expect([...parseProtectedItemIds("1, 2 2")]).toEqual([1,2]); expect(()=>parseProtectedItemIds("1,x")).toThrow(/不正/);
  expect(parseWriteBudget("20")).toBe(20); expect(parseWriteBudget("0")).toBeNull(); expect(parseWriteBudget(undefined)).toBeNull();
 });
 it("csv validate japanese headers and duplicates",()=>{
  const r=validateItemCsv("商品名,価格,在庫,商品コード\nA,1000,3,X\nB,abc,1,X\n");
  expect(r.valid_rows).toBe(1); expect(r.errors.length).toBeGreaterThanOrEqual(2);
  const ok=validateItemCsv('name,price\n"A, B",1200\n'); expect(ok.ok).toBe(true); expect(ok.drafts[0].name).toBe("A, B");
 });
});
