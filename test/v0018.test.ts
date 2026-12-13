import {describe,it,expect} from "vitest";
import {buildClientConfig,diffCatalog,pickingList,parseMaxResultChars,capResultText,selfTestReport,buildDoctor} from "../src/practical.js";
import {parseCliArgs} from "../src/cli.js";
import {BaseClient} from "../src/client.js";
import {writeFileSync,mkdtempSync} from "node:fs"; import {tmpdir} from "node:os"; import {join} from "node:path";
describe("v0.18 practical/safety/onboarding",()=>{
 it("token file",()=>{ const d=mkdtempSync(join(tmpdir(),"b-")); const f=join(d,"t"); writeFileSync(f,"  abcdefghij\n");
   process.env.BASE_ACCESS_TOKEN_FILE=f; delete process.env.BASE_ACCESS_TOKEN;
   expect(new BaseClient({fetchFn:fetch}).hasToken()).toBe(true); delete process.env.BASE_ACCESS_TOKEN_FILE;
   expect(buildDoctor({BASE_ACCESS_TOKEN_FILE:f}).findings.map(x=>x.code)).toContain("token_present"); });
 it("config clients",()=>{ for(const c of ["codex","gemini-cli","cline","windsurf"] as const){ const v:any=buildClientConfig(c); expect(v.mcpServers.base.args).toContain("--readonly"); }
   expect(parseCliArgs(["--print-config=codex"]).printConfig).toBe("codex"); expect(parseCliArgs(["--self-test"]).selfTest).toBe(true); });
 it("diff catalog",()=>{ const r=diffCatalog([{id:1,name:"A",price:200,stock:1,visible:true},{id:2,name:"B",price:1,stock:1}], [{id:1,name:"A",price:100,stock:1,visible:true},{id:3,name:"C"}]);
   expect(r.counts).toMatchObject({added:1,removed:1,changed:1}); });
 it("picking list no pii",()=>{ const r=pickingList([{unique_key:"k1",status:"ordered",ordered_at:"2026-12-01",customer:{name:"X"}}],{k1:{items:[{name:"A",quantity:2}]}});
   expect(r.item_totals).toEqual([{item_id:null,name:"A",variation:null,quantity:2}]); expect(JSON.stringify(r)).not.toContain("customer"); });
 it("result cap",()=>{ expect(parseMaxResultChars("5000")).toBe(5000); expect(()=>parseMaxResultChars("10")).toThrow(/1000/); expect(()=>parseMaxResultChars("abc")).toThrow(/整数/);
   const c=capResultText("x".repeat(5000),1000); expect(c.length).toBeLessThanOrEqual(1100); expect(c).toContain("truncated"); });
 it("self test",()=>{ expect(selfTestReport("0.0.19").ok).toBe(true); });
});
