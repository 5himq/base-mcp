/** v0.0.25 候補225〜230: 需要予測・価格階段・LTV・季節性・売上集中・発送SLA（読み取り/生成のみ、個人情報なし）。 */
import { effectiveStock, stockUnknown, stockAnomalies, hasNegativeStock } from "./stock.js";
import { validNum, quantityOf, orderTotal as orderTotalValue, idKeyOf, idValue, nameKeyOf, firstIdKey , sampleScale, medianSorted, hasVisibleText, dedupeItemsById  , tieCmp  , clampFinite , satAdd , satMul , satSub , meanOf , ratioFinite , ratioOfSums , round2Finite , firstVisibleText , firstIdValue } from "./values.js"; // 判定70
import { jstDateOf, addDaysToDateString, dateDiffDays, dateStringMs, monthKeyOfDateString } from "./dates.js"; // 判定70
import { isCancelled, customerIdentityKeys, pickOrderLines } from "./normalize.js"; // #540
const num=(v:any)=>validNum(v)??0;
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const idKey=(v:any)=>idKeyOf(v)??"";
const round2=round2Finite; // 判定74
const validOrders=(orders:any[])=>orders.filter(o=>!isCancelled(o));
const linesOf=(o:any)=>pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない
const orderTotal=(o:any)=>orderTotalValue(o); // #600 小計で代用しない
const dateOf=(o:any)=>jstDateOf(o.ordered_at)??jstDateOf(o.created_at); // #613 厳密解釈（TZなし=JST・実在しない日付はnull）#720 ordered_at不正時はcreated_atへ倒す

/** 225: 直近と前半の販売速度から向こうhorizonDays日の商品別需要を予測する。 */
export function demandForecastPlan(items:any[],orders:any[],days=90,horizonDays=30,scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #470
  if(!Number.isInteger(days)||days<2)throw new Error("daysは2以上の整数で指定してください（前半・後半に分けて比較します）。"); // #731 判定70
  if(!Number.isInteger(horizonDays)||horizonDays<1)throw new Error("horizon_daysは1以上の整数で指定してください。"); // 判定70
  items=dedupeItemsById(items); // 判定73
  const allValid=validOrders(orders);
  const valid=allValid.filter(o=>dateOf(o)!==null);
  const invalidDate=allValid.length-valid.length;
  const dates=valid.map(o=>dateOf(o)!).sort((a,b)=>(dateStringMs(a)??0)-(dateStringMs(b)??0)); const last= // 判定70 拡張年の辞書順で最終注文日を誤らない
jstDateOf(new Date().toISOString())!; const lastOrder=dates[dates.length-1]??null;
  const recentDays=Math.floor(days/2), earlyDays=days-recentDays;
  const mid=addDaysToDateString(last,-(recentDays-1)); // 判定70
  const recent=new Map<string,number>(),early=new Map<string,number>();
  let quantityUnknownLines=0,nameMatchedLines=0,nameUnmatchedLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; const nameToId=new Map<string,string|null>(); for(const i of items){const n=nameKeyOf(name(i)),ik=firstIdKey(i.id,i.item_id) /* 判定77 */; if(n&&ik!==null)nameToId.set(n,nameToId.has(n)&&nameToId.get(n)!==ik?null:ik) /* 判定63 同一ID重複行は同名複数にしない */;} // #686 判定61 負数量開示
  const periodStart=addDaysToDateString(last,-(days-1)); // 判定70
  const futureOrders=valid.filter(o=>(dateDiffDays(dateOf(o)!,last)??0)>0).length; // #731 判定70
  const outOfPeriodOrders=valid.filter(o=>(dateDiffDays(dateOf(o)!,periodStart)??0)<0).length; // 判定70
  for(const o of valid.filter(o=>(dateDiffDays(dateOf(o)!,periodStart)??-1)>=0&&(dateDiffDays(dateOf(o)!,last)??1)<=0)) for(const it of linesOf(o)){ // 判定70
    if(isCancelled(it))continue;
    const q=quantityOf(it); if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue; // #601
    let k=firstIdKey(it.item_id,it.id); if(k===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)) /* 判定63 空名は次候補へ */.trim(); const mm=ln?nameToId.get(nameKeyOf(ln)):undefined; if(mm){k=mm;nameMatchedLines++;}else{nameUnmatchedLines++;continue;}} // #686
    const m=(dateDiffDays(dateOf(o)!,mid)??-1)>=0?recent:early; // 判定70
    m.set(k,satAdd(m.get(k)??0,q));}
  const rows=items.map(i=>{const k=firstIdKey(i.id,i.item_id) /* 判定77 */; // #486 価格0・価格欠落でも需要予測から除外しない
    const rRaw=(k!==null?recent.get(k):undefined)??0,eRaw=(k!==null?early.get(k):undefined)??0;
    // 判定72 表示用整数と未丸め推定を分け、日次速度・予測・傾向は未丸めから計算する
    const rEst=satMul(rRaw,sc),eEst=satMul(eRaw,sc); // 判定74
    const r=Math.round(rEst),e=Math.round(eEst);
    const daily=((rEst/Math.max(1,recentDays))*2+(eEst/Math.max(1,earlyDays)))/3;
    const forecast=Math.round(satMul(daily,horizonDays)); // 判定74
    const unk=stockUnknown(i); // #605 在庫不明開示
    const anom=stockAnomalies(i); const isAnom=anom.decimal||anom.negative||hasNegativeStock(i);
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),stock:effectiveStock(i),stock_unknown:unk,stock_is_lower_bound:unk,decimal_stock:anom.decimal,negative_stock:anom.negative||hasNegativeStock(i),
      sold_recent_half:r,sold_early_half:e,sold_recent_half_sampled:rRaw,sold_early_half_sampled:eRaw,sample_scale:sc,
      trend:(rEst/Math.max(1,recentDays))>(eEst/Math.max(1,earlyDays))?"増加":(rEst/Math.max(1,recentDays))<(eEst/Math.max(1,earlyDays))?"減少":"横ばい",
      forecast_units_next_period:forecast,
      shortfall_units:isAnom?null:Math.max(0,satSub(forecast,effectiveStock(i)))};}) // 小数・負在庫では不足数を確定しない
    .filter(r=>r.forecast_units_next_period>0||(r.shortfall_units??0)>0)
    .sort((a,b)=>(b.shortfall_units??-1)-(a.shortfall_units??-1)||b.forecast_units_next_period-a.forecast_units_next_period||tieCmp(a,b)); // 判定73
  const unknownStock=rows.filter(r=>r.stock_unknown).length;
  const anomalyRows=rows.filter(r=>r.decimal_stock||r.negative_stock).length;
  return {horizon_days:horizonDays,count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),sample_scale:sc,
    stock_unknown_items:unknownStock,stock_anomaly_items:anomalyRows,invalid_ordered_at_orders:invalidDate,future_orders:futureOrders,out_of_period_orders:outOfPeriodOrders,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,name_matched_lines:nameMatchedLines,name_unmatched_lines:nameUnmatchedLines, // #686 #731
    last_order_date:lastOrder,
    note:"直近を重くした単純予測です。季節性・広告・在庫切れ期間は反映されません。自動発注は行いません。"
      +(unknownStock?`在庫不明${unknownStock}件は既知分の下限在庫での判定です（不足数は多めに出る可能性があります）。`:"")
      +(anomalyRows?`小数・負在庫の商品${anomalyRows}件は不足数を確定せず shortfall_units=null としています。`:"")};
}

/** 226: 既存価格の分布から入門・主力・上位の価格階段と各段の商品数を設計する。 */
export function priceLadderPlan(items:any[]){
  const visible=items.filter(i=>i.visible===true); // #609 visible:"false"等を公開扱いしない
  const prices=visible.map(i=>validNum(i.price)).filter((p):p is number=>p!==null&&p>0).sort((a,b)=>a-b);
  const pct=(p:number)=>prices.length?prices[Math.max(0,Math.ceil(prices.length*p)-1)]:0;
  const round500=(n:number)=>Math.max(500,satMul(Math.ceil(n/500),500)); // 判定74 // 判定65 境界を分位点価格未満へ丸めない（単独価格が上位段へ飛ばない）
  const tiers=[{tier:"入門",up_to_yen:round500(pct(1/3))},{tier:"主力",up_to_yen:round500(pct(2/3))}, // #611 3等分で空段を作りにくくする
    {tier:"上位",up_to_yen:null as number|null}];
  let prev=0; const rows:any[]=[]; const emptyTiers:string[]=[];
  for(const t of tiers){ // #363 境界が単調でない段は統合して出さない
    if(t.up_to_yen!==null&&t.up_to_yen<=prev){emptyTiers.push(t.tier);continue;}
    // #611 段は (prev, up_to]。999.5円のような小数価格も隙間なく入る
    const count=prices.filter(p=>p>prev&&(t.up_to_yen===null||p<=t.up_to_yen)).length;
    if(count===0){emptyTiers.push(t.tier); if(t.up_to_yen)prev=t.up_to_yen; continue;} // #611 空段を出さず開示
    rows.push({...t,from_yen:prev===0?0:prev,from_exclusive:prev!==0,item_count:count,
      share_percent:prices.length?round2(count/prices.length*100):0});
    if(t.up_to_yen)prev=t.up_to_yen; }
  return {visible_items:visible.length,priced_visible_items:prices.length,
    price_missing_or_invalid_visible_items:visible.length-prices.length,
    median_yen:prices.length?medianSorted(prices):0, // 判定70
    tiers:rows,empty_tiers:emptyTiers,
    note:"既存価格分布からの階段案です。visible_itemsは公開商品数、priced_visible_itemsは価格のある公開商品数です。空の段は tiers に入れず empty_tiers に開示します。価格変更・商品作成は行いません。原価はAPIに無いため利益率は含みません。"};
}

/** 227: ハッシュID単位の累計購入額分布からLTV目安と上位集中度を出す（個人特定なし）。 */
export function customerLtvPlan(orders:any[]){
  const by=new Map<string,{orders:number,sales:number,totalMissing:number,negativeOrders:number,negativeSales:number}>();
  let totalMissing=0,negativeOrders=0,negativeSales=0; // #688
  const custKeys=customerIdentityKeys(orders); // 判定63 キャンセル注文も同一顧客の橋渡しに使う（キー自体はnullで集計に入らない） // #962 メールのみ・prehash混在も同一顧客化
  orders.forEach((o,idx)=>{
    const cid=custKeys[idx]; if(!cid)return; // #618
    const c=by.get(cid)??{orders:0,sales:0,totalMissing:0,negativeOrders:0,negativeSales:0}; c.orders++;
    const total=orderTotal(o); // #599/#600 欠落を0円・小計代用にしない
    if(total===null){c.totalMissing++;totalMissing++;}else{c.sales=satAdd(c.sales,total); if(total<0){c.negativeOrders++;c.negativeSales=satAdd(c.negativeSales,total);negativeOrders++;negativeSales=satAdd(negativeSales,total);}} // #688
    by.set(cid,c);});
  const vals=[...by.values()].sort((a,b)=>b.sales-a.sales);
  const knownVals=vals.filter(c=>c.orders>c.totalMissing); // 合計判明注文が1件以上ある顧客
  const total=vals.reduce((sum,c)=>satAdd(sum,c.sales),0);
  // #773 負LTV顧客を集中度の分母へ相殺させない（上位集中度が100%を超えないよう正LTV内での割合にする）
  // 判定58: 平均・中央値も正LTV顧客のみを基準にし、負LTVは分離開示する
  const positiveVals=vals.filter(c=>c.sales>0);
  const positiveTotal=positiveVals.reduce((sum,c)=>satAdd(sum,c.sales),0);
  const negativeLtvSales=vals.filter(c=>c.sales<0).reduce((sum,c)=>satAdd(sum,c.sales),0);
  const topN=(n:number)=>positiveVals.slice(0,n).reduce((sum,c)=>satAdd(sum,c.sales),0);
  const sortedPositive=[...positiveVals].sort((a,b)=>a.sales-b.sales);
  return {customers:vals.length,customers_with_known_sales:knownVals.length,total_sales_yen:total,
    total_missing_orders:totalMissing,negative_total_orders:negativeOrders,negative_total_sales_yen:negativeSales,negative_ltv_customers:vals.filter(c=>c.sales<0).length,negative_ltv_sales_yen:negativeLtvSales,positive_ltv_customers:positiveVals.length,positive_ltv_total_yen:positiveTotal,sales_is_lower_bound:totalMissing>0, // #688
    average_ltv_yen:positiveVals.length?Math.round(meanOf(positiveVals.map(c=>c.sales))):0, /* 判定74 */ // 判定58 正LTV基準
    average_ltv_basis_customers:positiveVals.length,median_ltv_basis_customers:positiveVals.length,
    median_ltv_yen:sortedPositive.length?Math.round(medianSorted(sortedPositive.map(c=>c.sales))):0, // 判定70
    repeat_customers:vals.filter(c=>c.orders>=2).length,repeat_rate_denominator_customers:vals.length,
    unidentified_orders:orders.filter((o,idx)=>!isCancelled(o)&&custKeys[idx]===null).length,
    top10_share_percent:total>0&&positiveTotal>0?round2(ratioOfSums(positiveVals.slice(0,10).map(c=>c.sales),positiveVals.map(c=>c.sales))*100):null, /* 判定74 */ // #737 純合計0以下は定義しない / #773 正LTV内割合で100%超にしない
    note:"ハッシュ化IDのみの集計で個人は特定しません。分母は識別可能な顧客（repeat_rate_denominator_customers）のみで、識別不能な注文（unidentified_orders）は含みません。観測期間外の購入は含みません。自動送信・優遇付与は行いません。"
      +(negativeLtvSales<0?`負LTV顧客は平均・中央値・上位集中度（top10_share_percent）の分母から分離し negative_ltv_* に開示しています（平均・中央値・集中度は正LTV顧客のみが基準です）。`:"")
      +(totalMissing?`合計金額が欠落した注文${totalMissing}件は累計に含めていません（小計では代用しません。累計は既知分の下限です）。`:"")};
}

/** 228: 商品別の月別販売から季節性の強さ（ピーク月・集中度）を出す。 */
export function seasonalItemPlan(items:any[],orders:any[],scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #481
  const byItem=new Map<string,Map<string,number>>(); let invalidDate=0,quantityUnknownLines=0,nameMatchedLines=0,nameUnmatchedLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; const nameToId=new Map<string,string|null>(); for(const i of items){const n=nameKeyOf(name(i)),ik=firstIdKey(i.id,i.item_id) /* 判定77 */; if(n&&ik!==null)nameToId.set(n,nameToId.has(n)&&nameToId.get(n)!==ik?null:ik) /* 判定63 同一ID重複行は同名複数にしない */;} // #686
  for(const o of validOrders(orders)){
    const date=dateOf(o); if(date===null){invalidDate++;continue;} // #613
    const month=monthKeyOfDateString(date).slice(-2); // 判定70 年10000で peak_month を0にしない
    for(const it of linesOf(o)){
      if(isCancelled(it))continue;
      const q=quantityOf(it); if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue;
      let k=firstIdKey(it.item_id,it.id); if(k===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)) /* 判定63 空名は次候補へ */.trim(); const mm=ln?nameToId.get(nameKeyOf(ln)):undefined; if(mm){k=mm;nameMatchedLines++;}else{nameUnmatchedLines++;continue;}} // #686
      const m=byItem.get(k)??new Map();m.set(month,satAdd(m.get(month)??0,q));byItem.set(k,m);}}
  const nameById=new Map<string,string>();
  for(const i of items){const k=firstIdKey(i.id,i.item_id) /* 判定77 */; if(k!==null&&(!nameById.get(k))&&name(i))nameById.set(k,name(i));} // 判定73 空名の先行行で実名を隠さない
  const rows=[...byItem.entries()].map(([id,m])=>{const total=[...m.values()].reduce((a,b)=>satAdd(a,b),0);
      const [peakMonth,peak]=[...m.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]??["",0]; // #736 同点は早い月
      return {item_id:idValue(id),name:nameById.get(id)??"",total_units:Math.round(satMul(total,sc)),total_units_sampled:total,sample_scale:sc,peak_month:peakMonth?Number(peakMonth):null,
        peak_share_percent:total?round2(ratioFinite(peak,total)*100):0,active_months:m.size};})
    // 判定58: 最低件数（3件）は拡大推定後ではなく実件数（標本）で判定する
    .filter(r=>r.total_units_sampled>=3).sort((a,b)=>b.peak_share_percent-a.peak_share_percent||b.total_units_sampled-a.total_units_sampled||tieCmp(a,b)); // 判定73
  return {count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),
    invalid_ordered_at_orders:invalidDate,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,name_matched_lines:nameMatchedLines,name_unmatched_lines:nameUnmatchedLines, // #686
    note:"観測期間が1年に満たない場合、季節性ではなく発売時期の偏りが出ます。最低件数は拡大推定前の実件数で判定します。自動の仕入れ・値下げは行いません。"};
}

/** 229: 商品別売上の集中度（上位依存リスク）を出す。 */
export function revenueConcentrationPlan(items:any[],orders:any[],scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #481
  const sales=new Map<string,number>();
  let priceMissingLines=0,quantityUnknownLines=0,missingIdLines=0,negativePriceLines=0,nameMatchedLines=0,nameUnmatchedLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; // #686 判定61
  const priceMissingItems=new Set<string>();
  // 判定65 名前→ID対応は明細ごとに再構築しない（商品数×明細数の二重走査を避ける）
  const nameToId=new Map<string,string|null>(); for(const i of items){const n=nameKeyOf(name(i)),ik=firstIdKey(i.id,i.item_id) /* 判定77 */; if(n&&ik!==null)nameToId.set(n,nameToId.has(n)&&nameToId.get(n)!==ik?null:ik) /* 判定63 同一ID重複行は同名複数にしない */;}
  for(const o of validOrders(orders))for(const it of linesOf(o)){
    if(isCancelled(it))continue;
    const q=quantityOf(it); if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue; // #601
    let k=firstIdKey(it.item_id,it.id);
    if(k===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)) /* 判定63 空名は次候補へ */.trim(); const mm=ln?nameToId.get(nameKeyOf(ln)):undefined; if(mm){k=mm;nameMatchedLines++;}else{missingIdLines++;nameUnmatchedLines++;continue;}} // #686
    const price=validNum(it.price); const lineTotal=validNum(it.total); // #685 明細合計があれば単価なしでも売上確定
    if(lineTotal!==null&&lineTotal<0){negativePriceLines++;priceMissingItems.add(k);continue;}
    if(price!==null&&price<0&&lineTotal===null){negativePriceLines++;priceMissingItems.add(k);continue;}
    if(price===null&&lineTotal===null){priceMissingLines++;priceMissingItems.add(k);continue;}
    sales.set(k,satAdd(sales.get(k)??0,lineTotal??satMul(price!,q)));}
  const nameById=new Map<string,string>();
  for(const i of items){const k=firstIdKey(i.id,i.item_id) /* 判定77 */; if(k!==null&&(!nameById.get(k))&&name(i))nameById.set(k,name(i));} // 判定73 空名の先行行で実名を隠さない
  // 判定72 合計・集中度は未丸め推定から計算し、表示用 sales_yen だけ整数に丸める
  const rowsEst=[...sales.entries()].map(([id,s])=>({item_id:idValue(id),name:nameById.get(id)??"",sales_yen:clampFinite(Math.round(satMul(s,sc))),sales_yen_sampled:clampFinite(s),sample_scale:sc,_est:satMul(s,sc)})) // 判定73
    .sort((a,b)=>b._est-a._est||tieCmp(a,b)); // 判定73
  const totalEst=rowsEst.reduce((sum,r)=>satAdd(sum,r._est),0);
  const share=(n:number)=>{const m=rowsEst.reduce((a,r)=>Math.max(a,Math.abs(clampFinite(r._est))),0); if(!m)return 0; const st=rowsEst.reduce((sum,r)=>sum+clampFinite(r._est)/m,0); return st?round2(rowsEst.slice(0,n).reduce((sum,r)=>sum+clampFinite(r._est)/m,0)/st*100):0;}; // 判定73 溢れでもNaNにしない
  const rows=rowsEst.map(({_est,...r})=>r);
  return {items_with_sales:rows.length,total_item_sales_yen:clampFinite(Math.round(totalEst)), // 判定73
    price_missing_lines:priceMissingLines,negative_price_lines:negativePriceLines,
    price_missing_items:priceMissingItems.size,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,missing_item_id_lines:missingIdLines,name_matched_lines:nameMatchedLines,name_unmatched_lines:nameUnmatchedLines, // #686
    top1_share_percent:share(1),top3_share_percent:share(3),top10_share_percent:share(10),
    top_items:rowsEst.slice(0,10).map(({_est,...r})=>{const m=rowsEst.reduce((a,x)=>Math.max(a,Math.abs(clampFinite(x._est))),0); const st=m?rowsEst.reduce((sum,x)=>sum+clampFinite(x._est)/m,0):0; return {...r,share_percent:st?round2((clampFinite(_est)/m)/st*100):0};}), // 判定73
    note:"明細価格からの集計で送料・割引は含みません。上位依存が高い場合の品揃え判断は人間が行ってください。"
      +(priceMissingLines?`価格欠落明細${priceMissingLines}件は売上・集中度に含めていません（0円扱いしません）。`:"")};
}

/** 230: 注文から発送までの所要日数分布とSLA超過割合を出す（発送日時がある注文のみ）。 */
export function fulfillmentSlaPlan(orders:any[],slaDays=3){
  if(!Number.isFinite(slaDays)||slaDays<0)throw new Error("sla_daysは0以上の数値で指定してください。"); // #739
  const spans:number[]=[]; const distSpans:number[]=[]; // #691
  let over365=0,negative=0,missingShipped=0,invalidDate=0;
  for(const o of validOrders(orders)){
    const ordered=dateOf(o);
    // #720 先行候補が不正日時でも後続の有効な発送日時へ倒す
    const shippedCandidates=[o.dispatched_at,o.shipped_at,o.delivery?.dispatched_at,o.delivery?.shipped_at,o.detail?.dispatched_at,o.detail?.shipped_at]; // 判定63 #963 の別名を SLA でも読む / 判定73 detail配下も
    const shippedPresent=(v:any)=>v!==null&&v!==undefined&&!(typeof v==="string"&&!hasVisibleText(v)); // 判定68 空白のみは欠落 // 判定76 不可視のみも欠落（不正日時として数えない）
    const shippedRaw=shippedCandidates.find((v:any)=>jstDateOf(v)!==null)??shippedCandidates.find(shippedPresent);
    const shipped=jstDateOf(shippedRaw);
    if(ordered===null){invalidDate++;continue;} // #613
    if(!shippedPresent(shippedRaw)){missingShipped++;continue;}
    if(shipped===null){invalidDate++;continue;}
    const diff=dateDiffDays(shipped,ordered)??NaN; // 判定70 拡張年でもNaN日数を分布へ混ぜない
    // #612 365日超・負日数を黙って除外せず件数開示する
    if(diff<0){negative++;continue;}
    if(diff>365)over365++; else distSpans.push(diff); // #691
    spans.push(diff);}
  spans.sort((a,b)=>a-b); distSpans.sort((a,b)=>a-b);
  const pct=(p:number)=>distSpans.length?distSpans[Math.max(0,Math.ceil(distSpans.length*p)-1)]:null; // #691
  const over=spans.filter(x=>x>slaDays).length;
  return {measured_orders:spans.length,sla_days:slaDays,
    excluded_over_365_days_orders:over365,excluded_negative_days_orders:negative,
    missing_shipped_at_orders:missingShipped,invalid_date_orders:invalidDate,
    median_days:distSpans.length?(distSpans.length%2?distSpans[(distSpans.length-1)/2]:(distSpans[distSpans.length/2-1]+distSpans[distSpans.length/2])/2):null,
    p90_days:pct(0.9),max_days:spans.length?spans[spans.length-1]:null,distribution_orders:distSpans.length, // #691
    over_sla_orders:over,over_sla_percent:spans.length?round2(over/spans.length*100):0,
    note:"発送日時が取得できた注文のみの実測です。取得できない注文は分母に入れていません。365日超はSLA超過率の分母・分子に含め、中央値・p90の分布からは除外して件数を開示しています。負日数は異常として除外しています。発送処理は行いません。"};
}
