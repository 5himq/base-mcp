import {describe,it,expect} from "vitest";
import {cohortRetentionPlan} from "../src/practical7.js";
import {searchItemsLocal} from "../src/insights2.js";
import {packingSlipsMasked} from "../src/practical5.js";
import {verifyAuditChain} from "../src/dangerous.js";
import {analyzeSeasonality} from "../src/analysis.js";
describe("v0.0.37 候補351-360",()=>{
 it("356 count総数",()=>{const o=Array.from({length:51},(_,i)=>({unique_key:"K"+i,status:"ordered",ordered_at:"2026-12-01"}));const r=packingSlipsMasked(o);expect(r.count).toBe(51);expect(r.shown).toBe(50);});
 it("357 cohort不正日付",()=>{const r:any=cohortRetentionPlan([{customer_id_hash:"a",ordered_at:"invalid"},{customer_id_hash:"a",ordered_at:"2026-01-01T00:00:00Z"}]);expect(JSON.stringify(r)).not.toContain('"cohort_month":""');});
 it("358 古い期間の見込み",()=>{const o=[1,2,3].map(m=>({unique_key:"K"+m,status:"ordered",ordered_at:`2026-0${m}-10T00:00:00Z`,amounts:{total:30000}})) as any;expect(analyzeSeasonality(o,{from:"2026-01-01",to:"2026-03-31"}).next_month_simple_estimate).toBe(30000);}); // #479 対象期間を明示
 it("359 空クエリ",()=>{expect(searchItemsLocal([{id:1,name:"A"}],"\u3000").hits).toBe(0);});
 it("360 監査未存在",()=>{expect(verifyAuditChain("/nonexistent-audit-xyz").ok).toBe(false);});
});
