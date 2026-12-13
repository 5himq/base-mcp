/** v0.0.21 候補185〜190: 実用性・安全性・導入容易性（全て読み取りのみ）。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const brief=(i:any)=>({item_id:i.id,name:name(i),price:num(i.price),stock:num(i.stock),visible:i.visible??null,identifier:i.identifier??""});

export function soldOutVisibleItems(items:any[]){
  const eff=(i:any)=>Array.isArray(i.variations)&&i.variations.length?i.variations.reduce((a:number,v:any)=>a+num(v.stock),0):num(i.stock); const rows=items.filter(i=>i.visible&&eff(i)<=0).map(i=>({...brief(i),stock:eff(i)})); // #397
  return {count:rows.length,items:rows.slice(0,50),note:"公開中なのに在庫0の商品です。自動で非公開にはしません。再入荷か非公開化を人間が判断してください。"};
}
export function zeroPriceItems(items:any[]){
  const rows=items.filter(i=>num(i.price)<=0).map(brief).sort((a,b)=>Number(b.visible)-Number(a.visible));
  return {count:rows.length,visible_count:rows.filter(r=>r.visible).length,items:rows.slice(0,50),
    note:"価格0以下の商品です。無料配布が意図的な場合もあるため、自動で価格は付けません。"};
}
export function emptyCategories(categories:any[],items:any[]){
  const used=new Set<string>();
  for(const i of items) for(const c of (Array.isArray(i.categories)?i.categories:[])) used.add(String(c?.id??c));
  const rows=categories.filter(c=>!used.has(String(c.id))).map(c=>({category_id:c.id,name:String(c.name??"")}));
  return {count:rows.length,categories:rows.slice(0,50),checked_items:items.length,
    note:"取得範囲の商品に1件も付いていないカテゴリです。自動削除はしません（取得上限外の商品に付いている可能性を明示）。"};
}
export function variationPriceSpread(items:any[],ratioThreshold=3){
  const rows:any[]=[];
  for(const i of items){const vars=(Array.isArray(i.variations)?i.variations:[]).filter((v:any)=>num(v.price)>0);
    if(vars.length<2)continue;const prices=vars.map((v:any)=>num(v.price));
    const min=Math.min(...prices),max=Math.max(...prices);
    if(max/min>=ratioThreshold)rows.push({item_id:i.id,name:name(i),visible:i.visible??null,min_price:min,max_price:max,
      ratio:Math.round(max/min*100)/100,variation_count:vars.length});}
  rows.sort((a,b)=>b.ratio-a.ratio);
  return {count:rows.length,ratio_threshold:ratioThreshold,items:rows.slice(0,50),
    note:"種類間で価格差が大きい商品です。サイズ差等で正当な場合もあるため、自動修正はしません。"};
}
export function hiddenWithStock(items:any[]){
  const rows=items.filter(i=>!i.visible&&num(i.stock)>0).map(brief)
    .sort((a,b)=>b.stock*b.price-a.stock*a.price);
  return {count:rows.length,total_stock_value:rows.reduce((s,r)=>s+r.stock*r.price,0),items:rows.slice(0,50),
    note:"在庫があるのに非公開の商品です。売り逃しの確認用で、自動公開はしません。"};
}
export function dispatchChecklist(orders:any[]){
  const rows=orders.filter(o=>!o.dispatched&&!o.dispatched_at&&!o.delivery?.dispatched_at&&!o.cancelled&&String(o.status??"")!=="cancelled") // #362
    .sort((a,b)=>String(a.ordered_at??a.created_at??"").localeCompare(String(b.ordered_at??b.created_at??""))) // #362 古い順
    .map(o=>({order_key:o.unique_key??o.id??null,ordered_at:o.ordered_at??o.created_at??null,
      total:num(o.total??o.total_price),item_count:o.item_count??(Array.isArray(o.items)?o.items.reduce((a:number,d:any)=>a+(d.status==="cancelled"?0:Math.max(0,num(d.amount??d.quantity??1))),0):null), // #292
      steps:["明細と在庫を照合","梱包・送り状を作成","dispatch_orderはconfirm_target_idに注文キーを正確に再入力"]}));
  return {count:rows.length,shown:Math.min(rows.length,50),orders:rows.slice(0,50), // #362
    note:"未発送注文の作業チェックリストです。個人情報は含みません。発送処理自体は行いません。"};
}
