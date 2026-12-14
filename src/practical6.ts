/** v0.0.23 候補205〜210: 計画・予測の成果物（全て読み取り/生成のみ、個人情報なし）。 */
import { effectiveStock, stockUnknown, stockAnomalies, hasNegativeStock } from "./stock.js";
import { hasImage } from "./images.js";
import { isCancelled, undispatchedOrderState, customerIdentityKeys, pickOrderLines } from "./normalize.js"; // #540 #719 #764
import { validNum, quantityOf, orderTotal, idKeyOf, firstIdKey, nameKeyOf, idValue, validItemCount, charCount , sampleScale, hasVisibleText, dedupeItemsById  , tieCmp , satAdd , satMul , satSub , clampFinite , ratioFinite , round2Finite , firstVisibleText , codeTextOf , firstIdValue } from "./values.js";
import { jstDateOf, parseTimestampMs, isValidDateString, addDaysToDateString, jstToday, dateStringMs, dateDiffDays, normalizeDateString } from "./dates.js"; // 判定70
const num=(v:any)=>validNum(v)??0;
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const idKey=(v:any)=>idKeyOf(v)??"";
const round2=round2Finite; // 判定74
const validOrders=(orders:any[])=>orders.filter(o=>!isCancelled(o));
const linesOf=(o:any)=>pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない

/** 205: 注文の曜日パターンと未発送量から、向こう7日の運営カレンダー案を作る。 */
export function operationsCalendarPlan(orders:any[],startDate:string,periodDays=90,now?:Date){
  startDate=normalizeDateString(startDate)??startDate; // 判定76 不可視混入の開始日を正規形で扱う（当日判定・基準期間表示のずれ防止）
  if(!isValidDateString(startDate))throw new Error(`開始日が実在しない日付です: ${startDate}`); // #613
  if(!Number.isInteger(periodDays)||periodDays<1)throw new Error("period_daysは1以上の整数で指定してください。"); // #739 判定70 小数日で加算エラーに化けさせない
  const valid=validOrders(orders);
  // #621 当日途中（now指定かつ開始日＝JST当日）は、当日の部分実績を基準平均に入れず、
  // 当日の期待値を「実績＋残り時間分の期待」に調整する（全日平均を残り期待として過大表示しない）。
  const todayJst=now?jstToday(now):null; // 判定70 不正な基準日時を明示エラーにする
  const isToday=!!now&&todayJst===startDate;
  const elapsedFraction=isToday?(()=>{const jst=new Date(now!.getTime()+9*3600000);
    return (jst.getUTCHours()*3600+jst.getUTCMinutes()*60+jst.getUTCSeconds())/86400;})():0;
  const byDow=new Array(7).fill(0); const cnt=new Array(7).fill(0);
  const salesKnownCnt=new Array(7).fill(0);
  let totalMissing=0,invalidDate=0,actualTodayOrders=0,actualTodaySales=0,actualTodaySalesMissing=0;
  let negativeOrders=0,negativeSales=0; // 判定65 負合計の分離開示
  // 基準期間: 当日調整時は完了日（開始日前 periodDays-1 日）、通常時は開始日を含む periodDays 日
  // 判定74 当日・periodDays=1 は完了日の基準期間が無い。開始>終了の逆転期間を
  // 作らず、基準日数0として当日実績だけから出す（昨日を基準に混ぜない）
  const baselineDays=isToday?periodDays-1:periodDays;
  const windowEnd=isToday?addDaysToDateString(startDate,-1):startDate;
  const windowStart=baselineDays>0?addDaysToDateString(windowEnd,-(baselineDays-1)):windowEnd;
  for(const o of valid){
    const date=jstDateOf(o.ordered_at)??jstDateOf(o.created_at); // #613 TZなし=JST・不正日付除外開示 #720 ordered_at不正時はcreated_atへ倒す
    if(date===null){invalidDate++;continue;} // 判定63 return だと関数全体が undefined になり集計が消える
    const total=orderTotal(o); // #599 欠落を0円で平均に混ぜない
    if(isToday&&date===startDate){actualTodayOrders++;
      if(total===null)actualTodaySalesMissing++;else{actualTodaySales=satAdd(actualTodaySales,total);if(total<0){negativeOrders++;negativeSales=satAdd(negativeSales,total);}} continue;}
    if(baselineDays===0||(dateDiffDays(date,windowStart)??-1)<0||(dateDiffDays(date,windowEnd)??1)>0)continue; // 判定70/74
    const dow=(new Date(dateStringMs(date)!).getUTCDay()+6)%7; // 判定70
    cnt[dow]++;
    if(total===null)totalMissing++;else{byDow[dow]=satAdd(byDow[dow],total);salesKnownCnt[dow]++;if(total<0){negativeOrders++;negativeSales=satAdd(negativeSales,total);}} // 判定65
  }
  const dowOccurrences=new Array(7).fill(0); // #295 曜日ごとの出現回数で割る
  { const startMs=dateStringMs(windowStart)!,endMs=dateStringMs(windowEnd)!; // 判定70
    // 判定73 期間日数分のループにせず週単位＋端数で数える（analyzeSeasonalityと統一）
    const totalDays=baselineDays; // 判定74 基準0日では曜日出現も0
    const fullWeeks=Math.floor(totalDays/7), rem=totalDays%7;
    const startDow=(new Date(startMs).getUTCDay()+6)%7;
    for(let d=0;d<7;d++)dowOccurrences[d]=fullWeeks+(((d-startDow+7)%7)<rem?1:0); }
  const dowNames=["月","火","水","木","金","土","日"];
  const days:any[]=[]; const baseMs=dateStringMs(startDate)!;
  for(let k=0;k<7;k++){const d=new Date(baseMs+k*86400000);const dow=(d.getUTCDay()+6)%7; // 判定70
    const occ=Math.max(1,dowOccurrences[dow]);
    const fullOrders=cnt[dow]/occ;
    // 売上期待は「期待注文数 × 合計判明注文の平均単価」で欠落分を補正する
    const avgTotal=salesKnownCnt[dow]?ratioFinite(byDow[dow],salesKnownCnt[dow]):null; // 判定74
    const fullSales=avgTotal===null?(cnt[dow]?null:0):satMul(fullOrders,avgTotal); // 判定74
    const day:any={date:addDaysToDateString(startDate,k),weekday:dowNames[dow], // 判定70 年10000を "+010000-01" にしない
      expected_orders:round2(fullOrders),
      expected_sales_yen:fullSales===null?null:Math.round(fullSales),
      focus:fullOrders>=3?"発送・在庫確認を厚めに":fullOrders>=1?"通常運営":"商品整備・記事作成に充てる候補"};
    if(isToday&&k===0){
      const remaining=1-elapsedFraction;
      day.is_today_partial=true;
      day.elapsed_fraction=round2(elapsedFraction);
      day.actual_orders_so_far=actualTodayOrders;
      day.actual_sales_yen_so_far=actualTodaySales;
      day.actual_sales_missing_orders=actualTodaySalesMissing;
      day.full_day_expected_orders=round2(fullOrders);
      day.full_day_expected_sales_yen=fullSales===null?null:Math.round(fullSales);
      day.remaining_expected_orders=round2(fullOrders*remaining);
      day.remaining_expected_sales_yen=fullSales===null?null:Math.round(satMul(fullSales,remaining));
      day.expected_orders=round2(satAdd(actualTodayOrders,satMul(fullOrders,remaining))); // #621 当日途中経過を反映
      day.expected_sales_yen=fullSales===null?actualTodaySales:Math.round(satAdd(actualTodaySales,satMul(fullSales,remaining)));
    }
    days.push(day);}
  return {days,total_missing_orders:totalMissing,negative_total_orders:negativeOrders,negative_total_sales:negativeSales,invalid_ordered_at_orders:invalidDate,
    baseline_period:{from:windowStart,to:windowEnd},baseline_days:baselineDays, /* 判定74 */
    note:"過去注文の曜日平均からの目安です。祝日・キャンペーンは考慮しません。予定の自動登録は行いません。"
      +(isToday?"当日の期待値は実績＋残り時間分の期待に調整しています（full_day_expected_* が全日平均です）。":"")
      +(totalMissing?`合計金額が欠落した注文${totalMissing}件は売上平均の分母から除外しています。`:"")
      +(negativeOrders?`合計金額が負数の注文${negativeOrders}件（負合計${negativeSales}円）は売上平均に純額で含めています。`:"")};
}

/** 206: 同時購入の共起から、セット販売候補ペアを抽出する（作成はしない）。 */
export function bundleCandidatePlan(orders:any[],minCount=2,scale=1){
  if(!Number.isInteger(minCount)||minCount<1)throw new Error("min_countは1以上の整数で指定してください。"); // 判定69/70
  const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #470
  const pair=new Map<string,any>(); const single=new Map<string,number>();
  let quantityUnknownLines=0,negativeQuantityLines=0,negativeQuantityUnits=0,nameAmbiguousLines=0,pairTruncatedOrders=0; // 判定61 判定66 判定70 明細数が多い注文のペア爆発を上限で止め開示する
  const lineKey=(it:any):string|null=>{
    const dk=firstIdKey(it?.item_id,it?.id); // 判定65 null明細で例外にしない
    if(dk!==null)return "id:"+dk; // #616 商品名とIDを衝突させない
    const nm=nameKeyOf(firstVisibleText(it?.name,it?.item_name,it?.title)); // 判定67 // 判定63 item_name・空名フォールバック / 判定65 null明細ガード
    return nm?"name:"+nameKeyOf(nm):null; // 判定67
  };
  // #652 quantity_unknown_lines は some() の短絡副作用に頼らず全明細を走査して数える
  for(const o of validOrders(orders)) for(const it of linesOf(o)){
    if(isCancelled(it))continue; const q=quantityOf(it);
    if(q===null)quantityUnknownLines++; else if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);}}
  const present=(it:any)=>{if(isCancelled(it))return false;const q=quantityOf(it);
    return q===null||q>0;}; // #601 数量不明でも共起の存在は数える
  const withLines=validOrders(orders).filter(o=>linesOf(o).some((it:any)=>present(it)&&lineKey(it)!==null));
  for(const o of withLines){
    // 判定65 同一注文内でID付き明細と名前だけ明細が同じ商品名なら同一商品として寄せる
    // （ID:A と name:A の自己ペアを同時購入候補にしない）
    const presentLines=linesOf(o).filter((it:any)=>!isCancelled(it)&&(quantityOf(it)===null||quantityOf(it)!>0));
    const nameToIdKey=new Map<string,string|null>();
    for(const it of presentLines){
      const dk=firstIdKey(it?.item_id,it?.id);
      const nm=nameKeyOf(firstVisibleText(it?.name,it?.item_name,it?.title)); // 判定67
      if(dk!==null&&nm){const prev=nameToIdKey.get(nm);nameToIdKey.set(nm,prev===undefined||prev==="id:"+dk?"id:"+dk:null);}
    }
    const keys:string[]=[...new Set<string>(presentLines
      .map((it:any)=>{const k=lineKey(it);
        if(k!==null&&k.startsWith("name:")){const mapped=nameToIdKey.get(k.slice(5));
          if(mapped)return mapped;
          // 判定66 同名の別ID商品が同注文にある場合、名前だけ明細を両商品との同時購入にしない
          if(mapped===null){nameAmbiguousLines++;return null;}}
        return k;}).filter((k:string|null):k is string=>k!==null))].sort();
    // 判定70 1注文の相異なる商品が多すぎる場合、ペア生成の二乗爆発で集計全体を落とさない。
    // 判定71 上限を超えた注文はペア集計だけでなく単品件数・lift分母からも外し、件数を開示する
    // （ペアに入らない注文だけ分母を膨らませて lift を過小にしない）。
    if(keys.length>100){pairTruncatedOrders++;continue;}
    for(const k of keys)single.set(k,satAdd(single.get(k)??0,1));
    for(let a=0;a<keys.length;a++)for(let b=a+1;b<keys.length;b++){
      const pk=JSON.stringify([keys[a],keys[b]]); // 名前に区切り文字が含まれても衝突しない
      const cur=pair.get(pk)??{keys:[keys[a],keys[b]],co_orders:0};
      cur.co_orders++; pair.set(pk,cur);}}
  const totalOrders=Math.max(1,withLines.length-pairTruncatedOrders); // 判定71
  const display=(k:string):string=>k.startsWith("id:")?k.slice(3):k; // 名前由来は name: 付きで区別
  const rows=[...pair.values()].filter(r=>Math.round(r.co_orders*sc)>=minCount).map(r=>({
    item_ids:r.keys.map((k:string)=>display(k)),
    items:r.keys.map((k:string)=>k.startsWith("id:")?{item_id:idValue(k.slice(3)),name:null}:{item_id:null,name:k.slice(5)}),
    co_orders:r.co_orders,estimated_co_orders:Math.round(satMul(r.co_orders,sc)),sample_scale:sc,
    lift:round2(r.co_orders*totalOrders/Math.max(1,(single.get(r.keys[0])??1)*(single.get(r.keys[1])??1))),
    co_rate:round2(r.co_orders/Math.max(1,Math.min(single.get(r.keys[0])??1,single.get(r.keys[1])??1)))}))
    .sort((a,b)=>b.co_orders-a.co_orders||b.lift-a.lift||a.item_ids.join("\u0000").localeCompare(b.item_ids.join("\u0000"))); // 判定73
  return {count:rows.length,shown:Math.min(rows.length,30),pairs:rows.slice(0,30),sample_scale:sc,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,name_ambiguous_lines:nameAmbiguousLines,pair_truncated_orders:pairTruncatedOrders, // 判定66/70
    note:(sc>1?"明細は標本のため同時購入回数は拡大推定（estimated_co_orders）です。セット商品の自動作成・価格設定は行いません。":"明細が取得できた注文の共起です。セット商品の自動作成・価格設定は行いません。")
      +"商品名由来のキーは name: 付きで表示し、商品IDとは区別します。"
      +(nameAmbiguousLines?`同名の別ID商品と同注文にあった名前だけ明細${nameAmbiguousLines}件は特定できないため共起に数えていません。`:"")+(pairTruncatedOrders?`相異なる商品が100件を超える注文${pairTruncatedOrders}件はペア集計と lift の分母から外しています（pair_truncated_orders）。`:"")}; // 判定70/71
}

/** 207: リピート購入間隔の集計から、次回案内の目安時期を出す（個人特定なし）。 */
export function repeatIntervalPlan(orders:any[]){
  const byCustomer=new Map<string,number[]>(); const identified=new Set<string>(); let invalidDate=0; // #687
  const custKeys=customerIdentityKeys(orders); // 判定63 キャンセル注文も同一顧客の橋渡しに使う（キー自体はnullで集計に入らない） // #962 メールのみ・prehash混在も同一顧客化
  orders.forEach((o,idx)=>{
    const cid=custKeys[idx]; if(!cid)return; identified.add(cid); // #618/#687
    const t=parseTimestampMs(o.ordered_at)??parseTimestampMs(o.created_at); // #613 #720
    if(t===null){invalidDate++;return;}
    const arr=byCustomer.get(cid)??[]; arr.push(t); byCustomer.set(cid,arr);});
  const intervals:number[]=[]; let repeaters=0;
  for(const arr of byCustomer.values()){if(arr.length<2)continue;repeaters++;
    arr.sort((a,b)=>a-b); for(let k=1;k<arr.length;k++)intervals.push((arr[k]-arr[k-1])/86400000);}
  intervals.sort((a,b)=>a-b);
  const med=intervals.length?(intervals.length%2?intervals[Math.floor(intervals.length/2)]:(intervals[intervals.length/2-1]+intervals[intervals.length/2])/2):null;
  const unidentified=orders.filter((o,idx)=>!isCancelled(o)&&custKeys[idx]===null).length;
  // 判定64 分母は日時判定可能な顧客のみ（日時不正のみの顧客は invalid_date_only_customers へ分離）
  return {customers_with_hash:identified.size,date_known_customers:byCustomer.size,invalid_date_only_customers:identified.size-byCustomer.size,repeat_customers:repeaters,
    repeat_rate_denominator_customers:byCustomer.size, unidentified_orders:unidentified,invalid_ordered_at_orders:invalidDate,
    median_interval_days:med===null?null:round2(med),
    suggested_contact_after_days:med===null?null:Math.max(1,Math.round(med*0.8)),
    note:"ハッシュ化IDのみで集計し、個人は特定しません。メール・DMの自動送信は行いません。分母は日時判定可能な顧客（repeat_rate_denominator_customers）のみで、日時不正のみの顧客（invalid_date_only_customers）とハッシュIDが無い注文（unidentified_orders）は対象外です。"};
}

/** 208: 在庫評価額の大きい滞留商品へ、段階値下げスケジュール案を作る（適用しない）。 */
export function markdownClearancePlan(items:any[],orders:any[],days=90,scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #470
  if(!Number.isFinite(days)||days<1)throw new Error("daysは1以上の数値で指定してください。"); // #739
  items=dedupeItemsById(items); // 判定73
  const sold=new Map<string,number>(); let nameMatchedLines=0,nameUnmatchedLines=0;
  let quantityUnknownLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; // 判定61
  const nameToId=new Map<string,string|null>(); for(const i of items){const n=nameKeyOf(name(i)),ik=firstIdKey(i.id,i.item_id) /* 判定77 */; if(n&&ik!==null)nameToId.set(n,nameToId.has(n)&&nameToId.get(n)!==ik?null:ik) /* 判定63 同一ID重複行は同名複数にしない */;} // #686 一意な名前だけ結び付ける
  for(const o of validOrders(orders))for(const it of linesOf(o)){
    if(isCancelled(it))continue; const q=quantityOf(it);
    if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue;
    let k=firstIdKey(it.item_id,it.id); if(k===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)) /* 判定63 空名は次候補へ */.trim(); const mapped=ln?nameToId.get(nameKeyOf(ln)):undefined; if(mapped){k=mapped;nameMatchedLines++;}else nameUnmatchedLines++;}
    if(k!==null)sold.set(k,satAdd(sold.get(k)??0,q));}
  const anomalyItems=items.filter(i=>{const a=stockAnomalies(i);return a.decimal||a.negative||hasNegativeStock(i);}); const anomalySet=new Set(anomalyItems); // 判定70 includes の二重走査を避ける
  const rows=items.filter(i=>effectiveStock(i)>0&&(validNum(i.price)??0)>0&&!anomalySet.has(i)).map(i=>{ const st=effectiveStock(i); const ik=firstIdKey(i.id,i.item_id) /* 判定77 */; // 小数・負在庫は値下げ案へ混ぜず分離
    const qRaw=(ik!==null?sold.get(ik):undefined)??0; const qEst=satMul(qRaw,sc); /* 判定74 */ const q=Math.round(qEst); const value=satMul(validNum(i.price)!,st); // 判定74 // #470 派生指標（cover_days/値下げ判定）へ拡大推定 // 判定72 未丸め推定から計算
    const coverRaw=qEst>0?st/(qEst/days):null;
    const coverDays=coverRaw===null?null:Math.round(clampFinite(coverRaw)); // 判定74
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:validNum(i.price),stock:st,stock_unknown:stockUnknown(i),inventory_value_yen:value, // 判定52
      sold_quantity:q,sold_quantity_sampled:qRaw,sample_scale:sc,cover_days:coverDays,
      schedule:qEst===0||(coverRaw!==null&&coverRaw>180)?[-10,-20,-30].map((percent,idx)=>{
        const newPrice=Math.round(satMul(validNum(i.price)!,1+percent/100)); // 判定74
        const effectivePercent=round2(ratioFinite(satSub(newPrice,validNum(i.price)!),validNum(i.price)!)*100); // 判定74
        // 判定65 低価格では丸めで新価格が変わらない段階を実効変化率で開示する
        return {after_days:[0,14,30][idx],percent,new_price:newPrice,effective_percent:effectivePercent,
          rounding_affected:Math.abs(effectivePercent-percent)>1e-9};}):[]} ;})
    .filter(r=>r.schedule.length).sort((a,b)=>b.inventory_value_yen-a.inventory_value_yen||tieCmp(a,b)); // 判定73
  const unknownStock=rows.filter(r=>r.stock_unknown).length;
  const roundingAffected=rows.filter(r=>r.schedule.some((st:any)=>st.rounding_affected)).length; // 判定65
  return {count:rows.length,shown:Math.min(rows.length,30),items:rows.slice(0,30),sample_scale:sc,stock_unknown_items:unknownStock,rounding_affected_items:roundingAffected,stock_anomaly_items:anomalyItems.length,inventory_value_is_lower_bound:unknownStock>0,name_matched_lines:nameMatchedLines,name_unmatched_lines:nameUnmatchedLines,quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,note:"販売速度と在庫評価額からの値下げ案です（明細標本時は販売数を拡大推定）。価格は変更しません。原価は考慮していないため、利益率は人間が確認してください。"+(unknownStock?`在庫不明${unknownStock}件を含むため在庫評価額は既知分の下限です。`:"")+(anomalyItems.length?`小数・負在庫の商品${anomalyItems.length}件は値下げ案に数えず stock_anomaly_items に分離しています。`:"")+(roundingAffected?`丸めで実効変化率が指定率と異なる商品が${roundingAffected}件あります（schedule の effective_percent / rounding_affected を確認してください）。`:"")}; // 判定52
}

/** 209: 非公開商品の発売準備チェック（不足項目と準備率）を生成する。 */
export function launchReadinessChecklist(items:any[]){
  const rows=items.filter(i=>i.visible===false).map(i=>{ // #477 不明は発売準備に入れない
    const checks=[
      {key:"name",ok:charCount(name(i).trim())>=3,label:"商品名（3文字以上）"}, // #727
      {key:"price",ok:(validNum(i.price)??0)>0,label:"価格設定"},
      {key:"stock",ok:effectiveStock(i)>0&&!stockAnomalies(i).decimal&&!stockAnomalies(i).negative&&!hasNegativeStock(i),label:stockAnomalies(i).decimal||stockAnomalies(i).negative||hasNegativeStock(i)?"在庫確認（小数・負在庫）":stockUnknown(i)&&effectiveStock(i)<=0?"在庫確認（在庫不明）":"在庫1以上"}, // #597
      {key:"detail",ok:charCount(firstVisibleText(i.detail,i.description))>=50,label:"説明文50文字以上"} /* 判定74 */, // 判定52 #727
      {key:"identifier",ok:!!codeTextOf(i.identifier,i.code,i.sku),label:"商品コード"} /* 判定74/76 code/sku別名・数値コードも有りとする（itemHealthCheckと統一） */,
      {key:"image",ok:hasImage(i),label:"画像"}]; // #488
    const done=checks.filter(c=>c.ok).length;
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),readiness_percent:Math.round(done/checks.length*100),
      missing:checks.filter(c=>!c.ok).map(c=>c.label)};})
    .sort((a,b)=>b.readiness_percent-a.readiness_percent||tieCmp(a,b)); // 判定73
  return {count:rows.length,shown:Math.min(rows.length,50),items:rows.slice(0,50),note:"非公開商品の準備状況です。自動公開は行いません。"};
}

/** 210: 未発送量と1日の発送能力から、完了見込み日を予測する。 */
export function shippingCapacityPlan(orders:any[],capacityPerDay:number,startDate:string){
  startDate=normalizeDateString(startDate)??startDate; // 判定76 不可視混入の開始日を正規形で返す
  if(!isValidDateString(startDate))throw new Error(`開始日が実在しない日付です: ${startDate}`); // #730 Invalid Date例外にしない
  if(!Number.isInteger(capacityPerDay)||capacityPerDay<1)throw new Error("capacity_per_dayは1以上の整数で指定してください。"); // #730 判定70
  // #719 日時でない dispatched_at 文字列を発送済みにしない。#725 status=dispatchedも除外
  const pending=validOrders(orders).filter(o=>undispatchedOrderState(o)==="pending"); // #764
  const unknownStatusOrders=validOrders(orders).filter(o=>undispatchedOrderState(o)==="unknown").length; // #764
  let quantityUnknownLines=0, unitsUnknownOrders=0, negativeQuantityLines=0, negativeQuantityUnits=0; // 判定61
  let unknownLinesInvalidOrders=0; // 判定78 item_count_unknown_lines が "abc" 等で不正な注文
  const units=pending.reduce((sum,o)=>{
    const ic=validItemCount(o.item_count); // #730 小数・負のitem_countを点数にしない
    // 判定78 数量不明明細数が不正値でも存在自体を消さず、下限として開示する
    // （summarizeSales と同基準。空文字・空白のみは未指定として扱う）
    {const rawUnknown=o.item_count_unknown_lines; const nUnknown=validNum(rawUnknown);
     if(rawUnknown!==null&&rawUnknown!==undefined
       &&!(typeof rawUnknown==="string"&&!hasVisibleText(rawUnknown))
       &&!(nUnknown!==null&&Number.isInteger(nUnknown)&&nUnknown>=0)) unknownLinesInvalidOrders++;}
    if(ic!==null&&ic>0){const unknownField=validNum(o.item_count_unknown_lines);
      if(unknownField!==null&&Number.isInteger(unknownField)&&unknownField>0)quantityUnknownLines=satAdd(quantityUnknownLines,unknownField); // 既知点数使用時も数量不明明細を下限として伝播
      // #972 item_count 使用時も明細の負数量・数量不明を黙殺しない（点数は item_count のまま開示だけ足す）
      for(const it of linesOf(o)){ if(isCancelled(it))continue; const q=quantityOf(it);
        if(q===null){ if(!(unknownField!==null&&Number.isInteger(unknownField)&&unknownField>0))quantityUnknownLines++; }
        else if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);} }
      return satAdd(sum,ic);} // 判定76 巨大item_countの合計でInfinity（JSON null）にしない
    let knownLines=0;
    const lineUnits=linesOf(o).reduce((a:number,it:any)=>{
      if(isCancelled(it))return a; const q=quantityOf(it);
      if(q===null){quantityUnknownLines++;return a;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);return a;} knownLines++; return satAdd(a,q);},0); // 判定76
    if(!knownLines&&ic===null)unitsUnknownOrders++; // #730 点数不明を1点と捏造せず件数開示
    return satAdd(sum,lineUnits);},0); // 判定76
  const cap=Math.max(1,capacityPerDay);
  const daysNeeded=pending.length?Math.ceil(pending.length/cap):0;
  const finishDate=addDaysToDateString(startDate,Math.max(0,daysNeeded-1)); // 判定70 年10000の完了日を壊さない
  return {pending_orders:pending.length,unknown_status_orders:unknownStatusOrders,pending_units:units,pending_units_is_lower_bound:unitsUnknownOrders>0||quantityUnknownLines>0||unknownLinesInvalidOrders>0,units_unknown_orders:unitsUnknownOrders,quantity_unknown_lines:quantityUnknownLines,item_count_unknown_lines_invalid_orders:unknownLinesInvalidOrders,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,capacity_per_day:cap, // #730 判定78
    days_needed:daysNeeded,finish_date:pending.length?finishDate:startDate, // 判定70
    note:"注文件数ベースの単純予測です。休業日・配送会社の締め時刻は考慮しません。発送処理は行いません。"
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")
      +(unknownLinesInvalidOrders?`数量不明明細数（item_count_unknown_lines）が不正な注文${unknownLinesInvalidOrders}件があるため pending_units は既知分の下限です。`:"")}; // 判定78
}
