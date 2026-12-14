import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
describe("v0.0.44",()=>{
 it("pages unofficial warning and changelog heading",()=>{
  expect(readFileSync("index.html","utf8")).toContain("非公式ツール");
  expect(readFileSync("CHANGELOG.md","utf8").startsWith("# Changelog")).toBe(true);
  expect(readFileSync("docs/tools.md","utf8")).toContain("base://items/{item_id}");
 });
});
import {normalizeOrder} from "../src/normalize.js";
import {maskPersonalInfo} from "../src/masking.js";
describe("v0.0.44 audit A/B",()=>{
 it("normalize bidirectional",()=>{
  const o=normalizeOrder({total_price:"3500",created_at:"2026-12-01",items:[{item_id:1,name:"A",price:100,amount:2}]});
  expect(o.amounts.total).toBe(3500); expect(o.ordered_at).toBe("2026-12-01"); expect(o.lines[0].amount).toBe(2); expect(o.item_count).toBe(2);
  expect(normalizeOrder({order:{unique_key:"k",ordered_at:"2026-12-01"}}).unique_key).toBe("k");
 });
 it("mask flat address keys",()=>{
  const r:any=maskPersonalInfo({shipping_prefecture:"千葉県",orderer_name_kana:"ヤマダ",ship_to_name:"山田"});
  expect(JSON.stringify(r)).not.toContain("千葉県"); expect(JSON.stringify(r)).not.toContain("ヤマダ");
 });
});
