/** v0.0.13 候補101〜110: 読み取り専用のローカル分析（純粋関数）。 */
import { effectiveStock, stockUnknown, hasNegativeStock, stockAnomalies } from "./stock.js";
import { validNum, statusKeyOf, idKeyOf, INVISIBLE_RE, hasVisibleText, medianSorted, meanOf  , tieCmp  , clampFinite , satAdd , satMul , idValue , firstIdValue } from "./values.js"; // 判定70
import { jstDateOf, parseTimestampMs, jstToday, dateDiffDays } from "./dates.js"; // 判定70
import { hasImage } from "./images.js";
import { isCancelled, undispatchedOrderState, orderStatusKey, uniqueKeyOf } from "./normalize.js"; // #540 #647
export interface ItemFull { id:number; name?:string; price?:number|null; stock?:number; visible?:boolean; detail?:string|null; description?:string|null; images?:unknown[]; img?:string|null; variations?:Array<{stock?:number}> }
const validPrice=(v:any):number|null=>validNum(v); // #601 true/[]等を価格にしない
const descOf=(i:any):string=>hasVisibleText(i?.detail)?i.detail:(hasVisibleText(i?.description)?i.description:""); // 判定52 detail:""フォールバック // 判定72 不可視のみは欠落
const nameOf=(i:any):string=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // #657/#974 非文字列名は欠落扱い・空名はtitleへ // 判定72 不可視のみの名前は欠落としてtitleへ倒す
const norm=(s:string)=>s.normalize("NFKC").replace(INVISIBLE_RE,"").toLowerCase().replace(/[\s　\-_・]/g,""); // 判定69 ゼロ幅ゆれで検索・重複判定を分裂させない
export function itemDataQuality(items:ItemFull[]){
  const issues=items.map(i=>{const p:string[]=[];
    if(!nameOf(i).trim())p.push("name_missing"); // #657
    const _p=validPrice((i as any).price); if(_p===null||_p<=0)p.push("price_missing_or_zero");
    if(!descOf(i).trim())p.push("description_missing"); // 判定52
    if(!hasImage(i))p.push("image_missing"); // #488
    if(i.visible===true&&effectiveStock(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i))p.push("visible_but_out_of_stock"); // #656 負在庫は売り切れに数えない（negative_stockで開示） #609 判定58 種類相殺で合計0も売り切れにしない
    if(stockUnknown(i))p.push("stock_unknown"); // #597
    if(hasNegativeStock(i))p.push("negative_stock"); // #620
    if(stockAnomalies(i).decimal)p.push("decimal_stock"); // 小数在庫も品質問題として開示
    return {item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,problems:p};}).filter(x=>x.problems.length);
  const by:Record<string,number>={}; for(const x of issues)for(const p of x.problems)by[p]=(by[p]??0)+1;
  return {scanned:items.length,items_with_problems:issues.length,by_problem:by,issues:issues.slice(0,100)};
}
export function inventoryValuation(items:ItemFull[]){
  // #620 負在庫・負価格は合計から分離して開示する（符号反転で合計を相殺しない）
  let units=0,value=0,unknown=0,negItems=0,negUnits=0,negValue=0,priceMissing=0,priceMissingValue=0,decimalItems=0,anomalyPositiveItems=0; // #650 #722 #768
  const rows:any[]=[]; const negativeRows:any[]=[]; const decimalRows:any[]=[];
  for(const i of items){const stock=effectiveStock(i); const price=validPrice((i as any).price); const unk=stockUnknown(i); if(unk)unknown++;
    if(price===null||price<0){priceMissing++; if(stock>0)priceMissingValue++;} // #650 在庫ありで価格不明なら評価額は下限
    const v=satMul(stock,Math.max(0,price??0)); // 判定74
    const row={item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,stock,stock_unknown:unk,price,value:v,price_missing:price===null||price<0};
    // #722/#768 小数・負在庫は種類要素で判定し合計へ混ぜず分離開示する
    // （種類 1.5 と -0.5 の相殺で合計1の正常在庫に化けさせない。両方に該当すれば両方へ開示）
    const anom=stockAnomalies(i);
    if(anom.decimal){decimalItems++;decimalRows.push({...row,decimal_stock:true,negative_stock:anom.negative});}
    if(anom.negative){negItems++;negUnits=satAdd(negUnits,anom.negative_units);negValue=satAdd(negValue,satMul(anom.negative_units,Math.max(0,price??0)));negativeRows.push({...row,decimal_stock:anom.decimal,negative_stock:true,negative_units:anom.negative_units});}
    if(anom.decimal||anom.negative){if(stock>0)anomalyPositiveItems++;}
    else{units=satAdd(units,stock);value=satAdd(value,v);rows.push(row);}}
  rows.sort((a,b)=>b.value-a.value||tieCmp(a,b)); negativeRows.sort((a,b)=>a.value-b.value||tieCmp(a,b)); // 判定73
  return {scanned:items.length,total_units:clampFinite(units),total_value_yen:clampFinite(value), /* 判定73 */ stock_unknown_items:unknown,decimal_stock_items:decimalItems,decimal_stock_rows:decimalRows.slice(0,50),total_is_lower_bound:unknown>0||priceMissingValue>0||anomalyPositiveItems>0,price_missing_value_items:priceMissingValue, // #722
    negative_stock_items:negItems,negative_stock_units:clampFinite(negUnits),negative_stock_value_yen:clampFinite(negValue),negative_stock_rows:negativeRows.slice(0,50),
    price_missing_or_negative_items:priceMissing,
    note:"販売価格ベース（原価ではない）"+(unknown?`。在庫不明${unknown}件を含むため合計は既知分の下限です。`:"")+(priceMissingValue?`価格欠落・負価格で在庫がある商品${priceMissingValue}件の評価額を含まないため合計は下限です。`:"")+(negItems?`負在庫${negItems}件は合計から分離し negative_stock_* に開示しています。`:"")+(decimalItems?`小数在庫${decimalItems}件は合計から分離し decimal_stock_* に開示しています。`:""),top:rows.slice(0,50)}; // #722
}
export function duplicateItems(items:ItemFull[]){
  const m=new Map<string,ItemFull[]>(); const seenIdName=new Set<string>();
  for(const i of items){const nm=nameOf(i); if(!nm||!norm(nm))continue;const k=norm(nm);
    // 判定66 同一IDの重複行は別商品の重複ではないため1件に寄せる（他集計の同一ID扱いと統一）
    const ik=idKeyOf((i as any).id); const dk=k+"\u0000"+(ik??("row"+seenIdName.size));
    if(seenIdName.has(dk))continue; seenIdName.add(dk);
    m.set(k,[...(m.get(k)??[]),i]);} // #657
  const groups=[...m.values()].filter(g=>g.length>1).map(g=>({name:nameOf(g[0]),items:g.map(i=>({item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,price:validPrice((i as any).price),stock:effectiveStock(i),stock_unknown:stockUnknown(i),visible:i.visible===true?true:i.visible===false?false:null}))}));
  return {scanned:items.length,duplicate_groups:groups.length,groups:groups.slice(0,100)};
}
export function priceDistribution(items:ItemFull[]){
  const all=items.map(i=>validPrice((i as any).price));
  const ps=all.filter((p):p is number=>p!==null&&p>0).sort((a,b)=>a-b);
  const excluded={missing_or_invalid:all.filter(p=>p===null).length,zero:all.filter(p=>p===0).length,negative:all.filter(p=>p!==null&&p<0).length,decimal:ps.filter(p=>!Number.isInteger(p)).length}; // #619 黙って落とさない
  if(!ps.length)return {scanned:items.length,priced:0,excluded};
  const q=(f:number)=>f===.5?medianSorted(ps):ps[Math.max(0,Math.ceil(f*ps.length)-1)]; // #303 判定70 中央値の溢れ防止
  const bands=[0,1000,3000,5000,10000,30000,Infinity];
  // #611 999.5円も [0,1000) に入る。max は整数円での上限、max_exclusive が実際の境界
  const hist=bands.slice(0,-1).map((lo,idx)=>({min:lo,max:bands[idx+1]===Infinity?null:bands[idx+1]-1,max_exclusive:bands[idx+1]===Infinity?null:bands[idx+1],count:ps.filter(p=>p>=lo&&p<bands[idx+1]).length}));
  return {scanned:items.length,priced:ps.length,excluded,min:ps[0],p25:q(.25),median:q(.5),p75:q(.75),max:ps[ps.length-1],mean:Math.round(meanOf(ps)),histogram:hist}; // 判定70 平均の溢れ防止
}
export function fulfillmentAging(orders:Array<{unique_key:string;status:string;ordered_at:string;delivery?:{dispatched_at?:string|null}}>,now=new Date()){
  const buckets={"0-1d":0,"2-3d":0,"4-7d":0,"8d+":0,"invalid_date":0}; // 判定64 日時不正もbucket分離して総数へ入れる
  const oldest:Array<{unique_key:string|null;age_days:number;status:string;_ms:number|null}>=[]; let invalidDate=0,unknownStatus=0,futureOrders=0;
  const invalidDateOrders:Array<{unique_key:string|null;status:string}>=[]; // 判定66
  const today=jstToday(now); // 判定70 不正な基準日時を明示エラーにする
  for(const o of orders){ const oo=o as any; const st=statusKeyOf(o.status)??statusKeyOf(oo.detail?.status)??"";
    const state=undispatchedOrderState(o); // #963 detail.status/shipped_at含む統一判定
    if(state==="cancelled"||state==="dispatched")continue;
    if(state!=="pending"){unknownStatus++;continue;} // #690 未知・完了ステータスを未発送にしない
    const od=jstDateOf(o.ordered_at)??jstDateOf(oo.created_at);
    if(od===null){invalidDate++;buckets["invalid_date"]++;
      // 判定66 日時不正の未発送は件数だけでなく正規化キー・状態の一覧でも開示する
      invalidDateOrders.push({unique_key:uniqueKeyOf(o.unique_key), // 判定73
        status:orderStatusKey(o)}); continue;} // 判定64 // #613/#969
    if((dateDiffDays(od,today)??0)>0)futureOrders++; // 判定70 拡張年比較 // #738 未来注文を0日として黙って混ぜず件数開示する
    const age=Math.max(0,dateDiffDays(today,od)??0); // 判定70 // #487 JST日付差・未来注文は0に丸める
    if(age<=1)buckets["0-1d"]++; else if(age<=3)buckets["2-3d"]++; else if(age<=7)buckets["4-7d"]++; else buckets["8d+"]++;
    oldest.push({unique_key:uniqueKeyOf(o.unique_key),age_days:age,status:orderStatusKey(o),_ms:parseTimestampMs(o.ordered_at)??parseTimestampMs((o as any).created_at)}); } // #732 #774 判定66
  oldest.sort((a,b)=>b.age_days-a.age_days||(a._ms??Infinity)-(b._ms??Infinity)); // #774 同日（同age）は実時刻の古い順
  return {undispatched:oldest.length+invalidDate,invalid_date_orders:invalidDateOrders,invalid_ordered_at_orders:invalidDate,unknown_status_orders:unknownStatus,future_orders:futureOrders,buckets,oldest:oldest.slice(0,50).map(({_ms,...rest})=>rest)}; // #690 #738
}
export function searchItemsLocal(items:ItemFull[],query:string){
  const q=norm(typeof query==="string"?query:""); // #657 非文字列名・検索語でも例外にしない
  if(!q) return {query,scanned:items.length,hits:0,items:[],note:"検索語が空白・記号のみのため0件です。"};
  const hits=items.filter(i=>norm(nameOf(i)).includes(q)||norm(descOf(i)).includes(q)) // #850 名前と説明の境界をまたぐ文字列を誤ヒットさせない
    .map(i=>({item_id:firstIdValue(i.id,(i as any).item_id) /* 判定77 item_id別名 */,item_name:nameOf(i)||null,price:validPrice((i as any).price),stock:effectiveStock(i),stock_unknown:stockUnknown(i),visible:i.visible===true?true:i.visible===false?false:null}));
  return {query,scanned:items.length,hits:hits.length,items:hits.slice(0,100)};
}
