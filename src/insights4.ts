/** v0.0.15 候補121〜130: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
import type { OrderLike } from "./insights3.js";
const rate=(n:number,d:number)=>d?+(n/d).toFixed(4):0;
export function orderStatusBreakdown(orders:OrderLike[]){
 const by:Record<string,number>={}; for(const o of orders)by[o.status||"unknown"]=(by[o.status||"unknown"]??0)+1;
 return{orders:orders.length,by_status:Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([status,count])=>({status,count,share:rate(count,orders.length)}))};
}
export function cancellationAnalysis(orders:OrderLike[]){
 const c=orders.filter(o=>o.status==="cancelled"); const amt=(os:OrderLike[])=>os.reduce((a,o)=>a+(o.amounts?.total??0),0);
 return{orders:orders.length,cancelled:c.length,cancellation_rate:rate(c.length,orders.length),cancelled_amount_yen:amt(c),non_cancelled_amount_yen:amt(orders.filter(o=>o.status!=="cancelled"))};
}
export function itemVisibilitySummary(items:ItemFull[]){
 const vis=items.filter(i=>i.visible===true),hid=items.filter(i=>i.visible===false);
 const stock=(i:ItemFull)=>i.variations?.length?i.variations.reduce((a,v)=>a+(v.stock??0),0):(i.stock??0);
 return{scanned:items.length,visible:vis.length,hidden:hid.length,unknown:items.length-vis.length-hid.length,visible_rate:rate(vis.length,items.length),visible_out_of_stock:vis.filter(i=>stock(i)<=0).length,hidden_with_stock:hid.filter(i=>stock(i)>0).length};
}
export function imageCoverage(items:ItemFull[]){
 const counts=items.map(i=>i.images?.length??(i.img?1:0));
 return{scanned:items.length,without_image:counts.filter(c=>c===0).length,coverage_rate:rate(counts.filter(c=>c>0).length,items.length),mean_images:items.length?+(counts.reduce((a,b)=>a+b,0)/items.length).toFixed(2):0,with_3plus:counts.filter(c=>c>=3).length,items_without_image:items.filter((_,idx)=>counts[idx]===0).slice(0,50).map(i=>({item_id:i.id,item_name:i.name??null}))};
}
export function titleLengthDistribution(items:ItemFull[]){
 const ls=items.map(i=>(i.name??"").trim().length); const by={"0":0,"1-9":0,"10-29":0,"30-59":0,"60+":0};
 for(const l of ls)by[l===0?"0":l<10?"1-9":l<30?"10-29":l<60?"30-59":"60+"]++;
 const s=[...ls].sort((a,b)=>a-b);
 return{scanned:items.length,median_chars:s.length?(s.length%2?s[Math.floor(s.length/2)]:(s[s.length/2-1]+s[s.length/2])/2):0,mean_chars:ls.length?Math.round(ls.reduce((a,b)=>a+b,0)/ls.length):0,by_length:by,short_titles:items.filter(i=>(i.name??"").trim().length<10).slice(0,50).map(i=>({item_id:i.id,item_name:i.name??null,chars:(i.name??"").trim().length}))};
}
export function variationCoverage(items:ItemFull[]){
 const withV=items.filter(i=>(i.variations?.length??0)>0);
 return{scanned:items.length,with_variations:withV.length,coverage_rate:rate(withV.length,items.length),total_variations:withV.reduce((a,i)=>a+(i.variations?.length??0),0),mean_variations:withV.length?+(withV.reduce((a,i)=>a+(i.variations?.length??0),0)/withV.length).toFixed(2):0,single_variation_items:withV.filter(i=>i.variations?.length===1).length};
}
