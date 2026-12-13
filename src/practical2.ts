import { csvCell } from "./practical.js";
/** v0.0.19 候補165〜170: 実用性・安全性・導入容易性。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
export function reorderSuggestions(items:any[],orders:any[],days=30,leadDays=7){
  const sold=new Map<string,number>();
  for(const o of orders){ if(o.status==="cancelled")continue;
    for(const d of (o.order_items??o.items??o.details??[])){ if(d.status==="cancelled")continue; const q=num(d.amount??d.quantity??1); if(q<=0)continue; const did=d.item_id??d.id; const k=did!==undefined&&did!==null&&String(did)!==""?"id:"+String(did):(d.name?"name:"+String(d.name):""); if(k)sold.set(k,(sold.get(k)??0)+q); } } // #292 #393
  const rows=items.map(i=>{const s=sold.get("id:"+String(i.id))??(i.id===undefined||i.id===null?sold.get("name:"+name(i)):undefined)??0; const daily=s/Math.max(1,days);const stock=num(i.stock);
    const daysLeft=daily>0?stock/daily:null;const suggested=daily>0?Math.max(0,Math.ceil(daily*leadDays*2-stock)):0;
    return {item_id:i.id,name:name(i),stock,sold_in_period:s,estimated_days_left:daysLeft===null?null:Math.round(daysLeft*10)/10,suggested_reorder_qty:suggested};})
    .filter(r=>r.sold_in_period>0&&(r.estimated_days_left??999)<=leadDays*2).sort((a,b)=>(a.estimated_days_left??999)-(b.estimated_days_left??999));
  return {days,lead_days:leadDays,count:rows.length,items:rows.slice(0,50),note:"販売明細が取得できた注文のみで推定します。発注はしません。"};
}
export function slowMovingItems(items:any[],orders:any[],minStock=1){
  const sold=new Set<string>();
  for(const o of orders){ if(o.status==="cancelled")continue;
    for(const d of (o.order_items??o.items??o.details??[])){ if(d.status==="cancelled"||num(d.amount??d.quantity??1)<=0)continue; const did=d.item_id??d.id; if(did!==undefined&&did!==null&&String(did)!=="")sold.add("id:"+String(did)); else if(d.name)sold.add("name:"+String(d.name)); } } // #366 IDがある明細は名前で同名別商品を除外しない
  const rows=items.filter(i=>num(i.stock)>=minStock&&!sold.has("id:"+String(i.id))&&!(i.id===undefined||i.id===null?sold.has("name:"+name(i)):false))
    .map(i=>({item_id:i.id,name:name(i),price:num(i.price),stock:num(i.stock),inventory_value:num(i.price)*num(i.stock),visible:i.visible??null}))
    .sort((a,b)=>b.inventory_value-a.inventory_value);
  return {count:rows.length,total_inventory_value:rows.reduce((s,r)=>s+r.inventory_value,0),items:rows.slice(0,50),note:"対象期間に販売明細が確認できなかった在庫商品です。値下げ・削除はしません。"};
}
export function exportOrdersMasked(orders:any[],format="json"){
  const rows=orders.map(o=>({unique_key:o.unique_key??null,ordered_at:o.ordered_at??o.created_at??null,status:o.status??null,
    total:num(o.total??o.total_amount),shipping_fee:num(o.shipping_fee),item_count:o.item_count??(o.order_items??o.items??[]).reduce((a:number,d:any)=>a+(d.status==="cancelled"?0:Math.max(0,num(d.amount??d.quantity??1))),0)})); // #292
  if(format==="csv"){const head=["unique_key","ordered_at","status","total","shipping_fee","item_count"];
    return {format,count:rows.length,csv:[head,...rows.map(r=>head.map(h=>(r as any)[h]))].map(r=>r.map(csvCell).join(",")).join("\n"),personal_info_included:false};}
  return {format,count:rows.length,orders:rows,personal_info_included:false};
}
export function bulkPriceAdjustPreview(items:any[],percent:number,roundTo=10,maxChangeYen=100000){
  if(Math.abs(percent)>50) throw new Error("percentは-50〜50の範囲で指定してください（一括誤操作防止）。");
  const rows=items.map(i=>{const before=num(i.price);const raw=before*(1+percent/100);
    const after=Math.max(0,Math.round(raw/Math.max(1,roundTo))*Math.max(1,roundTo));
    return {item_id:i.id,name:name(i),before,after,change:after-before};})
    .filter(r=>Math.abs(r.change)<=maxChangeYen);
  return {percent,round_to:roundTo,count:rows.length,excluded_over_cap:items.length-rows.length,items:rows.slice(0,100),
    note:"プレビューのみです。価格は変更しません。適用する場合は商品ごとに確認して update_item を使ってください。"};
}
export function itemHealthCheck(items:any[]){
  const rows=items.map(i=>{const issues:string[]=[];
    if(!name(i))issues.push("商品名なし"); if(num(i.price)<=0)issues.push("価格0以下");
    if(!(i.detail??i.description))issues.push("説明文なし"); else if(String(i.detail??i.description).length<30)issues.push("説明文が短い");
    if(!i.identifier)issues.push("商品コードなし");
    const imgs=i.images??i.image_urls??[]; if(!Array.isArray(imgs)||imgs.length===0)issues.push("画像なし（取得範囲内）");
    if(i.visible&&num(i.stock)<=0)issues.push("公開中だが在庫0");
    return {item_id:i.id,name:name(i),score:Math.max(0,100-issues.length*20),issues};})
    .sort((a,b)=>a.score-b.score);
  return {count:rows.length,average_score:rows.length?Math.round(rows.reduce((s,r)=>s+r.score,0)/rows.length):0,
    items_needing_attention:rows.filter(r=>r.issues.length).slice(0,50),note:"取得できた項目だけの簡易点検です。自動修正はしません。"};
}
export function duplicateVariationNames(items:any[]){
  const rows:any[]=[];
  for(const i of items){const vars=i.variations??[];if(!Array.isArray(vars))continue;
    const seen=new Map<string,number>();for(const v of vars){const k=String(v.name??v.variation_name??"").trim();if(k)seen.set(k,(seen.get(k)??0)+1);}
    const dups=[...seen].filter(([,c])=>c>1).map(([n,c])=>({name:n,count:c}));
    if(dups.length)rows.push({item_id:i.id,name:name(i),duplicates:dups});}
  return {count:rows.length,items:rows.slice(0,50),note:"種類名の重複は注文・在庫管理の取り違え原因になります。自動修正はしません。"};
}
