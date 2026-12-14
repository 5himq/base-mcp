/** v0.0.24 候補215〜220: 損益分岐・閾値・品揃え・回転・コホート・作業優先順位（読み取り/生成のみ、個人情報なし）。 */
import { effectiveStock, stockUnknown, hasNegativeStock, stockAnomalies } from "./stock.js";
import { hasImage } from "./images.js";
import { isCancelled, undispatchedOrderState, customerIdentityKeys, pickOrderLines } from "./normalize.js"; // #540 #719 #764
import { validNum, quantityOf, orderTotal as orderTotalValue, orderSubtotal, idKeyOf, firstIdKey, nameKeyOf, firstIdValue, charCount , sampleScale, medianSorted, hasVisibleText, dedupeItemsById  , tieCmp , satAdd , satMul , satSub , clampFinite , meanOf , ratioFinite , round2Finite , firstVisibleText , idValue } from "./values.js"; // 判定70
import { jstDateOf, monthKeyOfDateString, dateStringMs } from "./dates.js"; // 判定70
const num=(v:any)=>validNum(v)??0;
const effStock=(i:any)=>effectiveStock(i); // #416
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const idKey=(v:any)=>idKeyOf(v)??"";
const round2=round2Finite; // 判定74
const validOrders=(orders:any[])=>orders.filter(o=>!isCancelled(o));
const linesOf=(o:any)=>pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない
const orderTotal=(o:any)=>orderTotalValue(o); // #600 小計で代用しない

/** 215: キャンペーン費用に対する損益分岐（必要追加注文数・必要売上増率）。 */
export function campaignRoiPlan(orders:any[],costYen:number,marginPercent=30){
  if(!Number.isFinite(costYen)||costYen<0)throw new Error("cost_yenは0以上の数値で指定してください。"); // #739 負費用で必要注文数を負にしない
  if(!Number.isFinite(marginPercent)||marginPercent<=0||marginPercent>100)throw new Error("margin_percentは0より大きく100以下の数値で指定してください。"); // #739 黙ってクランプしない
  const valid=validOrders(orders);
  const totals=valid.map(o=>orderTotal(o)); // #599/#600 欠落を0円・小計代用にしない
  const known=totals.filter((t):t is number=>t!==null);
  const sales=known.reduce((sum,t)=>satAdd(sum,t),0);
  const totalMissing=valid.length-known.length;
  const negativeOrders=known.filter(t=>t<0).length, negativeSales=known.filter(t=>t<0).reduce((s,t)=>satAdd(s,t),0);
  const aov=known.length?meanOf(known):0; /* 判定74 */ const margin=marginPercent/100; // 判定65 1%未満の粗利率を1%へ切り上げない（検証は0超100以下）
  const grossPerOrder=satMul(aov,margin); // 判定74
  return {orders:valid.length,sales_orders:known.length,total_missing_orders:totalMissing,negative_total_orders:negativeOrders,negative_total_sales:negativeSales,sales_yen:sales,average_order_yen:Math.round(aov),cost_yen:costYen,margin_percent:marginPercent,
    break_even_additional_orders:grossPerOrder>0?clampFinite(Math.ceil(costYen/grossPerOrder)):null,
    break_even_sales_lift_percent:sales>0?round2(ratioFinite(costYen,satMul(margin,sales))*100):null, // 判定74
    note:"粗利率は入力前提です。原価データはAPIに無いため実績粗利ではありません。キャンペーンの自動実施は行いません。"
      +(totalMissing?`合計金額が欠落した注文${totalMissing}件は売上・平均単価に含めていません（小計では代用しません）。`:"")
      +(negativeOrders?`合計金額が負数の注文${negativeOrders}件（負合計${negativeSales}円）は売上・平均単価に純額で含めています。`:"")};
}

/** 216: 注文小計分布から送料無料ライン候補と、ライン直下注文の割合を出す。 */
export function freeShippingThresholdPlan(orders:any[]){
  // #489 小計欠落を合計額（送料込み）で代用しない。0円小計は対象に含める
  const valid=validOrders(orders); const subtotals=valid.map(o=>orderSubtotal(o));
  const totals=subtotals.filter((t):t is number=>t!==null&&t>=0).sort((a,b)=>a-b);
  const excludedMissing=subtotals.filter(t=>t===null).length;
  const excludedNegative=subtotals.filter(t=>t!==null&&t<0).length; // #619
  const pct=(p:number)=>totals.length?totals[Math.max(0,Math.ceil(totals.length*p)-1)]:0;
  const candidates=[0.5,0.7,0.85].map(p=>{const th=Math.max(500,satMul(Math.ceil(pct(p)/500),500)); // 判定74 // 判定68 分位点を切り下げない（価格階段と統一）
    const below=totals.filter(t=>t<th&&t>=th*0.8).length;
    return {threshold_yen:th,orders_at_or_above:totals.filter(t=>t>=th).length,
      orders_just_below_within_20pct:below,just_below_percent:totals.length?round2(below/totals.length*100):0};});
  const seen=new Set<number>();
  return {orders:totals.length,orders_scanned:valid.length,excluded_missing_subtotal:excludedMissing,excluded_negative_subtotal:excludedNegative,decimal_subtotal_orders:totals.filter(t=>!Number.isInteger(t)).length,median_yen:totals.length?medianSorted(totals):0,candidates: // 判定70 中央値の溢れ防止
candidates.filter(c=>!seen.has(c.threshold_yen)&&seen.add(c.threshold_yen)),
    note:"小計が取得できた注文だけの分布です（小計欠落は合計額で代用せず excluded_missing_subtotal に数えます。0円小計は含みます）。送料設定の変更は行いません。送料負担増は人間が試算してください。"};
}

/** 217: 価格帯×カテゴリの空きセルから品揃えの空白を出す。 */
export function assortmentGapPlan(items:any[]){
  // #611 999.5円も [0,1000) 帯に入れる（隙間を作らない）
  const bands=[{label:"1000円未満",min:0,maxExclusive:1000},{label:"1000〜3000円未満",min:1000,maxExclusive:3000},
    {label:"3000〜10000円未満",min:3000,maxExclusive:10000},{label:"10000円〜",min:10000,maxExclusive:Infinity}];
  const cats=new Map<string,{name:string;arr:number[];synthetic?:boolean}>(); // #541/#683 同名別idは分離、同一id重複は排除
  let missingCategoryIdItems=0,priceMissingItems=0,invalidCategoryItems=0; // #767
  // 判定58: 親子関係を全商品から先に収集する（非公開・価格欠落商品のカテゴリ情報も使う）。
  // 商品をまたいで階層が分かれていても祖先まで遡って集計する。
  const catInfo=new Map<string,{name:string|null,synthetic:boolean,parentKey:string|null,parentIdRaw:any}>();
  // 判定72 深さ上限で祖先を黙って切らない。循環は訪問済みオブジェクト集合で防ぐ
  const collectCat=(start:any):void=>{ const visited=new Set<any>(); // 判定73 反復化
    for(let c:any=start;c&&typeof c==="object"&&!visited.has(c);){ visited.add(c);
    const ck=firstIdKey(c.id,c.category_id); // #960 要素別名
    const parent=c.parent&&typeof c.parent==="object"?c.parent:null;
    const parentIdRaw=firstIdValue(parent?firstIdValue(parent.id,parent.category_id):null,c.parent_id); // 判定67
    const parentKey=idKeyOf(parentIdRaw);
    const nm=hasVisibleText(c.name)?c.name.trim():(hasVisibleText(c.category_name)?c.category_name.trim():null); // 判定72 不可視のみは欠落
    if(ck!==null){
      const prev=catInfo.get(ck);
      if(!prev)catInfo.set(ck,{name:nm,synthetic:nm===null,parentKey,parentIdRaw});
      else{
        if(prev.synthetic&&nm!==null){prev.name=nm;prev.synthetic=false;}
        if(parentKey!==null&&(prev.parentKey===null||nm!==null)){prev.parentKey=parentKey;prev.parentIdRaw=parentIdRaw;}
      }
    }
    if(parent){c=parent;continue;}
    if(parentKey!==null&&!catInfo.has(parentKey)){
      const pn=hasVisibleText(c.parent_name)?c.parent_name.trim():null;
      catInfo.set(parentKey,{name:pn,synthetic:pn===null,parentKey:null,parentIdRaw:null});
    }
    break; } };
  for(const i of items){
    if(Array.isArray(i?.categories)) for(const c of i.categories) collectCat(c);
    // 判定72 フラット形状（category_id/category_name + parent_id/parent_name）も親子関係として収集する
    // 判定65 category_id と一致する category_name はそのIDの正式名として収集する
    const fname=hasVisibleText(i?.category_name)?i.category_name.trim()
      :(hasVisibleText(i?.category)?i.category.trim():null);
    if(idKeyOf(i?.category_id)!==null||fname){
      collectCat({id:i.category_id,name:fname??undefined,parent_id:i.parent_id,parent_name:i.parent_name});
    }
    if(i?.category&&typeof i.category==="object"&&!Array.isArray(i.category)){
      collectCat({...i.category,parent_id:i.category.parent_id??i.parent_id,parent_name:i.category.parent_name??i.parent_name});
    }
  }
  items.forEach((i,itemIdx)=>{
    if(i.visible!==true)return;
    const price=validNum(i.price);
    if(price===null||price<=0){priceMissingItems++;return;}
    const hasCats=Array.isArray(i.categories)&&i.categories.length>0;
    // 判定65 categories が不正要素だけの場合は category_name/category/category_id へ倒す
    // （uncategorizedItems / emptyCategories / analyzeCategories と統一。「カテゴリ不明」に化けさせない）
    const hasValidCat=hasCats&&i.categories.some((c:any)=>c&&typeof c==="object"&&!Array.isArray(c)
      &&(firstIdKey(c.id,c.category_id)!==null||hasVisibleText(c.name)||hasVisibleText(c.category_name))); // 判定72
    // 判定63 category オブジェクト単独形状も analyzeCategories 等と同基準で読む（「未分類」に化けさせない）
    const hasFallbackCat=(i.category&&typeof i.category==="object"&&!Array.isArray(i.category)
        &&(firstIdKey(i.category.id,i.category.category_id)!==null||hasVisibleText(i.category.name)||hasVisibleText(i.category.category_name)))
      ||hasVisibleText(i.category_name)
      ||hasVisibleText(i.category)
      ||idKeyOf(i.category_id)!==null; // 判定72 不可視のみのカテゴリ名は未設定
    // 判定72 フラット parent_id/parent_name を読み、category_id単独形状でも祖先展開する
    const raw=hasValidCat?i.categories:(hasCats&&!hasFallbackCat?i.categories // 不正要素のみ・フォールバックなしは「カテゴリ不明」として開示する
      :(i.category&&typeof i.category==="object"&&!Array.isArray(i.category)
        ?[{...i.category,parent_id:i.category.parent_id??i.parent_id,parent_name:i.category.parent_name??i.parent_name}]
      :[{id:i.category_id,name:hasVisibleText(i.category_name)?i.category_name:(hasVisibleText(i.category)?i.category:(idKeyOf(i.category_id)!==null?undefined:"未分類")),parent_id:i.parent_id,parent_name:i.parent_name}]));
    const seen=new Map<string,any>(); const entries:any[]=[]; let missingIdInItem=false; // 判定61 missing_category_id_items は要素数でなく商品数
    // 判定72 深さ上限で切らない。循環は訪問済みID＋オブジェクト集合で防ぐ
    const pushCat=(start:any,startPath:string,visited:Set<string>)=>{ // 判定73 反復化
      const visitedObj=new Set<any>();
      for(let c:any=start,path=startPath;c&&typeof c==="object"&&!visitedObj.has(c);){ // #767 不正要素は後段で「カテゴリ不明」として開示する
      visitedObj.add(c);
      const ck=firstIdKey(c?.id,c?.category_id);
      const known=ck!==null?catInfo.get(ck):undefined;
      const nm=(hasVisibleText(c?.name)?c.name.trim():(hasVisibleText(c?.category_name)?c.category_name.trim():null))??(known&&!known.synthetic?known.name:null);
      // #603 カテゴリID欠落は同名でも合算せず商品ごとに分ける（カテゴリ名だけの指定は名前キー）
      const hasIdField=(("id" in c&&c.id!==null&&c.id!==undefined&&c.id!=="")||("category_id" in c&&c.category_id!==null&&c.category_id!==undefined&&c.category_id!==""));
      const key=ck!==null?`id:${ck}`:(hasIdField||nm===null?`missing:${itemIdx}:${path}`:`name:${nameKeyOf(nm)}`); // 名前だけの実形状は名前で集計
      if(ck===null&&(hasIdField||nm===null))missingIdInItem=true;
      const prev=seen.get(key);
      if(!prev){const entry={key,name:nm??(ck!==null?`カテゴリID ${ck}`:"カテゴリID不明"),synthetic:nm===null&&ck!==null};seen.set(key,entry);entries.push(entry);} // #683
      else if(prev.synthetic&&nm!==null){prev.name=nm;prev.synthetic=false;} // #772 同一商品内でも合成名→正式名へ更新
      if(ck!==null){ if(visited.has(ck))break; visited.add(ck); } // 循環防止
      const parent=c?.parent&&typeof c.parent==="object"?c.parent:null;
      path=path+".p";
      if(parent){c=parent;continue;}
      {
        // 判定58: 自商品に parent_id が無くても、全商品から収集した親子関係で祖先へ遡る
        const parentKey=idKeyOf(c?.parent_id)??known?.parentKey??null;
        if(parentKey!==null){
          const info=catInfo.get(parentKey);
          // #772 parent_name が無い親は合成名（synthetic）として登録し、後から来た正式名で上書きできるようにする
          c={id:firstIdValue(c?.parent_id,known?.parentIdRaw,parentKey), // 判定67
            name:(info&&!info.synthetic?info.name:(hasVisibleText(c.parent_name)?c.parent_name:undefined)),
            parent_id:info?.parentIdRaw??undefined};
          continue;
        }
      }
      break; } };
    raw.forEach((c:any,ci:number)=>pushCat(c,String(ci),new Set<string>()));
    if(missingIdInItem)missingCategoryIdItems++;
    if(hasCats&&entries.length===0){invalidCategoryItems++;entries.push({key:"invalid",name:"カテゴリ不明",synthetic:false});} // #767 不正要素だけの商品を消さない
    const bi=bands.findIndex(b=>price>=b.min&&price<b.maxExclusive);
    for(const e of entries){ const cur=cats.get(e.key)??{name:e.name,arr:[0,0,0,0],synthetic:e.synthetic}; if(cur.synthetic&&!e.synthetic){cur.name=e.name;cur.synthetic=false;} if(bi>=0)cur.arr[bi]++; cats.set(e.key,cur); } }); // #683
  const gaps:any[]=[];
  for(const [,cur] of cats)cur.arr.forEach((n,bi)=>{if(n===0&&cur.arr.reduce((a,b)=>satAdd(a,b),0)>=3)
    gaps.push({category:cur.name,empty_band:bands[bi].label,category_items:cur.arr.reduce((a,b)=>satAdd(a,b),0)});});
  return {categories:cats.size,gaps:gaps.slice(0,30),gaps_count:gaps.length,gaps_shown:Math.min(gaps.length,30),missing_category_id_items:missingCategoryIdItems, /* 判定65 打ち切り開示 */ invalid_category_items:invalidCategoryItems,price_missing_or_invalid_items:priceMissingItems, // #767
    note:"公開中商品が3件以上あるカテゴリの空き価格帯です。子カテゴリの商品は親カテゴリへも集計されます。商品の自動作成は行いません。"
      +(invalidCategoryItems?`カテゴリ要素が不正な商品${invalidCategoryItems}件は「カテゴリ不明」として数えています。`:"")};
}

/** 218: 在庫回転日数と、目標回転日数に対する余剰在庫額を出す。 */
export function inventoryTurnoverPlan(items:any[],orders:any[],days=90,targetDays=60,scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #470
  if(!Number.isFinite(days)||days<1)throw new Error("daysは1以上の数値で指定してください。"); // #739
  if(!Number.isFinite(targetDays)||targetDays<0)throw new Error("target_daysは0以上の数値で指定してください。");
  items=dedupeItemsById(items); // 判定73
  const sold=new Map<string,number>(); let nameMatchedLines=0,nameUnmatchedLines=0;
  let quantityUnknownLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; // 判定61
  const nameToId=new Map<string,string|null>(); for(const i of items){const n=nameKeyOf(name(i)),ik=firstIdKey(i.id,i.item_id) /* 判定77 */; if(n&&ik!==null)nameToId.set(n,nameToId.has(n)&&nameToId.get(n)!==ik?null:ik) /* 判定63 同一ID重複行は同名複数にしない */;} // #686
  for(const o of validOrders(orders))for(const it of linesOf(o)){
    if(isCancelled(it))continue; const q=quantityOf(it);
    if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue;
    let k=firstIdKey(it.item_id,it.id); if(k===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)) /* 判定63 空名は次候補へ */.trim(); const m=ln?nameToId.get(nameKeyOf(ln)):undefined; if(m){k=m;nameMatchedLines++;}else nameUnmatchedLines++;}
    if(k!==null)sold.set(k,satAdd(sold.get(k)??0,q));}
  const anomalyItems=items.filter(i=>{const a=stockAnomalies(i);return a.decimal||a.negative||hasNegativeStock(i);}); const anomalySet=new Set(anomalyItems); // 判定70 includes の二重走査を避ける
  const rows=items.filter(i=>effectiveStock(i)>0&&(validNum(i.price)??0)>0&&!anomalySet.has(i)).map(i=>{ const st=effectiveStock(i); const ik=firstIdKey(i.id,i.item_id) /* 判定77 */; // 小数・負在庫は余剰額へ混ぜず分離
    const qRaw=(ik!==null?sold.get(ik):undefined)??0; const qEst=satMul(qRaw,sc); /* 判定74 */ const q=Math.round(qEst); const daily=qEst/days; // #470 回転日数・余剰へ拡大推定 // 判定72 未丸め推定から計算
    const turnoverDays=daily>0?Math.round(clampFinite(st/daily)):null; // 判定74
    const excessUnits=daily>0?Math.max(0,Math.round(satSub(st,satMul(daily,targetDays)))):st; // 判定74
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),stock:st,stock_unknown:stockUnknown(i),sold_quantity:q,sold_quantity_sampled:qRaw,sample_scale:sc,turnover_days:turnoverDays, // 判定52
      excess_units_over_target:excessUnits,excess_value_yen:satMul(excessUnits,validNum(i.price)!)};})
    .filter(r=>r.excess_value_yen>0).sort((a,b)=>b.excess_value_yen-a.excess_value_yen||tieCmp(a,b)); const totalCount /* 判定73 */=rows.length; const totalExcess=rows.reduce((s,r)=>satAdd(s,r.excess_value_yen),0); const shown=rows.slice(0,30); // #302
  const unknownStock=rows.filter(r=>r.stock_unknown).length;
  // 判定66 小数・負在庫で除外した正味在庫あり商品の余剰額も合計の下限要因にする（slowMoving等と統一）
  const anomalyPositive=anomalyItems.filter(i=>effectiveStock(i)>0&&(validNum(i.price)??0)>0).length;
  return {target_days:targetDays,count:totalCount,total_excess_value_yen:totalExcess,stock_unknown_items:unknownStock,stock_anomaly_items:anomalyItems.length,total_is_lower_bound:unknownStock>0||anomalyPositive>0,name_matched_lines:nameMatchedLines,name_unmatched_lines:nameUnmatchedLines,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,shown:shown.length,items:shown,sample_scale:sc, // #686
    note:"販売実績からの推定です。在庫の自動削減・処分は行いません。季節商品は人間が除外してください。"+(unknownStock?`在庫不明${unknownStock}件を含むため余剰在庫額は既知分の下限です。`:"")+(anomalyItems.length?`小数・負在庫の商品${anomalyItems.length}件は余剰在庫額に数えず stock_anomaly_items に分離しています。`:"")};
}

/** 219: 初回購入月コホートごとのリピート率（ハッシュIDのみ）。 */
export function cohortRetentionPlan(orders:any[]){
  const byCustomer=new Map<string,string[]>(); const identified=new Set<string>(); let invalidDate=0; // #687
  const custKeys=customerIdentityKeys(orders); // 判定63 キャンセル注文も同一顧客の橋渡しに使う（キー自体はnullで集計に入らない） // #962
  orders.forEach((o,idx)=>{
    const cid=custKeys[idx]; if(!cid)return; identified.add(cid); // #618/#687
    const date=jstDateOf(o.ordered_at)??jstDateOf(o.created_at); // #613 #720 ordered_at不正時はcreated_atへ倒す
    if(date===null){invalidDate++;return;}
    const arr=byCustomer.get(cid)??[]; arr.push(monthKeyOfDateString(date)); byCustomer.set(cid,arr);}); // 判定70 年10000の月キーを壊さない
  const cohorts=new Map<string,{customers:number,repeaters:number}>();
  for(const months of byCustomer.values()){months.sort((a,b)=>(dateStringMs(a+"-01")??0)-(dateStringMs(b+"-01")??0));const first=months[0]; // 判定71 拡張年（10000-01）を辞書順で最古にしない
    const c=cohorts.get(first)??{customers:0,repeaters:0}; c.customers++;
    if(months.length>=2)c.repeaters++; cohorts.set(first,c);}
  const rows=[...cohorts.entries()].sort(([a],[b])=>(dateStringMs(a+"-01")??0)-(dateStringMs(b+"-01")??0)).map(([month,c])=>({cohort_month:month,...c, // 判定70
    repeat_rate_percent:c.customers?round2(c.repeaters/c.customers*100):0}));
  const unidentified=orders.filter((o,idx)=>!isCancelled(o)&&custKeys[idx]===null).length;
  // 判定64 分母は日時判定可能な顧客のみ（日時不正のみの顧客は invalid_date_only_customers へ分離）
  return {cohorts:rows,customers_with_hash:identified.size,date_known_customers:byCustomer.size,invalid_date_only_customers:identified.size-byCustomer.size,repeat_rate_denominator_customers:byCustomer.size, unidentified_orders:unidentified,invalid_ordered_at_orders:invalidDate,left_truncation_possible:true,earliest_cohort_month:rows[0]?.cohort_month??null,note:"観測開始前に購入していた顧客は、観測期間内の最初の購入月が初回として数えられます（左打ち切り）。特に最古コホートのリピート率は新規顧客だけの値ではありません。"+"ハッシュ化IDのみで集計し個人は特定しません。リピート率の分母は日時判定可能な顧客（repeat_rate_denominator_customers）のみで、日時不正のみの顧客（invalid_date_only_customers）と識別不能な注文（unidentified_orders）は含みません。直近コホートは観測期間が短く低く出ます。自動送信は行いません。"};
}

/** 220: 未発送・在庫僅少・発売準備・データ欠落を1つの優先作業キューに統合する。 */
export function workQueuePlan(items:any[],orders:any[]){
  items=dedupeItemsById(items); // 判定75 同一商品の重複行で作業件数を水増ししない
  const queue:any[]=[];
  const pending=validOrders(orders).filter(o=>undispatchedOrderState(o)==="pending"); // #719 #725 #764
  const unknownStatusOrders=validOrders(orders).filter(o=>undispatchedOrderState(o)==="unknown").length; // #764
  if(pending.length)queue.push({priority:1,task:"未発送注文の発送",count:pending.length,reason:"購入者待ちのため最優先"});
  // 判定58: 小数・負在庫の相殺を僅少・売り切れ・発売準備に数えず、負在庫は別タスクで開示する
  const anomaly=(i:any)=>{const a=stockAnomalies(i);return a.decimal||a.negative||hasNegativeStock(i);};
  const low=items.filter(i=>i.visible===true&&effStock(i)>0&&effStock(i)<=3&&!stockUnknown(i)&&!anomaly(i)); // #477 / 判定52 不明は僅少確定しない
  if(low.length)queue.push({priority:2,task:"在庫僅少商品の補充確認",count:low.length,
    item_ids:low.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"欠品前に確認"});
  const negativeVisible=items.filter(i=>i.visible===true&&hasNegativeStock(i));
  if(negativeVisible.length)queue.push({priority:3,task:"公開中・負在庫商品の在庫確認",count:negativeVisible.length,
    item_ids:negativeVisible.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"種類在庫の相殺で合計0でも売り切れではなく在庫データ異常として確認"});
  // 判定65 公開中小数在庫も作業として出す（僅少・売り切れ・発売準備からは分離したまま消さない）
  const decimalVisible=items.filter(i=>i.visible===true&&stockAnomalies(i).decimal);
  if(decimalVisible.length)queue.push({priority:3,task:"公開中・小数在庫商品の在庫確認",count:decimalVisible.length,
    item_ids:decimalVisible.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"小数在庫は在庫データ異常として確認（僅少・売り切れには数えていません）"});
  const soldOut=items.filter(i=>i.visible===true&&effStock(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i)); // #477 / 判定52 不明は売り切れ確定しない
  if(soldOut.length)queue.push({priority:3,task:"公開中・在庫0商品の扱い判断",count:soldOut.length,
    item_ids:soldOut.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"再入荷か非公開かは人間判断"});
  const ready=items.filter(i=>i.visible===false&&(validNum(i.price)??0)>0&&effStock(i)>0&&!anomaly(i)&&charCount(name(i).trim())>=3); // #727
  if(ready.length)queue.push({priority:4,task:"発売準備が進んだ非公開商品の最終確認",count:ready.length,
    item_ids:ready.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"公開判断は人間"});
  const stockUnknownItems=items.filter(i=>i.visible===true&&stockUnknown(i)); // 判定52
  if(stockUnknownItems.length)queue.push({priority:6,task:"公開中・在庫不明商品の在庫確認",count:stockUnknownItems.length,
    item_ids:stockUnknownItems.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"種類在庫の一部欠落で売り切れ・僅少を確定できないため"});
  const noImage=items.filter(i=>i.visible===true&&!hasImage(i)); // #488
  if(noImage.length)queue.push({priority:5,task:"画像なし公開商品の整備",count:noImage.length,
    item_ids:noImage.slice(0,10).map(i=>firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */),reason:"購入率に直結する欠落"});
  queue.sort((a,b)=>a.priority-b.priority||String(a.task).localeCompare(String(b.task))); // #607 優先順位順に並べる 判定73 同優先度はタスク名順
  return {queue,unknown_status_orders:unknownStatusOrders, // #764
    note:"優先順位の提示のみです。発送・公開・在庫変更・外部タスク登録は行いません。"
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")};
}
