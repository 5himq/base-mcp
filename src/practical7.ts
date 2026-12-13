/** v0.0.24 候補215〜220: 損益分岐・閾値・品揃え・回転・コホート・作業優先順位（読み取り/生成のみ、個人情報なし）。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const round2=(n:number)=>Math.round(n*100)/100;
const validOrders=(orders:any[])=>orders.filter(o=>!o.cancelled&&String(o.status??"")!=="cancelled");
const linesOf=(o:any)=>Array.isArray(o.items)?o.items:[];
const orderTotal=(o:any)=>num(o.total??o.total_price??o.subtotal);

/** 215: キャンペーン費用に対する損益分岐（必要追加注文数・必要売上増率）。 */
export function campaignRoiPlan(orders:any[],costYen:number,marginPercent=30){
  const valid=validOrders(orders); const sales=valid.reduce((s,o)=>s+orderTotal(o),0);
  const aov=valid.length?sales/valid.length:0; const margin=Math.min(100,Math.max(1,marginPercent))/100;
  const grossPerOrder=aov*margin;
  return {orders:valid.length,sales_yen:sales,average_order_yen:Math.round(aov),cost_yen:costYen,margin_percent:marginPercent,
    break_even_additional_orders:grossPerOrder>0?Math.ceil(costYen/grossPerOrder):null,
    break_even_sales_lift_percent:sales>0?round2(costYen/margin/sales*100):null,
    note:"粗利率は入力前提です。原価データはAPIに無いため実績粗利ではありません。キャンペーンの自動実施は行いません。"};
}

/** 216: 注文小計分布から送料無料ライン候補と、ライン直下注文の割合を出す。 */
export function freeShippingThresholdPlan(orders:any[]){
  const totals=validOrders(orders).map((o:any)=>num(o.subtotal??o.total??o.total_price)).filter(t=>t>0).sort((a,b)=>a-b);
  const pct=(p:number)=>totals.length?totals[Math.max(0,Math.ceil(totals.length*p)-1)]:0;
  const candidates=[0.5,0.7,0.85].map(p=>{const th=Math.max(500,Math.round(pct(p)/500)*500);
    const below=totals.filter(t=>t<th&&t>=th*0.8).length;
    return {threshold_yen:th,orders_at_or_above:totals.filter(t=>t>=th).length,
      orders_just_below_within_20pct:below,just_below_percent:totals.length?round2(below/totals.length*100):0};});
  const seen=new Set<number>();
  return {orders:totals.length,median_yen:totals.length? (totals.length%2?totals[(totals.length-1)/2]:(totals[totals.length/2-1]+totals[totals.length/2])/2):0,candidates:candidates.filter(c=>!seen.has(c.threshold_yen)&&seen.add(c.threshold_yen)),
    note:"小計分布からの候補です。送料設定の変更は行いません。送料負担増は人間が試算してください。"};
}

/** 217: 価格帯×カテゴリの空きセルから品揃えの空白を出す。 */
export function assortmentGapPlan(items:any[]){
  const bands=[{label:"〜999円",min:0,max:999},{label:"1000〜2999円",min:1000,max:2999},
    {label:"3000〜9999円",min:3000,max:9999},{label:"10000円〜",min:10000,max:Infinity}];
  const cats=new Map<string,number[]>();
  for(const i of items.filter(x=>x.visible!==false&&num(x.price)>0)){
    const catNames=Array.isArray(i.categories)&&i.categories.length?i.categories.map((c:any)=>String(c?.name??c?.id??c)):[String(i.category_name??i.category??"未分類")]; // #292 実形状categories配列
    const bi=bands.findIndex(b=>num(i.price)>=b.min&&num(i.price)<=b.max);
    for(const c of catNames){ const arr=cats.get(c)??[0,0,0,0]; if(bi>=0)arr[bi]++; cats.set(c,arr); } }
  const gaps:any[]=[];
  for(const [c,arr] of cats)arr.forEach((n,bi)=>{if(n===0&&arr.reduce((a,b)=>a+b,0)>=3)
    gaps.push({category:c,empty_band:bands[bi].label,category_items:arr.reduce((a,b)=>a+b,0)});});
  return {categories:cats.size,gaps:gaps.slice(0,30),
    note:"公開中商品が3件以上あるカテゴリの空き価格帯です。商品の自動作成は行いません。"};
}

/** 218: 在庫回転日数と、目標回転日数に対する余剰在庫額を出す。 */
export function inventoryTurnoverPlan(items:any[],orders:any[],days=90,targetDays=60){
  const sold=new Map<string,number>();
  for(const o of validOrders(orders))for(const it of linesOf(o)){
    const k=String(it.item_id??it.id??""); if(k)sold.set(k,(sold.get(k)??0)+(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1))));}
  const rows=items.filter(i=>num(i.stock)>0&&num(i.price)>0).map(i=>{
    const q=sold.get(String(i.id))??0; const daily=q/days;
    const turnoverDays=daily>0?Math.round(num(i.stock)/daily):null;
    const excessUnits=daily>0?Math.max(0,Math.round(num(i.stock)-daily*targetDays)):num(i.stock);
    return {item_id:i.id,name:name(i),stock:num(i.stock),sold_quantity:q,turnover_days:turnoverDays,
      excess_units_over_target:excessUnits,excess_value_yen:excessUnits*num(i.price)};})
    .filter(r=>r.excess_value_yen>0).sort((a,b)=>b.excess_value_yen-a.excess_value_yen); const totalCount=rows.length; const totalExcess=rows.reduce((s,r)=>s+r.excess_value_yen,0); const shown=rows.slice(0,30); // #302
  return {target_days:targetDays,count:totalCount,total_excess_value_yen:totalExcess,shown:shown.length,items:shown,
    note:"販売実績からの推定です。在庫の自動削減・処分は行いません。季節商品は人間が除外してください。"};
}

/** 219: 初回購入月コホートごとのリピート率（ハッシュIDのみ）。 */
export function cohortRetentionPlan(orders:any[]){
  const byCustomer=new Map<string,string[]>();
  for(const o of validOrders(orders)){
    const cid=String(o.customer_id_hash??o.customer_hash??""); if(!cid)continue;
    const _dt=new Date(String(o.ordered_at??o.created_at??"")); const d=isNaN(_dt.getTime())?"":new Date(_dt.getTime()+9*3600000).toISOString().slice(0,7);
    if(!/^\d{4}-\d{2}$/.test(d))continue; // #357
    const arr=byCustomer.get(cid)??[]; arr.push(d); byCustomer.set(cid,arr);}
  const cohorts=new Map<string,{customers:number,repeaters:number}>();
  for(const months of byCustomer.values()){months.sort();const first=months[0];
    const c=cohorts.get(first)??{customers:0,repeaters:0}; c.customers++;
    if(months.length>=2)c.repeaters++; cohorts.set(first,c);} // #392
  const rows=[...cohorts.entries()].sort().map(([month,c])=>({cohort_month:month,...c,
    repeat_rate_percent:c.customers?round2(c.repeaters/c.customers*100):0}));
  return {cohorts:rows,note:"ハッシュ化IDのみで集計し個人は特定しません。直近コホートは観測期間が短く低く出ます。自動送信は行いません。"};
}

/** 220: 未発送・在庫僅少・発売準備・データ欠落を1つの優先作業キューに統合する。 */
export function workQueuePlan(items:any[],orders:any[]){
  const queue:any[]=[];
  const pending=validOrders(orders).filter(o=>!o.dispatched);
  if(pending.length)queue.push({priority:1,task:"未発送注文の発送",count:pending.length,reason:"購入者待ちのため最優先"});
  const low=items.filter(i=>i.visible!==false&&num(i.stock)>0&&num(i.stock)<=3);
  if(low.length)queue.push({priority:2,task:"在庫僅少商品の補充確認",count:low.length,
    item_ids:low.slice(0,10).map(i=>i.id),reason:"欠品前に確認"});
  const soldOut=items.filter(i=>i.visible!==false&&num(i.stock)===0);
  if(soldOut.length)queue.push({priority:3,task:"公開中・在庫0商品の扱い判断",count:soldOut.length,
    item_ids:soldOut.slice(0,10).map(i=>i.id),reason:"再入荷か非公開かは人間判断"});
  const ready=items.filter(i=>!i.visible&&num(i.price)>0&&num(i.stock)>0&&name(i).trim().length>=3);
  if(ready.length)queue.push({priority:4,task:"発売準備が進んだ非公開商品の最終確認",count:ready.length,
    item_ids:ready.slice(0,10).map(i=>i.id),reason:"公開判断は人間"});
  const noImage=items.filter(i=>i.visible!==false&&!(i.image_url??i.img_url??(Array.isArray(i.images)&&i.images.length)));
  if(noImage.length)queue.push({priority:5,task:"画像なし公開商品の整備",count:noImage.length,
    item_ids:noImage.slice(0,10).map(i=>i.id),reason:"購入率に直結する欠落"});
  return {queue,note:"優先順位の提示のみです。発送・公開・在庫変更・外部タスク登録は行いません。"};
}
