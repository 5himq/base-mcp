/** v0.16.0 候補131〜140: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
import type { OrderLike } from "./insights3.js";
const rate=(n:number,d:number)=>d?+(n/d).toFixed(4):0;
const stockOf=(i:ItemFull)=>i.variations?.length?i.variations.reduce((a,v)=>a+(v.stock??0),0):(i.stock??0);
export function stockLevelDistribution(items:ItemFull[]){
 const by={"0":0,"1-2":0,"3-9":0,"10-49":0,"50+":0};
 for(const i of items){const s=stockOf(i);by[s<=0?"0":s<=2?"1-2":s<=9?"3-9":s<=49?"10-49":"50+"]++;}
 return{scanned:items.length,total_units:items.reduce((a,i)=>a+stockOf(i),0),out_of_stock_rate:rate(by["0"],items.length),by_stock_level:by};
}
export function priceEndingAnalysis(items:ItemFull[]){
 const ps=items.map(i=>i.price).filter((p):p is number=>typeof p==="number"&&p>0);
 const by:Record<string,number>={}; for(const p of ps){const k=String(Math.floor(p)%100).padStart(2,"0");by[k]=(by[k]??0)+1;}
 return{scanned:ps.length,ending_00:by["00"]??0,ending_99:by["99"]??0,ending_00_rate:rate(by["00"]??0,ps.length),ending_99_rate:rate(by["99"]??0,ps.length),top_endings:Object.entries(by).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([ending,count])=>({ending,count,share:rate(count,ps.length)}))};
}
export function shippingBySubtotalBand(orders:OrderLike[]){
 const os=orders.filter(o=>o.status!=="cancelled"&&typeof o.amounts?.subtotal==="number"&&typeof o.amounts?.shipping_fee==="number");
 const bands=[0,1000,3000,5000,10000,Infinity];
 return{orders:os.length,bands:bands.slice(0,-1).map((lo,idx)=>{const rows=os.filter(o=>o.amounts!.subtotal!>=lo&&o.amounts!.subtotal!<bands[idx+1]);
  return{min_subtotal:lo,max_subtotal:bands[idx+1]===Infinity?null:bands[idx+1]-1,orders:rows.length,free_shipping_rate:rate(rows.filter(o=>o.amounts!.shipping_fee===0).length,rows.length),mean_shipping_fee_yen:rows.length?Math.round(rows.reduce((a,o)=>a+o.amounts!.shipping_fee!,0)/rows.length):0};})};
}
export function inventoryByVisibility(items:ItemFull[]){
 const group=(rows:ItemFull[])=>({items:rows.length,units:rows.reduce((a,i)=>a+stockOf(i),0),value_yen:rows.reduce((a,i)=>a+stockOf(i)*(i.price??0),0)});
 const vis=items.filter(i=>i.visible===true),hid=items.filter(i=>i.visible===false),unk=items.filter(i=>i.visible!==true&&i.visible!==false);
 const total=group(items).value_yen;
 return{scanned:items.length,visible:group(vis),hidden:group(hid),unknown:group(unk),hidden_value_share:rate(group(hid).value_yen,total),note:"販売価格ベース（原価ではない）"};
}
export function variationStockDistribution(items:ItemFull[]){
 const vs=items.flatMap(i=>(i.variations??[]).map(v=>v.stock??0));
 const by={"0":0,"1-2":0,"3-9":0,"10-49":0,"50+":0};
 for(const s of vs)by[s<=0?"0":s<=2?"1-2":s<=9?"3-9":s<=49?"10-49":"50+"]++;
 return{items_scanned:items.length,variations:vs.length,total_units:vs.reduce((a,b)=>a+b,0),sold_out_rate:rate(by["0"],vs.length),by_stock_level:by};
}
export function titleKeywordFrequency(items:ItemFull[]){
 const counts=new Map<string,number>();
 for(const i of items){const seen=new Set((i.name??"").toLowerCase().split(/[\s　・/／|｜【】\[\]()（）,、:：-]+/).map(s=>s.trim()).filter(s=>s.length>=2));
  for(const w of seen)counts.set(w,(counts.get(w)??0)+1);}
 return{scanned:items.length,distinct_keywords:counts.size,top_keywords:[...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,30).map(([keyword,items_with_keyword])=>({keyword,items_with_keyword,share:rate(items_with_keyword,items.length)}))};
}
