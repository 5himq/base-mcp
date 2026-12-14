import {describe,it,expect} from "vitest";
import {mkdtempSync,writeFileSync,readFileSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os"; import {join} from "node:path";
import {analyzeSeasonality} from "../src/analysis.js";
import {dispatchChecklist} from "../src/practical4.js";
import {priceLadderPlan} from "../src/practical8.js";
import {catalogBackupManifest} from "../src/practical5.js";
import {slowMovingItems} from "../src/practical2.js";
import {maskPersonalInfo} from "../src/masking.js";
import {maskPiiDeep,scrubPiiText} from "../src/pii.js";
import {defaultAuditLog,verifyAuditChain} from "../src/dangerous.js";
import {classifyWebhookUrl,neutralizeMentions} from "../src/webhook.js";
import {guardOutput} from "../src/injection.js";
describe("v0.0.38 候補361-372",()=>{
 it("361 過去期間の季節見込みが0にならない",()=>{const o=[10000,20000,30000].map((t,i)=>({unique_key:"K"+i,status:"ordered",ordered_at:`2025-0${i+1}-10T00:00:00Z`,amounts:{total:t}})) as any;expect(analyzeSeasonality(o,{from:"2025-01-01",to:"2025-03-31"}).next_month_simple_estimate).toBe(20000);}); // #479
 it("362 発送チェックリスト古い順+shown",()=>{const o=Array.from({length:60},(_,i)=>({unique_key:"K"+i,ordered_at:`2026-01-${String(60-i).padStart(2,"0")}T00:00:00Z`,status:"ordered"})).reverse();const r=dispatchChecklist(o as any);expect(r.count).toBe(60);expect(r.shown).toBe(50);expect(r.orders[0].ordered_at<r.orders[49].ordered_at).toBe(true);});
 it("363 価格階段の逆転段なし",()=>{const r=priceLadderPlan([{price:1000,visible:true},{price:1000,visible:true}]);for(const t of r.tiers)if(t.up_to_yen!==null)expect(t.from_yen).toBeLessThanOrEqual(t.up_to_yen);});
 it("364 目録ハッシュが説明変更を検知",()=>{const a=catalogBackupManifest([{id:1,name:"A",price:100,stock:1,visible:true,detail:"x"}]);const b=catalogBackupManifest([{id:1,name:"A",price:100,stock:1,visible:true,detail:"y"}]);expect(a.root_sha256).not.toBe(b.root_sha256);expect(a.hash_version).toBe(2);});
 it("366 同名別商品を滞留と誤認しない",()=>{const r=slowMovingItems([{id:1,name:"同名",price:100,stock:5},{id:2,name:"同名",price:100,stock:5}],[{status:"ordered",items:[{item_id:1,name:"同名",quantity:1}]}]);expect(r.count).toBe(1);expect(r.items[0].item_id).toBe(2);});
 it("367 マスキング接尾辞・隠し文字・050",()=>{const r:any=maskPersonalInfo({customer:{first_name_kana:"タロウ",company_name:"秘密",city_name:"千代田区",zipcode:"1000001",telephone_number:"09012345678"},["email\u200b"]:"secret@example.com"});const s=JSON.stringify(r);expect(s).not.toContain("タロウ");expect(s).not.toContain("秘密");expect(s).not.toContain("千代田区");expect(s).not.toContain("secret@example.com");expect(scrubPiiText("05012345678")).not.toContain("05012345678");expect(JSON.stringify(maskPiiDeep({customer:{company_name:"秘密"}}))).not.toContain("秘密");});
 it("368 アンカー削除で検証失敗・追記洗浄なし",()=>{const d=mkdtempSync(join(tmpdir(),"audit-"));const p=join(d,"a.log");process.env.BASE_MCP_AUDIT_LOG=p;const e={ts:"2026-01-01T00:00:00Z",tool:"t",group:"delete" as const,target_id:"1",result:"executed" as const};defaultAuditLog(e);defaultAuditLog(e);expect(verifyAuditChain(p).ok).toBe(true);const lines=readFileSync(p,"utf8").trim().split("\n");writeFileSync(p,lines[0]+"\n");unlinkSync(p+".anchor");expect(verifyAuditChain(p).ok).toBe(false);expect(()=>defaultAuditLog(e)).toThrow();delete process.env.BASE_MCP_AUDIT_LOG;});
 it("369 Webhook SlackメンションとURL厳密化",()=>{const s=neutralizeMentions("<@U0123ABC> <!subteam^S0123|@group> @channel");expect(s).not.toContain("<@U");expect(s).not.toContain("<!subteam");expect(s).not.toContain(" @channel");expect(()=>classifyWebhookUrl("https://user:pass@discord.com/api/webhooks/1/x")).toThrow();expect(()=>classifyWebhookUrl("https://discord.com:8443/api/webhooks/1/x")).toThrow();});
 it("370 guard深いネストで落ちない",()=>{let v:any={a:1};for(let i=0;i<20000;i++)v={a:v};expect(()=>guardOutput(v)).not.toThrow();});
 it("371 SIGTERM登録がコメント外",()=>{const s=readFileSync(new URL("../src/index.ts",import.meta.url),"utf8");expect(s).toMatch(/^\s*process\.on\("SIGTERM",shutdown\);/m);});
});
