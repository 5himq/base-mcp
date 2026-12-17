/** v0.0.15 候補121〜130: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
import { effectiveStock, stockUnknown, hasNegativeStock, stockAnomalies, dedupedVariations } from "./stock.js";
import { imageCount } from "./images.js";
import type { OrderLike } from "./insights3.js";
import { isCancelled, orderStatusKey, orderStatusConflict } from "./normalize.js"; // #540
import { orderTotal, statusKeyOf, charCount, hasVisibleText , satAdd , idValue , firstIdValue } from "./values.js"; // 判定73
const rate=(n:number,d:number)=>d?+(n/d).toFixed(4):0;
const nameOf=(i:any):string=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 判定63/73 不可視のみは欠落
export function orderStatusBreakdown(orders:OrderLike[]){
 const by=new Map<string,number>(); let conflicts=0; for(const o of orders){const k=orderStatusKey(o); by.set(k,satAdd(by.get(k)??0,1)); if(orderStatusConflict(o)||(o as any).status_conflict===true)conflicts++;} // #963 detail.statusも状態別へ // canceled綴り・cancelled:true等をcancelledへ統一 // #717 #732 __proto__・大小空白ゆれ・非文字列 // 判定72 競合開示
 return{orders:orders.length,status_conflict_orders:conflicts,by_status:[...by.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([status,count])=>({status,count,share:rate(count,orders.length)}))};
}
export function cancellationAnalysis(orders:OrderLike[]){
 const c=orders.filter(o=>isCancelled(o)); const nc=orders.filter(o=>!isCancelled(o));
 const amt=(os:OrderLike[])=>os.reduce((a,o)=>satAdd(a,(orderTotal(o)??0)),0); // #599 欠落は0円にせず件数開示
 const missing=(os:OrderLike[])=>os.filter(o=>orderTotal(o)===null).length;
 // #724 負合計を金額へ黙って相殺せず、件数と金額を分離開示する
 const neg=(os:OrderLike[])=>os.filter(o=>{const t=orderTotal(o);return t!==null&&t<0;});
 const negAmt=(os:OrderLike[])=>neg(os).reduce((a,o)=>satAdd(a,orderTotal(o)!),0);
 return{orders:orders.length,cancelled:c.length,cancellation_rate:rate(c.length,orders.length),cancelled_amount_yen:amt(c),cancelled_total_missing_orders:missing(c),cancelled_negative_total_orders:neg(c).length,cancelled_negative_amount_yen:negAmt(c),non_cancelled_amount_yen:amt(nc),non_cancelled_total_missing_orders:missing(nc),non_cancelled_negative_total_orders:neg(nc).length,non_cancelled_negative_amount_yen:negAmt(nc)};
}
export function itemVisibilitySummary(items:ItemFull[]){
 const vis=items.filter(i=>i.visible===true),hid=items.filter(i=>i.visible===false);
 const stock=(i:ItemFull)=>effectiveStock(i); // #416
 const anomaly=(i:ItemFull)=>{const a=stockAnomalies(i);return a.decimal||a.negative||hasNegativeStock(i);}; // 判定61 種類相殺の正味正を通常在庫に数えない
 return{scanned:items.length,visible:vis.length,hidden:hid.length,unknown:items.length-vis.length-hid.length,visible_rate:rate(vis.length,items.length),visible_out_of_stock:vis.filter(i=>stock(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i)).length,visible_negative_stock:vis.filter(i=>hasNegativeStock(i)).length,visible_out_of_stock_or_negative_stock:vis.filter(i=>(stock(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i))||hasNegativeStock(i)).length,visible_decimal_stock:vis.filter(i=>stockAnomalies(i).decimal).length,visible_stock_unknown:vis.filter(i=>stockUnknown(i)).length,hidden_with_stock:hid.filter(i=>stock(i)>0&&!anomaly(i)).length,hidden_stock_anomaly:hid.filter(i=>anomaly(i)).length,hidden_stock_unknown:hid.filter(i=>stockUnknown(i)).length}; // 判定52 在庫不明を売り切れ確定しない
}
export function imageCoverage(items:ItemFull[]){
 const counts=items.map(i=>imageCount(i)); // #488 img形状統一
 return{scanned:items.length,without_image:counts.filter(c=>c===0).length,coverage_rate:rate(counts.filter(c=>c>0).length,items.length),mean_images:items.length?+(counts.reduce((a,b)=>satAdd(a,b),0)/items.length).toFixed(2):0,with_3plus:counts.filter(c=>c>=3).length,items_without_image:items.filter((_,idx)=>counts[idx]===0).slice(0,50).map(i=>({item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 */,item_name:nameOf(i)||null}))};
}
export function titleLengthDistribution(items:ItemFull[]){
 const ls=items.map(i=>charCount(nameOf(i).trim())); const by={"0":0,"1-9":0,"10-29":0,"30-59":0,"60+":0}; // #657 非文字列名は欠落扱い #727 書記素
 for(const l of ls)by[l===0?"0":l<10?"1-9":l<30?"10-29":l<60?"30-59":"60+"]++;
 const s=[...ls].sort((a,b)=>a-b);
 return{scanned:items.length,median_chars:s.length?(s.length%2?s[Math.floor(s.length/2)]:(s[s.length/2-1]+s[s.length/2])/2):0,mean_chars:ls.length?Math.round(ls.reduce((a,b)=>satAdd(a,b),0)/ls.length):0,by_length:by,short_titles:items.filter(i=>charCount(nameOf(i).trim())<10).slice(0,50).map(i=>({item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 */,item_name:nameOf(i)||null,chars:charCount(nameOf(i).trim())}))}; // #727
}
export function variationCoverage(items:ItemFull[]){
 // 判定61 文字列・オブジェクト等の非配列 variations を文字数・キー数で種類数に化けさせない
 const varsOf=(i:ItemFull)=>Array.isArray(i.variations)?dedupedVariations(i.variations).filter((v:any)=>v&&typeof v==="object"&&!Array.isArray(v)):[]; // 判定68 同一種重複行は1種類 // #961 判定63 null・配列要素を種類数に数えない
 const withV=items.filter(i=>varsOf(i).length>0);
 const invalid=items.filter(i=>i.variations!==null&&i.variations!==undefined&&!Array.isArray(i.variations)).length;
 const invalidElements=items.reduce((a,i)=>satAdd(a,(Array.isArray(i.variations)?i.variations.filter((v:any)=>!v||typeof v!=="object"||Array.isArray(v)).length:0)),0);
 return{scanned:items.length,with_variations:withV.length,coverage_rate:rate(withV.length,items.length),total_variations:withV.reduce((a,i)=>satAdd(a,varsOf(i).length),0),mean_variations:withV.length?+(withV.reduce((a,i)=>satAdd(a,varsOf(i).length),0)/withV.length).toFixed(2):0,single_variation_items:withV.filter(i=>varsOf(i).length===1).length,invalid_variations_items:invalid,invalid_variation_elements:invalidElements};
}
