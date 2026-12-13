/** v0.0.25 候補225〜230: 需要予測・価格階段・LTV・季節性・売上集中・発送SLA（読み取り/生成のみ、個人情報なし）。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const round2=(n:number)=>Math.round(n*100)/100;
const validOrders=(orders:any[])=>orders.filter(o=>!o.cancelled&&String(o.status??"")!=="cancelled");
const linesOf=(o:any)=>Array.isArray(o.items)?o.items:[];
const orderTotal=(o:any)=>num(o.total??o.total_price??o.subtotal);
const jstDateOf=(v:any)=>{const d=new Date(String(v??""));return isNaN(d.getTime())?"":new Date(d.getTime()+9*3600000).toISOString().slice(0,10);}; // #267
const dateOf=(o:any)=>jstDateOf(o.ordered_at??o.created_at);

/** 225: 直近と前半の販売速度から向こうhorizonDays日の商品別需要を予測する。 */
export function demandForecastPlan(items:any[],orders:any[],days=90,horizonDays=30){
  const valid=validOrders(orders).filter(o=>dateOf(o));
  const dates=valid.map(dateOf).sort(); const last=jstDateOf(new Date().toISOString()); const lastOrder=dates[dates.length-1]??null;
  const recentDays=Math.floor(days/2), earlyDays=days-recentDays; const mid=new Date(Date.parse(last)-(recentDays-1)*86400000).toISOString().slice(0,10); // #326 等分（直近recentDays日）
  const recent=new Map<string,number>(),early=new Map<string,number>();
  const periodStart=new Date(Date.parse(last)-(days-1)*86400000).toISOString().slice(0,10); for(const o of valid.filter(o=>dateOf(o)>=periodStart&&dateOf(o)<=last))for(const it of linesOf(o)){const k=String(it.item_id??it.id??"");if(!k)continue;
    const q=(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1))); const m=dateOf(o)>=mid?recent:early;
    m.set(k,(m.get(k)??0)+q);}
  const rows=items.filter(i=>num(i.price)>0).map(i=>{const k=String(i.id);
    const r=recent.get(k)??0,e=early.get(k)??0; const daily=((r/Math.max(1,recentDays))*2+(e/Math.max(1,earlyDays)))/3; // #326 日率で重み付け
    const forecast=Math.round(daily*horizonDays);
    return {item_id:i.id,name:name(i),stock:num(i.stock),sold_recent_half:r,sold_early_half:e,
      trend:(r/Math.max(1,recentDays))>(e/Math.max(1,earlyDays))?"増加":(r/Math.max(1,recentDays))<(e/Math.max(1,earlyDays))?"減少":"横ばい",forecast_units_next_period:forecast,
      shortfall_units:Math.max(0,forecast-num(i.stock))};})
    .filter(r=>r.forecast_units_next_period>0||r.shortfall_units>0)
    .sort((a,b)=>b.shortfall_units-a.shortfall_units||b.forecast_units_next_period-a.forecast_units_next_period);
  return {horizon_days:horizonDays,count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),
    last_order_date:lastOrder,note:"直近を重くした単純予測です。季節性・広告・在庫切れ期間は反映されません。自動発注は行いません。"};
}

/** 226: 既存価格の分布から入門・主力・上位の価格階段と各段の商品数を設計する。 */
export function priceLadderPlan(items:any[]){
  const prices=items.filter(i=>i.visible!==false&&num(i.price)>0).map(i=>num(i.price)).sort((a,b)=>a-b);
  const pct=(p:number)=>prices.length?prices[Math.max(0,Math.ceil(prices.length*p)-1)]:0;
  const round500=(n:number)=>Math.max(500,Math.round(n/500)*500);
  const tiers=[{tier:"入門",up_to_yen:round500(pct(0.25))},{tier:"主力",up_to_yen:round500(pct(0.75))},
    {tier:"上位",up_to_yen:null as number|null}];
  let prev=0; const rows:any[]=[];
  for(const t of tiers){ // #363 境界が単調でない段（from>up_to）は統合して出さない
    if(t.up_to_yen!==null&&t.up_to_yen<=prev) continue;
    const count=prices.filter(p=>p>prev&&(t.up_to_yen===null||p<=t.up_to_yen)).length;
    rows.push({...t,from_yen:prev+1,item_count:count,share_percent:prices.length?round2(count/prices.length*100):0});
    if(t.up_to_yen)prev=t.up_to_yen; }
  return {visible_items:prices.length,median_yen:prices.length? (prices.length%2?prices[(prices.length-1)/2]:(prices[prices.length/2-1]+prices[prices.length/2])/2):0,tiers:rows,
    note:"既存価格分布からの階段案です。価格変更・商品作成は行いません。原価はAPIに無いため利益率は含みません。"};
}

/** 227: ハッシュID単位の累計購入額分布からLTV目安と上位集中度を出す（個人特定なし）。 */
export function customerLtvPlan(orders:any[]){
  const by=new Map<string,{orders:number,sales:number}>();
  for(const o of validOrders(orders)){const cid=String(o.customer_id_hash??o.customer_hash??"");if(!cid)continue;
    const c=by.get(cid)??{orders:0,sales:0};c.orders++;c.sales+=orderTotal(o);by.set(cid,c);}
  const vals=[...by.values()].sort((a,b)=>b.sales-a.sales);
  const total=vals.reduce((s,c)=>s+c.sales,0);
  const topN=(n:number)=>vals.slice(0,n).reduce((s,c)=>s+c.sales,0);
  return {customers:vals.length,total_sales_yen:total,
    average_ltv_yen:vals.length?Math.round(total/vals.length):0,
    median_ltv_yen:vals.length?Math.round(vals.length%2?vals[Math.floor(vals.length/2)].sales:(vals[vals.length/2-1].sales+vals[vals.length/2].sales)/2):0, // #295
    repeat_customers:vals.filter(c=>c.orders>=2).length,
    top10_share_percent:total?round2(topN(10)/total*100):0,
    note:"ハッシュ化IDのみの集計で個人は特定しません。観測期間外の購入は含みません。自動送信・優遇付与は行いません。"};
}

/** 228: 商品別の月別販売から季節性の強さ（ピーク月・集中度）を出す。 */
export function seasonalItemPlan(items:any[],orders:any[]){
  const byItem=new Map<string,Map<string,number>>();
  for(const o of validOrders(orders)){const month=dateOf(o).slice(5,7);if(!/^\d{2}$/.test(month))continue;
    for(const it of linesOf(o)){const k=String(it.item_id??it.id??"");const q=it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1));if(!k||q<=0)continue; // #344
      const m=byItem.get(k)??new Map();m.set(month,(m.get(month)??0)+q);byItem.set(k,m);}}
  const nameById=new Map(items.map(i=>[String(i.id),name(i)]));
  const rows=[...byItem.entries()].map(([id,m])=>{const total=[...m.values()].reduce((a,b)=>a+b,0);
      const [peakMonth,peak]=[...m.entries()].sort((a,b)=>b[1]-a[1])[0]??["",0];
      return {item_id:id,name:nameById.get(id)??"",total_units:total,peak_month:peakMonth?Number(peakMonth):null,
        peak_share_percent:total?round2(peak/total*100):0,active_months:m.size};})
    .filter(r=>r.total_units>=3).sort((a,b)=>b.peak_share_percent-a.peak_share_percent);
  return {count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),
    note:"観測期間が1年に満たない場合、季節性ではなく発売時期の偏りが出ます。自動の仕入れ・値下げは行いません。"};
}

/** 229: 商品別売上の集中度（上位依存リスク）を出す。 */
export function revenueConcentrationPlan(items:any[],orders:any[]){
  const sales=new Map<string,number>();
  for(const o of validOrders(orders))for(const it of linesOf(o)){const k=String(it.item_id??it.id??"");const q=it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1));if(!k||q<=0)continue; // #344
    sales.set(k,(sales.get(k)??0)+num(it.price)*q);}
  const nameById=new Map(items.map(i=>[String(i.id),name(i)]));
  const rows=[...sales.entries()].map(([id,s])=>({item_id:id,name:nameById.get(id)??"",sales_yen:s}))
    .sort((a,b)=>b.sales_yen-a.sales_yen);
  const total=rows.reduce((s,r)=>s+r.sales_yen,0);
  const share=(n:number)=>total?round2(rows.slice(0,n).reduce((s,r)=>s+r.sales_yen,0)/total*100):0;
  return {items_with_sales:rows.length,total_item_sales_yen:total,
    top1_share_percent:share(1),top3_share_percent:share(3),top10_share_percent:share(10),
    top_items:rows.slice(0,10).map(r=>({...r,share_percent:total?round2(r.sales_yen/total*100):0})),
    note:"明細価格からの集計で送料・割引は含みません。上位依存が高い場合の品揃え判断は人間が行ってください。"};
}

/** 230: 注文から発送までの所要日数分布とSLA超過割合を出す（発送日時がある注文のみ）。 */
export function fulfillmentSlaPlan(orders:any[],slaDays=3){
  const spans:number[]=[];
  for(const o of validOrders(orders)){const ordered=dateOf(o);
    const shipped=jstDateOf(o.dispatched_at??o.shipped_at??o.delivery?.dispatched_at);
    if(!ordered||!/^\d{4}-\d{2}-\d{2}$/.test(shipped))continue;
    const diff=Math.round((Date.parse(shipped)-Date.parse(ordered))/86400000);
    if(diff>=0&&diff<=365)spans.push(diff);}
  spans.sort((a,b)=>a-b);
  const pct=(p:number)=>spans.length?spans[Math.max(0,Math.ceil(spans.length*p)-1)]:null;
  const over=spans.filter(s=>s>slaDays).length;
  return {measured_orders:spans.length,sla_days:slaDays,
    median_days:spans.length? (spans.length%2?spans[(spans.length-1)/2]:(spans[spans.length/2-1]+spans[spans.length/2])/2):null,p90_days:pct(0.9),max_days:spans.length?spans[spans.length-1]:null,
    over_sla_orders:over,over_sla_percent:spans.length?round2(over/spans.length*100):0,
    note:"発送日時が取得できた注文のみの実測です。取得できない注文は分母に入れていません。発送処理は行いません。"};
}
