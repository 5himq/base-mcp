/** v0.0.23 候補205〜210: 計画・予測の成果物（全て読み取り/生成のみ、個人情報なし）。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const round2=(n:number)=>Math.round(n*100)/100;
const validOrders=(orders:any[])=>orders.filter(o=>!o.cancelled&&String(o.status??"")!=="cancelled");
const linesOf=(o:any)=>Array.isArray(o.items)?o.items:[];

/** 205: 注文の曜日パターンと未発送量から、向こう7日の運営カレンダー案を作る。 */
export function operationsCalendarPlan(orders:any[],startDate:string,periodDays=90){
  const valid=validOrders(orders); const byDow=new Array(7).fill(0); const cnt=new Array(7).fill(0);
  for(const o of valid){const d=new Date(String(o.ordered_at??o.created_at??""));if(isNaN(d.getTime()))continue;
    const dow=(new Date(d.getTime()+9*3600000).getUTCDay()+6)%7; byDow[dow]+=num(o.total??o.total_price); cnt[dow]++;}
  const weeks=Math.max(1,periodDays/7);
  const dowOccurrences=new Array(7).fill(0); // #295 曜日ごとの出現回数で割る
  { const end=new Date(startDate+"T00:00:00Z"); for(let k=0;k<periodDays;k++){const d=new Date(end.getTime()-k*86400000); dowOccurrences[(d.getUTCDay()+6)%7]++;} }
  const dowNames=["月","火","水","木","金","土","日"];
  const days:any[]=[]; const base=new Date(startDate+"T00:00:00Z");
  for(let k=0;k<7;k++){const d=new Date(base.getTime()+k*86400000);const dow=(d.getUTCDay()+6)%7;
    days.push({date:d.toISOString().slice(0,10),weekday:dowNames[dow],
      expected_orders:round2(cnt[dow]/Math.max(1,dowOccurrences[dow])),expected_sales_yen:Math.round(byDow[dow]/Math.max(1,dowOccurrences[dow])),
      focus:cnt[dow]/Math.max(1,dowOccurrences[dow])>=3?"発送・在庫確認を厚めに":cnt[dow]/Math.max(1,dowOccurrences[dow])>=1?"通常運営":"商品整備・記事作成に充てる候補"});}
  return {days,note:"過去注文の曜日平均からの目安です。祝日・キャンペーンは考慮しません。予定の自動登録は行いません。"};
}

/** 206: 同時購入の共起から、セット販売候補ペアを抽出する（作成はしない）。 */
export function bundleCandidatePlan(orders:any[],minCount=2){
  const pair=new Map<string,any>(); const single=new Map<string,number>();
  const withLines=validOrders(orders).filter(o=>linesOf(o).some((it:any)=>it.status!=="cancelled"&&num(it.quantity??it.count??1)>0)); // #299 母集団統一
  for(const o of withLines){
    const ids:string[]=[...new Set<string>(linesOf(o).filter((it:any)=>it.status!=="cancelled"&&num(it.quantity??it.count??1)>0).map((it:any)=>String(it.item_id??it.id??it.name??"")).filter(Boolean))].sort();
    for(const id of ids)single.set(id,(single.get(id)??0)+1);
    for(let a=0;a<ids.length;a++)for(let b=a+1;b<ids.length;b++){
      const k=ids[a]+"|"+ids[b]; const cur=pair.get(k)??{item_ids:[ids[a],ids[b]],co_orders:0};
      cur.co_orders++; pair.set(k,cur);}}
  const totalOrders=Math.max(1,withLines.length); // #299
  const rows=[...pair.values()].filter(r=>r.co_orders>=minCount).map(r=>({...r,
    lift:round2(r.co_orders*totalOrders/Math.max(1,(single.get(r.item_ids[0])??1)*(single.get(r.item_ids[1])??1))), // #295 真のリフト値
    co_rate:round2(r.co_orders/Math.max(1,Math.min(single.get(r.item_ids[0])??1,single.get(r.item_ids[1])??1)))}))
    .sort((a,b)=>b.co_orders-a.co_orders);
  return {count:rows.length,shown:Math.min(rows.length,30),pairs:rows.slice(0,30),note:"明細が取得できた注文の共起です。セット商品の自動作成・価格設定は行いません。"};
}

/** 207: リピート購入間隔の集計から、次回案内の目安時期を出す（個人特定なし）。 */
export function repeatIntervalPlan(orders:any[]){
  const byCustomer=new Map<string,number[]>();
  for(const o of validOrders(orders)){
    const cid=String(o.customer_id_hash??o.customer_hash??""); if(!cid)continue;
    const t=new Date(String(o.ordered_at??o.created_at??"")).getTime(); if(isNaN(t))continue;
    const arr=byCustomer.get(cid)??[]; arr.push(t); byCustomer.set(cid,arr);}
  const intervals:number[]=[]; let repeaters=0;
  for(const arr of byCustomer.values()){if(arr.length<2)continue;repeaters++;
    arr.sort((a,b)=>a-b); for(let k=1;k<arr.length;k++)intervals.push((arr[k]-arr[k-1])/86400000);}
  intervals.sort((a,b)=>a-b);
  const med=intervals.length?(intervals.length%2?intervals[Math.floor(intervals.length/2)]:(intervals[intervals.length/2-1]+intervals[intervals.length/2])/2):null; // #295 中央値統一
  return {customers_with_hash:byCustomer.size,repeat_customers:repeaters,
    median_interval_days:med===null?null:round2(med),
    suggested_contact_after_days:med===null?null:Math.max(1,Math.round(med*0.8)),
    note:"ハッシュ化IDのみで集計し、個人は特定しません。メール・DMの自動送信は行いません。ハッシュIDが無い注文は対象外です。"};
}

/** 208: 在庫評価額の大きい滞留商品へ、段階値下げスケジュール案を作る（適用しない）。 */
export function markdownClearancePlan(items:any[],orders:any[],days=90){
  const sold=new Map<string,number>();
  for(const o of validOrders(orders))for(const it of linesOf(o)){
    const k=String(it.item_id??it.id??""); if(k)sold.set(k,(sold.get(k)??0)+(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1))));}
  const rows=items.filter(i=>num(i.stock)>0&&num(i.price)>0).map(i=>{
    const q=sold.get(String(i.id))??0; const value=num(i.price)*num(i.stock);
    const coverDays=q>0?Math.round(num(i.stock)/(q/days)):null;
    return {item_id:i.id,name:name(i),price:num(i.price),stock:num(i.stock),inventory_value_yen:value,
      sold_quantity:q,cover_days:coverDays,
      schedule:q===0||(coverDays!==null&&coverDays>180)?[
        {after_days:0,percent:-10,new_price:Math.round(num(i.price)*0.9)},
        {after_days:14,percent:-20,new_price:Math.round(num(i.price)*0.8)},
        {after_days:30,percent:-30,new_price:Math.round(num(i.price)*0.7)}]:[]} ;})
    .filter(r=>r.schedule.length).sort((a,b)=>b.inventory_value_yen-a.inventory_value_yen);
  return {count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),note:"販売速度と在庫評価額からの値下げ案です。価格は変更しません。原価は考慮していないため、利益率は人間が確認してください。"};
}

/** 209: 非公開商品の発売準備チェック（不足項目と準備率）を生成する。 */
export function launchReadinessChecklist(items:any[]){
  const rows=items.filter(i=>!i.visible).map(i=>{
    const checks=[
      {key:"name",ok:name(i).trim().length>=3,label:"商品名（3文字以上）"},
      {key:"price",ok:num(i.price)>0,label:"価格設定"},
      {key:"stock",ok:num(i.stock)>0,label:"在庫1以上"},
      {key:"detail",ok:String(i.detail??i.description??"").trim().length>=50,label:"説明文50文字以上"},
      {key:"identifier",ok:String(i.identifier??"").trim().length>0,label:"商品コード"},
      {key:"image",ok:Boolean(i.image_url??i.img_url??(Array.isArray(i.images)&&i.images.length)),label:"画像"}];
    const done=checks.filter(c=>c.ok).length;
    return {item_id:i.id,name:name(i),readiness_percent:Math.round(done/checks.length*100),
      missing:checks.filter(c=>!c.ok).map(c=>c.label)};})
    .sort((a,b)=>b.readiness_percent-a.readiness_percent);
  return {count:rows.length,shown:Math.min(rows.length,50),items:rows.slice(0,50),note:"非公開商品の準備状況です。自動公開は行いません。"};
}

/** 210: 未発送量と1日の発送能力から、完了見込み日を予測する。 */
export function shippingCapacityPlan(orders:any[],capacityPerDay:number,startDate:string){
  const pending=validOrders(orders).filter(o=>!o.dispatched);
  const units=pending.reduce((s,o)=>s+Math.max(1,num(o.item_count)||linesOf(o).reduce((a:number,it:any)=>a+(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1))),0)),0);
  const cap=Math.max(1,capacityPerDay);
  const daysNeeded=pending.length?Math.ceil(pending.length/cap):0;
  const base=new Date(startDate+"T00:00:00Z");
  const finish=new Date(base.getTime()+Math.max(0,daysNeeded-1)*86400000);
  return {pending_orders:pending.length,pending_units:units,capacity_per_day:cap,
    days_needed:daysNeeded,finish_date:pending.length?finish.toISOString().slice(0,10):startDate,
    note:"注文件数ベースの単純予測です。休業日・配送会社の締め時刻は考慮しません。発送処理は行いません。"};
}
