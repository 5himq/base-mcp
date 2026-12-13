/** v0.0.13 候補101〜110: 読み取り専用のローカル分析（純粋関数）。 */
export interface ItemFull { id:number; name?:string; price?:number|null; stock?:number; visible?:boolean; detail?:string|null; description?:string|null; images?:unknown[]; img?:string|null; variations?:Array<{stock?:number}> }
const norm=(s:string)=>s.toLowerCase().replace(/[\s　\-_・]/g,"");
export function itemDataQuality(items:ItemFull[]){
  const issues=items.map(i=>{const p:string[]=[];
    if(!i.name?.trim())p.push("name_missing");
    if(i.price==null||i.price<=0)p.push("price_missing_or_zero");
    if(!(i.detail??i.description)?.trim())p.push("description_missing");
    if(!i.images?.length&&!i.img)p.push("image_missing");
    if(i.visible&&(i.stock??0)<=0)p.push("visible_but_out_of_stock");
    return {item_id:i.id,item_name:i.name??null,problems:p};}).filter(x=>x.problems.length);
  const by:Record<string,number>={}; for(const x of issues)for(const p of x.problems)by[p]=(by[p]??0)+1;
  return {scanned:items.length,items_with_problems:issues.length,by_problem:by,issues:issues.slice(0,100)};
}
export function inventoryValuation(items:ItemFull[]){
  let units=0,value=0; const rows=items.map(i=>{const stock=i.variations?.length?i.variations.reduce((a,v)=>a+(v.stock??0),0):(i.stock??0);
    const v=stock*(i.price??0); units+=stock; value+=v; return {item_id:i.id,item_name:i.name??null,stock,price:i.price??null,value:v};})
    .sort((a,b)=>b.value-a.value);
  return {scanned:items.length,total_units:units,total_value_yen:value,note:"販売価格ベース（原価ではない）",top:rows.slice(0,50)};
}
export function duplicateItems(items:ItemFull[]){
  const m=new Map<string,ItemFull[]>(); for(const i of items){if(!i.name)continue;const k=norm(i.name);m.set(k,[...(m.get(k)??[]),i]);}
  const groups=[...m.values()].filter(g=>g.length>1).map(g=>({name:g[0].name,items:g.map(i=>({item_id:i.id,price:i.price??null,stock:i.stock??null,visible:i.visible??null}))}));
  return {scanned:items.length,duplicate_groups:groups.length,groups:groups.slice(0,100)};
}
export function priceDistribution(items:ItemFull[]){
  const ps=items.map(i=>i.price).filter((p):p is number=>typeof p==="number"&&p>0).sort((a,b)=>a-b);
  if(!ps.length)return {scanned:items.length,priced:0};
  const q=(f:number)=>f===.5?(ps.length%2?ps[Math.floor(ps.length/2)]:(ps[ps.length/2-1]+ps[ps.length/2])/2):ps[Math.max(0,Math.ceil(f*ps.length)-1)]; // #303
  const bands=[0,1000,3000,5000,10000,30000,Infinity]; const hist=bands.slice(0,-1).map((lo,idx)=>({min:lo,max:bands[idx+1]===Infinity?null:bands[idx+1]-1,count:ps.filter(p=>p>=lo&&p<bands[idx+1]).length}));
  return {scanned:items.length,priced:ps.length,min:ps[0],p25:q(.25),median:q(.5),p75:q(.75),max:ps[ps.length-1],mean:Math.round(ps.reduce((a,b)=>a+b,0)/ps.length),histogram:hist};
}
export function fulfillmentAging(orders:Array<{unique_key:string;status:string;ordered_at:string;delivery?:{dispatched_at?:string|null}}>,now=new Date()){
  const buckets={"0-1d":0,"2-3d":0,"4-7d":0,"8d+":0}; const oldest:Array<{unique_key:string;age_days:number;status:string}>=[];
  for(const o of orders){ const oo=o as any; if(o.status==="cancelled"||o.status==="dispatched"||oo.dispatched||oo.dispatched_at||o.delivery?.dispatched_at)continue; // #300
    const age=Math.floor((now.getTime()-new Date(o.ordered_at).getTime())/86400000); if(Number.isNaN(age))continue;
    if(age<=1)buckets["0-1d"]++; else if(age<=3)buckets["2-3d"]++; else if(age<=7)buckets["4-7d"]++; else buckets["8d+"]++;
    oldest.push({unique_key:o.unique_key,age_days:age,status:o.status}); }
  oldest.sort((a,b)=>b.age_days-a.age_days);
  return {undispatched:oldest.length,buckets,oldest:oldest.slice(0,50)};
}
export function searchItemsLocal(items:ItemFull[],query:string){
  const q=norm(query); if(!q) return {query,scanned:items.length,hits:0,items:[],note:"検索語が空白・記号のみのため0件です。"}; const hits=items.filter(i=>norm(`${i.name??""} ${i.detail??i.description??""}`).includes(q))
    .map(i=>({item_id:i.id,item_name:i.name??null,price:i.price??null,stock:i.stock??null,visible:i.visible??null}));
  return {query,scanned:items.length,hits:hits.length,items:hits.slice(0,100)};
}
