/** v0.0.14 候補111〜120: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
import { effectiveStock, hasVariationStock, stockUnknown, hasStockValue, stockAnomalies, dedupedVariations } from "./stock.js";
import { validNum, orderTotal, firstValidNum, charCount, medianSorted, meanOf, hasVisibleText  , tieCmp  , clampFinite , satAdd , satMul , ratioOfSums , idValue , firstIdValue } from "./values.js"; // 判定70/73
import { isCancelled } from "./normalize.js"; // #540
export interface OrderLike{status:string;item_count?:number;item_count_unknown_lines?:number;amounts?:{total?:number;subtotal?:number;shipping_fee?:number}}
const valid=(o:OrderLike[])=>o.filter(x=>!isCancelled(x));
const validPrice=(v:any):number|null=>validNum(v); // #601
const descOf=(i:any):string=>hasVisibleText(i?.detail)?i.detail:(hasVisibleText(i?.description)?i.description:""); // 判定52/73 不可視のみは欠落
const hasStockVal=(v:any)=>hasStockValue(v); // #598 空白/非数値/真偽値/配列は不明
const q=(ps:number[],f:number)=>f===.5?medianSorted(ps):ps[Math.max(0,Math.ceil(f*ps.length)-1)]; // #303 判定70
const nameOf=(i:any):string=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 判定63/73 不可視のみは欠落
export function orderValueDistribution(orders:OrderLike[]){
 const all=valid(orders); const totals=all.map(o=>orderTotal(o));
 // #619 負値・欠落を黙って落とさず開示。小数合計は分布に含めた上で件数開示
 const excluded={missing_or_invalid:totals.filter(t=>t===null).length,negative:totals.filter(t=>t!==null&&t<0).length,decimal:totals.filter(t=>t!==null&&t>=0&&!Number.isInteger(t)).length};
 const ps=totals.filter((t):t is number=>t!==null&&t>=0).sort((a,b)=>a-b);
 if(!ps.length)return{orders:0,orders_scanned:all.length,excluded};
 const bands=[0,1000,3000,5000,10000,30000,Infinity];
 return{orders:ps.length,orders_scanned:all.length,excluded,min:ps[0],p25:q(ps,.25),median:q(ps,.5),p75:q(ps,.75),max:ps[ps.length-1],mean:Math.round(meanOf(ps)), // 判定70
  histogram:bands.slice(0,-1).map((lo,i)=>({min:lo,max:bands[i+1]===Infinity?null:bands[i+1]-1,max_exclusive:bands[i+1]===Infinity?null:bands[i+1],count:ps.filter(p=>p>=lo&&p<bands[i+1]).length}))}; // #611 999.5も[0,1000)
}
export function shippingFeeAnalysis(orders:OrderLike[]){
 const all=valid(orders);
 // #651 amounts側が不正値でも直下 shipping_fee へ倒す。送料欠落と合計欠落は独立に数える
 const feeOf=(o:any)=>firstValidNum(o.amounts?.shipping_fee,o.shipping_fee);
 const os=all.filter(o=>feeOf(o)!==null);
 const fees=os.map(o=>feeOf(o)!);
 // 判定58: 負送料・負合計は分離し、平均・無料率・比率は非負の送料／合計のみで計算する
 const basis=os.filter(o=>feeOf(o)!>=0);
 const basisFees=basis.map(o=>feeOf(o)!);
 const total=basisFees.reduce((a,b)=>satAdd(a,b),0);
 const negativeFees=fees.filter(f=>f<0);
 // #544 total欠落注文は売上分母から除外し、除外件数を開示する（0円売上として薄めない）
 const withTotal=basis.filter(o=>{const t=orderTotal(o);return t!==null&&t>=0;});
 const sales=withTotal.reduce((a,o)=>satAdd(a,orderTotal(o)!),0);
 const shippingOfWithTotal=withTotal.reduce((a,o)=>satAdd(a,feeOf(o)!),0);
 // 判定86 合計欠落・負合計の注文の送料は total_shipping_fee_yen に入るが
 // 売上比率の分子・分母には入らない。基準差の件数と金額を開示する
 const salesExcluded=basis.filter(o=>{const t=orderTotal(o);return t===null||t<0;});
 const salesExcludedFeeYen=salesExcluded.reduce((a,o)=>satAdd(a,feeOf(o)!),0);
 const shippingMissing=all.length-os.length; const totalMissingAll=all.filter(o=>orderTotal(o)===null).length;
 const negativeTotalOrders=all.filter(o=>{const t=orderTotal(o);return t!==null&&t<0;});
 return{orders:os.length,orders_scanned:all.length,orders_shipping_fee_missing:shippingMissing,orders_total_missing:shippingMissing,total_missing_orders:totalMissingAll,negative_shipping_fee_orders:negativeFees.length,negative_shipping_fee_yen:negativeFees.reduce((a,b)=>satAdd(a,b),0),negative_total_orders:negativeTotalOrders.length,negative_total_sales_yen:negativeTotalOrders.reduce((a,o)=>satAdd(a,orderTotal(o)!),0),shipping_fee_basis_orders:basis.length,sales_denominator_orders:withTotal.length,sales_total_missing_orders:basis.filter(o=>orderTotal(o)===null).length,shipping_fee_sales_excluded_orders:salesExcluded.length,shipping_fee_sales_excluded_yen:salesExcludedFeeYen,free_shipping_orders:basisFees.filter(f=>f===0).length,free_shipping_rate:basis.length?+(basisFees.filter(f=>f===0).length/basis.length).toFixed(4):0,total_shipping_fee_yen:total,mean_shipping_fee_yen:basis.length?Math.round(meanOf(basisFees)):0,shipping_fee_share_of_sales:sales?+ratioOfSums(withTotal.map(o=>feeOf(o)!),withTotal.map(o=>orderTotal(o)!)).toFixed(4):0 /* 判定74 合計溢れでも比率を保つ */,note:"orders_shipping_fee_missingは送料欠落件数です（orders_total_missingは互換併記で同値）。total_missing_ordersは合計金額欠落件数で、送料欠落とは独立に数えています。amounts.total欠落注文は売上分母（sales_denominator_orders）から除外しています。"+(negativeFees.length?`負送料${negativeFees.length}件は合計・平均・無料率・比率から分離し negative_shipping_fee_* に開示しています（平均等の分母は shipping_fee_basis_orders です）。`:"")+(negativeTotalOrders.length?`負合計${negativeTotalOrders.length}件は売上分母から分離し negative_total_* に開示しています。`:"")+(salesExcluded.length?`合計欠落・負合計の${salesExcluded.length}件の送料${salesExcludedFeeYen}円は total_shipping_fee_yen に含まれますが、売上比率（shipping_fee_share_of_sales）の分子・分母には含まれません（shipping_fee_sales_excluded_* に開示）。`:"")}; // #544 #651
}
export function orderItemCountDistribution(orders:OrderLike[]){
 const all=valid(orders); const counts=all.map(o=>validNum((o as any).item_count));
 // #619 負値・小数・欠落を黙って落とさず、整数の既知分だけで分布を作る
 const excluded={missing_or_invalid:counts.filter(c=>c===null).length,negative:counts.filter(c=>c!==null&&c<0).length,fractional:counts.filter(c=>c!==null&&c>=0&&!Number.isInteger(c)).length};
 const cs=counts.filter((c):c is number=>c!==null&&c>=0&&Number.isInteger(c));
 const by:Record<string,number>={"0":0,"1":0,"2":0,"3-5":0,"6+":0};
 for(const c of cs)by[c===0?"0":c===1?"1":c===2?"2":c<=5?"3-5":"6+"]++;
 // #844 数量不明明細がある注文は既知点数が下限。分布・合計・平均・まとめ買い率は下限として開示する
 const unknownLinesOf=(o:any)=>{const n=validNum(o?.item_count_unknown_lines);return n!==null&&Number.isInteger(n)&&n>0?n:0;};
 // 判定75 数量不明明細数が小数・負数・非数値でも存在を消さず下限として開示する
 const unknownLinesInvalidOf=(o:any)=>{const raw=o?.item_count_unknown_lines;const n=validNum(raw);
  return raw!==null&&raw!==undefined&&!(typeof raw==="string"&&!hasVisibleText(raw))
   &&!(n!==null&&Number.isInteger(n)&&n>=0);};
 const unknownLines=all.reduce((a,o)=>satAdd(a,unknownLinesOf(o)),0);
 const unknownLinesInvalidOrders=all.filter(unknownLinesInvalidOf).length;
 const unknownLineOrders=all.filter(o=>unknownLinesOf(o)>0||unknownLinesInvalidOf(o)).length;
 const lowerBound=unknownLines>0||unknownLinesInvalidOrders>0||excluded.missing_or_invalid>0||excluded.negative>0||excluded.fractional>0;
 return{orders:cs.length,orders_scanned:all.length,excluded,total_items:cs.reduce((a,b)=>satAdd(a,b),0),total_items_is_lower_bound:lowerBound,
  item_count_unknown_lines:unknownLines,item_count_unknown_line_orders:unknownLineOrders,
  mean_items:cs.length?+meanOf(cs).toFixed(2):0 /* 判定74 */,mean_items_is_lower_bound:unknownLines>0||unknownLinesInvalidOrders>0,
  multi_item_rate:cs.length?+(cs.filter(c=>c>=2).length/cs.length).toFixed(4):0,multi_item_rate_is_lower_bound:unknownLines>0||unknownLinesInvalidOrders>0,
  by_item_count:by,by_item_count_is_lower_bound:unknownLines>0||unknownLinesInvalidOrders>0,
  note:(unknownLines?`数量不明明細${unknownLines}件（${unknownLineOrders}注文）を含むため、total_items・mean_items・by_item_count・multi_item_rate は既知分の下限です。`:"")
   +(unknownLinesInvalidOrders?`数量不明明細数が小数・負数・非数値の注文${unknownLinesInvalidOrders}件があるため、total_items・mean_items・by_item_count・multi_item_rate は既知分の下限です。`:"")+((excluded.missing_or_invalid||excluded.negative||excluded.fractional)?`点数が欠落・負数・小数の注文${excluded.missing_or_invalid+excluded.negative+excluded.fractional}件は分布・平均・まとめ買い率の分母から除外しています（既知分のみの値です）。`:"")};
}
export function variationImbalance(items:ItemFull[]){
 const rows=items.filter(i=>hasVariationStock(i)&&dedupedVariations(Array.isArray(i.variations)?i.variations:[]).length>1).map(i=>{ // 判定68 同一種重複行を二重計上しない
  const vars=dedupedVariations(Array.isArray(i.variations)?i.variations:[]);
  const raw=vars.map(v=>validNum((v as any)?.stock));
  const known=raw.filter((x):x is number=>x!==null);
  const unknown=vars.length-known.length;
  // #852 小数・負の種類在庫は通常在庫へ混ぜず分離する。集中度は正常な正の整数在庫が分母
  const negativeVals=known.filter(x=>x<0);
  const normal=known.filter(x=>Number.isInteger(x)&&x>=0);
  const positiveTotal=normal.filter(x=>x>0).reduce((a,b)=>satAdd(a,b),0);
  const negativeUnits=negativeVals.reduce((a,b)=>satAdd(a,b),0);
  const decimalUnits=known.filter(x=>!Number.isInteger(x)).reduce((a,b)=>satAdd(a,b),0);
  const max=normal.length?normal.reduce((a,b)=>Math.max(a,b)):0; // 判定67 spreadのスタック超過防止
  const knownShare=positiveTotal?+ratioOfSums([max],normal.filter(x=>x>0)).toFixed(4):0; // 判定74
  // #852 不明種類がある場合、既知分だけの集中度を全体の集中度と偽らない（max_share は null、前提付き既知分を別開示）
  return{item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,variations:known.length,
   variations_total:vars.length,known_stock_variations:known.length,unknown_stock_variations:unknown, // 判定65 総数と既知数を分けて開示（variationsは互換のため既知数のまま）
   total_stock:known.reduce((a,b)=>satAdd(a,b),0),positive_stock_total:positiveTotal,negative_stock_units:negativeUnits,
   decimal_stock_variations:known.filter(x=>!Number.isInteger(x)).length,decimal_stock_units:decimalUnits,
   stock_unknown:unknown>0,sold_out_variations:normal.filter(x=>x===0).length,
   negative_stock_variations:negativeVals.length,
   max_share:unknown>0?null:knownShare,
   max_share_known_stock_basis:knownShare,
   max_share_basis:unknown>0?"known_stock_only（不明種類を含む全体の集中度は不明のため max_share は null）":"positive_integer_stock（小数・負在庫は分離）",
   _sort_share:knownShare};})
  .sort((a,b)=>b.sold_out_variations-a.sold_out_variations||b._sort_share-a._sort_share||tieCmp(a,b)) // 判定73
  .map(({_sort_share,...r})=>r);
 const excludedUnknown=items.filter(i=>Array.isArray(i.variations)&&dedupedVariations(i.variations).length>1&&!hasVariationStock(i)).length; // #961 非配列variations（文字列等）を種類数に化けさせない // 判定71 同一種の重複行だけで除外件数に入れない
 const invalidVariationsItems=items.filter(i=>(i as any).variations!==null&&(i as any).variations!==undefined&&!Array.isArray((i as any).variations)).length;
 return{scanned:items.length,items_with_variations:rows.length,excluded_unknown_stock_items:excludedUnknown,invalid_variations_items:invalidVariationsItems,items_with_sold_out_variation:rows.filter(r=>r.sold_out_variations>0).length,
  decimal_stock_items:rows.filter(r=>r.decimal_stock_variations>0).length,
  negative_stock_items:rows.filter(r=>r.negative_stock_variations>0).length,
  unknown_stock_items:rows.filter(r=>r.unknown_stock_variations>0).length,
  note:(excludedUnknown?`種類在庫が全て不明な商品${excludedUnknown}件は偏り判定に入れず excluded_unknown_stock_items に開示しています。`:"")+"max_share の分母は正常な正の整数在庫（positive_stock_total）で、小数・負在庫は decimal_stock_* / negative_stock_* へ分離しています。不明種類がある商品は全体の集中度が定まらないため max_share=null とし、既知分だけの値を max_share_known_stock_basis に開示しています。",
  items:rows.slice(0,50)};
}
export function stockConcentration(items:ItemFull[]){
 // #620 負在庫は集中度の分母・上位から分離して開示する
 // 判定58: 種類要素の小数・負数は合計で相殺させず構成要素で分離する（[{1.5},{-0.5}] を正常在庫1にしない）
 const allRows=items.map(i=>{const stock=effectiveStock(i);const price=validPrice((i as any).price);const anom=stockAnomalies(i);return{item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,stock,stock_unknown:stockUnknown(i),price_missing:price===null||price<0,value:satMul(stock,Math.max(0,price??0)),decimal_stock:anom.decimal,negative_stock:anom.negative,negative_units:anom.negative_units,negative_value:satMul(anom.negative_units,Math.max(0,price??0))};}); // #650 #657
 const rows=allRows.filter(r=>!r.decimal_stock&&!r.negative_stock).sort((a,b)=>b.value-a.value||tieCmp(a,b)); // #722 小数・負在庫は分母へ混ぜない 判定73
 const decimalRows=allRows.filter(r=>r.decimal_stock);
 const negativeRows=allRows.filter(r=>r.negative_stock).sort((a,b)=>a.negative_value-b.negative_value||tieCmp(a,b)); // 判定73
 const total=rows.reduce((a,r)=>satAdd(a,r.value),0);const share=(n:number)=>{ // 判定73 溢れ時は最大値で割ってから比率を取る（NaNにしない）
  const m=rows.reduce((a,r)=>Math.max(a,Math.abs(clampFinite(r.value))),0); if(!m)return 0;
  const scaledTotal=rows.reduce((a,r)=>a+clampFinite(r.value)/m,0); return scaledTotal?+(rows.slice(0,n).reduce((a,r)=>a+clampFinite(r.value)/m,0)/scaledTotal).toFixed(4):0;};
 const unknown=allRows.filter(r=>r.stock_unknown).length;
 const priceMissingValue=allRows.filter(r=>r.stock>0&&r.price_missing).length; // #650
 const anomalyPositive=allRows.filter(r=>(r.decimal_stock||r.negative_stock)&&r.stock>0).length; // 分離した正味在庫分だけ合計は下限
 return{scanned:items.length,total_value_yen:clampFinite(total), /* 判定73 */ stock_unknown_items:unknown,decimal_stock_items:decimalRows.length,decimal_stock_rows:decimalRows.slice(0,10),total_is_lower_bound:unknown>0||priceMissingValue>0||anomalyPositive>0,price_missing_value_items:priceMissingValue,price_missing_or_negative_items:allRows.filter(r=>r.price_missing).length, // #722
  negative_stock_items:negativeRows.length,negative_stock_value_yen:clampFinite(negativeRows.reduce((a,r)=>satAdd(a,r.negative_value),0)),negative_stock_rows:negativeRows.slice(0,10),
  top1_share:share(1),top5_share:share(5),top10_share:share(10),
  note:"販売価格ベースの集中度（原価ではない）"+(unknown?`。在庫不明${unknown}件を含むため合計・集中度は既知分の下限ベースです。`:"")+(priceMissingValue?`価格欠落・負価格で在庫がある商品${priceMissingValue}件の評価額を含まないため合計は下限で、集中度も既知分ベースです。`:"")+(negativeRows.length?`負在庫${negativeRows.length}件は分母から分離しています。`:"")+(decimalRows.length?`小数在庫${decimalRows.length}件は分母から分離しています。`:""),top:rows.slice(0,10)}; // #722
}
export function descriptionLengthDistribution(items:ItemFull[]){
 const ls=items.map(i=>charCount(descOf(i).trim())); // 判定52 #727 書記素で数える
 const by={"0":0,"1-49":0,"50-199":0,"200-499":0,"500+":0};
 for(const l of ls)by[l===0?"0":l<50?"1-49":l<200?"50-199":l<500?"200-499":"500+"]++;
 const sorted=[...ls].sort((a,b)=>a-b);
 return{scanned:items.length,median_chars:sorted.length?q(sorted,.5):0,mean_chars:ls.length?Math.round(ls.reduce((a,b)=>satAdd(a,b),0)/ls.length):0,by_length:by,short_items:items.filter(i=>charCount(descOf(i).trim())<50).slice(0,50).map(i=>({item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,chars:charCount(descOf(i).trim())}))}; // #727
}
