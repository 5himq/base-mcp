import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {buildDoctor,selfTestReport} from "../src/practical.js";
import {parseCliArgs} from "../src/cli.js";
import {fulfillmentSlaPlan} from "../src/practical8.js";
describe("v0.0.36 候補331-340",()=>{
 it("332 doctor誤判定是正",()=>{
  expect(buildDoctor({BASE_ACCESS_TOKEN:"x".repeat(20),BASE_API_BASE_URL:"https://example.com"}).ok).toBe(false);
  expect(buildDoctor({BASE_ACCESS_TOKEN:"x".repeat(20),BASE_MCP_WEBHOOK_URL:"https://example.com/hook"}).ok).toBe(false);
  expect(buildDoctor({BASE_ACCESS_TOKEN:"x".repeat(20),BASE_MCP_TOOL_PROFILE:"catalog"},"22.0.0",["--profile","bogus"]).ok).toBe(false);
 });
 it("333 self-test実検査",()=>{const r=selfTestReport("0.0.36");expect(r.ok).toBe(true);expect(r.checks.length).toBeGreaterThan(3);});
 it("336 単発+サーバー系拒否",()=>{expect(()=>parseCliArgs(["--print-config=cursor","--profile=catalog"])).toThrow();expect(()=>parseCliArgs(["--version","--readonly"])).toThrow();});
 it("339 SLAは配送希望日を使わない",()=>{
  const r=fulfillmentSlaPlan([{ordered_at:"2026-12-01T00:00:00Z",status:"dispatched",delivery_date:"2026-12-10",total:100}] as any);
  expect(r.measured_orders).toBe(0);
 });
 it("331/337/340 ソース確認",()=>{
  expect(readFileSync("src/index.ts","utf8")).toContain('process.stdin.on("end"');
  const d=readFileSync("scripts/daily-report.mjs","utf8");expect(d).toContain("unshippable");expect(d).not.toContain('includes("discord")');
 });
});
