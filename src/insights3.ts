/** v0.0.14 候補111〜120: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
export interface OrderLike{status:string;item_count?:number;amounts?:{total?:number;subtotal?:number;shipping_fee?:number}}
const valid=(o:OrderLike[])=>o.filter(x=>x.status!=="cancelled");
const q=(ps:number[],f:number)=>f===.5?(ps.length%2?ps[Math.floor(ps.length/2)]:(ps[ps.length/2-1]+ps[ps.length/2])/2):ps[Math.max(0,Math.ceil(f*ps.length)-1)]; // #303
export function orderValueDistribution(orders:OrderLike[]){
 const ps=valid(orders).map(o=>o.amounts?.total).filter((p):p is number=>typeof p==="number"&&p>=0).sort((a,b)=>a-b);
 if(!ps.length)return{orders:0};
 const bands=[0,1000,3000,5000,10000,30000,Infinity];
 return{orders:ps.length,min:ps[0],p25:q(ps,.25),median:q(ps,.5),p75:q(ps,.75),max:ps[ps.length-1],mean:Math.round(ps.reduce((a,b)=>a+b,0)/ps.length),histogram:bands.slice(0,-1).map((lo,i)=>({min:lo,max:bands[i+1]===Infinity?null:bands[i+1]-1,count:ps.filter(p=>p>=lo&&p<bands[i+1]).length}))};
}
export function shippingFeeAnalysis(orders:OrderLike[]){
 const os=valid(orders).filter(o=>typeof o.amounts?.shipping_fee==="number");
 const fees=os.map(o=>o.amounts!.shipping_fee!);const total=fees.reduce((a,b)=>a+b,0);
 const sales=os.reduce((a,o)=>a+(o.amounts?.total??0),0);
 return{orders:os.length,free_shipping_orders:fees.filter(f=>f===0).length,free_shipping_rate:os.length?+(fees.filter(f=>f===0).length/os.length).toFixed(4):0,total_shipping_fee_yen:total,mean_shipping_fee_yen:os.length?Math.round(total/os.length):0,shipping_fee_share_of_sales:sales?+(total/sales).toFixed(4):0};
}
export function orderItemCountDistribution(orders:OrderLike[]){
 const cs=valid(orders).map(o=>o.item_count).filter((c):c is number=>typeof c==="number"&&c>=0);
 const by:Record<string,number>={"0":0,"1":0,"2":0,"3-5":0,"6+":0};
 for(const c of cs)by[c===0?"0":c===1?"1":c===2?"2":c<=5?"3-5":"6+"]++;
 return{orders:cs.length,total_items:cs.reduce((a,b)=>a+b,0),mean_items:cs.length?+(cs.reduce((a,b)=>a+b,0)/cs.length).toFixed(2):0,multi_item_rate:cs.length?+(cs.filter(c=>c>=2).length/cs.length).toFixed(4):0,by_item_count:by};
}
export function variationImbalance(items:ItemFull[]){
 const rows=items.filter(i=>(i.variations?.length??0)>1).map(i=>{const ss=i.variations!.map(v=>v.stock??0);const total=ss.reduce((a,b)=>a+b,0);const max=Math.max(...ss);
  return{item_id:i.id,item_name:i.name??null,variations:ss.length,total_stock:total,sold_out_variations:ss.filter(s=>s<=0).length,max_share:total?+(max/total).toFixed(4):0};})
  .sort((a,b)=>b.sold_out_variations-a.sold_out_variations||b.max_share-a.max_share);
 return{scanned:items.length,items_with_variations:rows.length,items_with_sold_out_variation:rows.filter(r=>r.sold_out_variations>0).length,items:rows.slice(0,50)};
}
export function stockConcentration(items:ItemFull[]){
 const rows=items.map(i=>{const stock=i.variations?.length?i.variations.reduce((a,v)=>a+(v.stock??0),0):(i.stock??0);return{item_id:i.id,item_name:i.name??null,value:stock*(i.price??0)};}).sort((a,b)=>b.value-a.value);
 const total=rows.reduce((a,r)=>a+r.value,0);const share=(n:number)=>total?+(rows.slice(0,n).reduce((a,r)=>a+r.value,0)/total).toFixed(4):0;
 return{scanned:items.length,total_value_yen:total,top1_share:share(1),top5_share:share(5),top10_share:share(10),note:"販売価格ベースの集中度（原価ではない）",top:rows.slice(0,10)};
}
export function descriptionLengthDistribution(items:ItemFull[]){
 const ls=items.map(i=>(i.detail??i.description??"").trim().length);
 const by={"0":0,"1-49":0,"50-199":0,"200-499":0,"500+":0};
 for(const l of ls)by[l===0?"0":l<50?"1-49":l<200?"50-199":l<500?"200-499":"500+"]++;
 const sorted=[...ls].sort((a,b)=>a-b);
 return{scanned:items.length,median_chars:sorted.length?q(sorted,.5):0,mean_chars:ls.length?Math.round(ls.reduce((a,b)=>a+b,0)/ls.length):0,by_length:by,short_items:items.filter(i=>(i.detail??i.description??"").trim().length<50).slice(0,50).map(i=>({item_id:i.id,item_name:i.name??null,chars:(i.detail??i.description??"").trim().length}))};
}
