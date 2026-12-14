/** v0.0.16 候補131〜140: 読み取り専用ローカル分析（純粋関数）。 */
import type { ItemFull } from "./insights2.js";
import { effectiveStock, stockUnknown, hasStockValue, stockAnomalies, dedupedVariations } from "./stock.js";
import { validNum, firstValidNum, orderSubtotal, charCount, INVISIBLE_RE, hasVisibleText  , clampFinite , satAdd , satMul , meanOf , ratioOfSums } from "./values.js"; // 判定70/73
import type { OrderLike } from "./insights3.js";
import { isCancelled } from "./normalize.js"; // #540
const rate=(n:number,d:number)=>d?+(n/d).toFixed(4):0;
const stockOf=(i:ItemFull)=>effectiveStock(i); // #416
const validPrice=(v:any):number|null=>validNum(v); // #601
const hasStockVal=(v:any)=>hasStockValue(v); // #598
export function stockLevelDistribution(items:ItemFull[]){
 const by={"0":0,"1-2":0,"3-9":0,"10-49":0,"50+":0};
 let unknown=0,negative=0,totalUnits=0,negativeUnits=0,decimal=0,excluded=0,anomalyPositive=0; // #689 #768
 for(const i of items){const anom=stockAnomalies(i); // 在庫不明でも小数・負の構成要素は異常として数える
  if(stockUnknown(i)){unknown++;if(anom.negative){negative++;negativeUnits=satAdd(negativeUnits,anom.negative_units);}if(anom.decimal)decimal++;continue;} const s=stockOf(i);
  // #768 種類要素の小数・負数は合計で相殺させず分離開示する（両該当は両方へ数え、区分からは1件として除く）
  if(anom.negative){negative++;negativeUnits=satAdd(negativeUnits,anom.negative_units);} // #620 負在庫を0区分に混ぜない
  if(anom.decimal)decimal++; // #689 小数在庫は区分・合計へ混ぜない
  if(anom.decimal||anom.negative){excluded++;if(s>0)anomalyPositive++;continue;}
  totalUnits=satAdd(totalUnits,s); by[s===0?"0":s<=2?"1-2":s<=9?"3-9":s<=49?"10-49":"50+"]++;}
 const known=items.length-unknown-excluded; // #689 #768
 return{scanned:items.length,stock_unknown_items:unknown,decimal_stock_items:decimal,negative_stock_items:negative, /* #689 */ negative_stock_units:negativeUnits,total_units:totalUnits,total_units_is_lower_bound:unknown>0||anomalyPositive>0,out_of_stock_rate:rate(by["0"],known),by_stock_level:by};
}
export function priceEndingAnalysis(items:ItemFull[]){
 const all=items.map(i=>validPrice((i as any).price));
 // 判定64 価格末尾は整数価格のみ対象（199.5円を末尾99に数えない）。小数は excluded.decimal へ分離し分母からも外す
 const ps=all.filter((p):p is number=>p!==null&&p>0&&Number.isInteger(p)); // 判定52 文字列価格を除外しない
 const by:Record<string,number>={}; for(const p of ps){const k=String(p%100).padStart(2,"0");by[k]=(by[k]??0)+1;}
 return{scanned:items.length,priced:ps.length,excluded:{missing_or_invalid:all.filter(p=>p===null).length,zero_or_negative:all.filter(p=>p!==null&&p<=0).length,decimal:all.filter(p=>p!==null&&p>0&&!Number.isInteger(p)).length},ending_00:by["00"]??0,ending_99:by["99"]??0,ending_00_rate:rate(by["00"]??0,ps.length),ending_99_rate:rate(by["99"]??0,ps.length),top_endings:Object.entries(by).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(([ending,count])=>({ending,count,share:rate(count,ps.length)}))}; // 判定70 同数は末尾順で決定的に
}
export function shippingBySubtotalBand(orders:OrderLike[]){
 const all=orders.filter(o=>!isCancelled(o));
 const rowsAll=all.map(o=>({subtotal:orderSubtotal(o),fee:firstValidNum((o as any).amounts?.shipping_fee,(o as any).shipping_fee)})); // #720 amounts側不正時は直下へ倒す
 // #619 負値・小数・欠落を黙って落とさず開示。小数は [lo,next) 帯に含める
 const excluded={missing_or_invalid:rowsAll.filter(r=>r.subtotal===null||r.fee===null).length,
  negative_subtotal:rowsAll.filter(r=>r.subtotal!==null&&r.subtotal<0).length,
  negative_shipping_fee:rowsAll.filter(r=>r.fee!==null&&r.fee<0).length,
  decimal:rowsAll.filter(r=>r.subtotal!==null&&r.subtotal>=0&&!Number.isInteger(r.subtotal)).length};
 const os=rowsAll.filter(r=>r.subtotal!==null&&r.subtotal>=0&&r.fee!==null&&r.fee>=0) as Array<{subtotal:number;fee:number}>;
 const bands=[0,1000,3000,5000,10000,Infinity];
 return{orders:os.length,orders_scanned:all.length,excluded,bands:bands.slice(0,-1).map((lo,idx)=>{const rows=os.filter(r=>r.subtotal>=lo&&r.subtotal<bands[idx+1]);
  return{min_subtotal:lo,max_subtotal:bands[idx+1]===Infinity?null:bands[idx+1]-1,max_subtotal_exclusive:bands[idx+1]===Infinity?null:bands[idx+1],orders:rows.length,free_shipping_rate:rate(rows.filter(r=>r.fee===0).length,rows.length),mean_shipping_fee_yen:rows.length?Math.round(meanOf(rows.map(r=>r.fee))):0 /* 判定74 平均は逐次平均 */};})}; // #611 999.5も[0,1000)
}
export function inventoryByVisibility(items:ItemFull[]){
 // #620 負在庫は各グループの合計から分離（hidden_value_share の符号反転防止）
 const group=(rows:ItemFull[])=>{let units=0,value=0,values:number[]=[],negItems=0,negUnits=0,negValue=0,priceMissingValue=0,decimalItems=0,anomalyPositive=0;
  for(const i of rows){const st=stockOf(i);const price=validPrice((i as any).price);const v=satMul(st,Math.max(0,price??0)); // 判定74
   if(st>0&&(price===null||price<0))priceMissingValue++; // #650 価格欠落で在庫ありは評価額が下限
   // 判定58: 種類要素の小数・負数は相殺させず両方へ分離開示する（[{1.5},{-0.5}] を正常在庫1にしない）
   const anom=stockAnomalies(i);
   if(anom.decimal)decimalItems++; // #722 小数在庫は合計へ混ぜない
   if(anom.negative){negItems++;negUnits=satAdd(negUnits,anom.negative_units);negValue=satAdd(negValue,satMul(anom.negative_units,Math.max(0,price??0)));}
   if(anom.decimal||anom.negative){if(st>0)anomalyPositive++;}
   else{units=satAdd(units,st);value=satAdd(value,v);values.push(v);}} // 判定75 比率用に個別値を保持（飽和合計同士で割らない）
  const unknownCnt=rows.filter(i=>stockUnknown(i)).length;
  return{items:rows.length,units:clampFinite(units),value_yen:clampFinite(value),stock_unknown_items:unknownCnt,decimal_stock_items:decimalItems, // 判定73
   price_missing_value_items:priceMissingValue,value_is_lower_bound:unknownCnt>0||priceMissingValue>0||anomalyPositive>0,
   negative_stock_items:negItems,negative_stock_units:clampFinite(negUnits),negative_stock_value_yen:clampFinite(negValue),_values:values};};
 const vis=items.filter(i=>i.visible===true),hid=items.filter(i=>i.visible===false),unk=items.filter(i=>i.visible!==true&&i.visible!==false);
 const allGroup=group(items); const visGroup=group(vis); const hidGroup=group(hid); const unkGroup=group(unk);
 const strip=({ _values, ...rest }:any)=>rest;
 const unknownStock=items.filter(i=>stockUnknown(i)).length;
 const negativeStock=allGroup.negative_stock_items;
 const priceMissingValue=allGroup.price_missing_value_items; // #650
 const decimalStock=allGroup.decimal_stock_items; // #722
 return{scanned:items.length,visible:strip(visGroup),hidden:strip(hidGroup),unknown:strip(unkGroup),stock_unknown_items:unknownStock,decimal_stock_items:decimalStock,negative_stock_items:negativeStock,price_missing_value_items:priceMissingValue,total_is_lower_bound:allGroup.value_is_lower_bound,hidden_value_share:+ratioOfSums(hidGroup._values,allGroup._values).toFixed(4), // 判定75 飽和域でも非公開比率を保つ
  note:"販売価格ベース（原価ではない）"+(unknownStock?`。在庫不明${unknownStock}件を含むため在庫数・金額は既知分の下限です。`:"")+(priceMissingValue?`価格欠落・負価格で在庫がある商品${priceMissingValue}件の評価額を含まないため金額は下限です。`:"")+(negativeStock?`負在庫${negativeStock}件は合計から分離しています。`:"")};
}
export function variationStockDistribution(items:ItemFull[]){
 const allVars=items.flatMap(i=>Array.isArray(i.variations)?dedupedVariations(i.variations):[]); // 判定68 同一種重複行を二重計上しない // 判定61 非配列variationsを1種類に数えない
 const invalidVariationsItems=items.filter(i=>i.variations!==null&&i.variations!==undefined&&!Array.isArray(i.variations)).length; const vsAll=allVars.filter((v:any)=>hasStockVal(v?.stock)).map((v:any)=>validNum(v.stock)!); const vs=vsAll.filter(x=>x>=0&&Number.isInteger(x)); const negVars=vsAll.filter(x=>x<0); const decVars=vsAll.filter(x=>!Number.isInteger(x)); // #689 判定58 負の小数（-0.5）も decimal に数える // #416 / 判定52 ""も欠落として0と数えない
 const by={"0":0,"1-2":0,"3-9":0,"10-49":0,"50+":0};
 for(const s of vs)by[s===0?"0":s<=2?"1-2":s<=9?"3-9":s<=49?"10-49":"50+"]++;
 return{items_scanned:items.length,invalid_variations_items:invalidVariationsItems,invalid_variation_elements:allVars.filter((v:any)=>!v||typeof v!=="object"||Array.isArray(v)).length,variations:vs.length,total_variations:allVars.length,normal_variations:vs.length,note:"variations/normal_variationsは正常な非負整数在庫の種類数です。負の小数在庫はdecimal_stock_variationsとnegative_stock_variationsの両方に数えるため、区分の合計はtotal_variationsと一致しません。",unknown_stock_variations:allVars.length-vsAll.length,decimal_stock_variations:decVars.length,negative_stock_variations:negVars.length, /* #689 */ negative_stock_units:negVars.reduce((a,b)=>satAdd(a,b),0),total_units:vs.reduce((a,b)=>satAdd(a,b),0),sold_out_rate:rate(by["0"],vs.length),by_stock_level:by}; // #620 // 判定52 不明種類数を開示
}
export function titleKeywordFrequency(items:ItemFull[]){
 const counts=new Map<string,number>();
 for(const i of items){const seen=new Set<string>(((hasVisibleText(i.name)?i.name:(hasVisibleText((i as any).title)?(i as any).title:"")).normalize("NFKC").replace(INVISIBLE_RE,"").toLowerCase().split(/[\s　・/／|｜【】\[\]()（）,、。:：;；.!！?？「」『』"'“”‘’~〜…_&＆+＋=＝<>＜＞*#＃@＠\\^`{}｛｝-]+/).map((s:string)=>s.trim()).filter((s:string)=>charCount(s)>=2))); // #728 判定68 判定69 ゼロ幅ゆれを同一キーワードへ 書記素で数える 全角ゆれ・句読点付き語を同一キーワードへ寄せる
  for(const w of seen)counts.set(w,satAdd(counts.get(w)??0,1));}
 return{scanned:items.length,distinct_keywords:counts.size,top_keywords:[...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,30).map(([keyword,items_with_keyword])=>({keyword,items_with_keyword,share:rate(items_with_keyword,items.length)}))};
}
