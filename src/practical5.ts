/** v0.0.22 候補195〜200: 検出ではなく成果物・計画・シミュレーション（全て読み取り/生成のみ）。 */
import { effectiveStock, hasVariationStock, stockUnknown, hasStockValue, stockAnomalies, hasNegativeStock, dedupedVariations } from "./stock.js";
import { validNum, quantityOf, orderTotal, idKeyOf, firstIdKey, nameKeyOf, firstIdValue, idValue , sampleScale, INVISIBLE_RE, truncateGraphemes, hasVisibleText, dedupeItemsById , satAdd , satMul , satSub , clampFinite , meanOf , ratioFinite , round2Finite , firstVisibleText , sumFinite } from "./values.js"; // 判定71
import { parseTimestampMs } from "./dates.js";
import { createHash } from "node:crypto";
import { isCancelled, undispatchedOrderState, validOrderLines, pickOrderLines, hasTimestamp, lookupOrderDetail, uniqueKeyOf } from "./normalize.js"; // #540 #647 #764
const num=(v:any)=>validNum(v)??0;
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const idKey=(v:any)=>idKeyOf(v)??"";
const round2=round2Finite; // 判定74

/** 195: 未発送注文の梱包明細（個人情報なし）を印刷用テキストで生成する。 */
export function packingSlipsMasked(orders:any[],details:Record<string,any>={}){
  const unknownStatusOrders=orders.filter(o=>undispatchedOrderState(o)==="unknown").length; // #764
  const rows=orders.filter(o=>undispatchedOrderState(o)==="pending") // #647 #725 #764
    .sort((a,b)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)); // #726 実時刻順
  const allSlips=rows.map(o=>{ // #964 負数量等の総数は表示50件でなく全件で数える
    const key=uniqueKeyOf(o.unique_key)??String(firstIdValue(o.id)??""); // 判定67/73 前後空白・不可視文字付きキーを表示・照合で分裂させない
    const d=lookupOrderDetail(details,o.unique_key)??{}; // 判定66/68 詳細キー前後空白を両方向吸収
    // #602 詳細明細が空なら一覧側明細を残す。unique_key欠落は詳細と対応付けしない
    // 判定64 詳細の [null]/[{}] は有効明細でないため一覧へ倒し、null要素で例外にしない
    const pickLines=(src:any)=>{for(const v of [src?.items,src?.lines,src?.order_items,src?.details]){const valid=validOrderLines(v);if(valid.length)return v;}return null;}; // 判定76 無効要素も数量不明として数えるため要素そのまま返す（pickingListと統一）
    const srcItems=pickLines(d)??pickLines(o)??[];
    let slipNegativeLines=0,slipNegativeUnits=0; // 判定61 負数量明細を黙って落とさない
    // 判定76 null等の無効明細は行として出さず数量不明件数にだけ開示する（黙殺しない・既存表示も変えない）
    const invalidLines=srcItems.filter((it:any)=>(!it||typeof it!=="object"||Array.isArray(it))&&!isCancelled(it)).length;
    const lines=srcItems.filter((it:any)=>it&&typeof it==="object"&&!Array.isArray(it)&&!isCancelled(it)).map((it:any)=>{
      const q=quantityOf(it); // #601 数量不明を1に捏造しない
      if(q!==null&&q<0){slipNegativeLines++;slipNegativeUnits=satAdd(slipNegativeUnits,q);}
      return {name:firstVisibleText(it?.name,it?.item_name,it?.title)||"商品",quantity:q,
        variation:firstVisibleText(it.variation_name,it.variation,(it.variation&&typeof it.variation==="object")?it.variation.name:undefined) /* 判定74 */};}) // 判定65 判定66 種類オブジェクトの空白名も次候補・空へ倒す 空白の種類名は次候補へ倒す // 種類オブジェクトを"[object Object]"にしない
      .filter((l:any)=>l.quantity===null||l.quantity>0);
    const totalQty=lines.reduce((sum:number,l:any)=>satAdd(sum,(l.quantity??0)),0);
    const unknownQty=lines.filter((l:any)=>l.quantity===null).length+invalidLines; // 判定76
    const text=[`梱包明細 注文キー: ${key}`,`注文日時: ${hasTimestamp(o.ordered_at)?o.ordered_at:(hasTimestamp(o.created_at)?o.created_at:(o.ordered_at??o.created_at??"-"))}`, // 判定65 不正なordered_atはcreated_atへ
      ...lines.map((l:any)=>`- ${l.name}${l.variation?`（${l.variation}）`:""} x ${l.quantity===null?"数量不明":l.quantity}`),
      `合計点数: ${totalQty}${unknownQty?`（数量不明${unknownQty}明細を除く）`:""}${slipNegativeLines?`（負数量${slipNegativeLines}明細は梱包対象から分離）`:""}`].join("\n");
    return {order_key:key,total_quantity:totalQty,quantity_unknown_lines:unknownQty,negative_quantity_lines:slipNegativeLines,negative_quantity_units:slipNegativeUnits,lines,text};
  });
  const slips=allSlips.slice(0,50);
  const negativeLines=allSlips.reduce((a,x)=>satAdd(a,x.negative_quantity_lines),0),negativeUnits=allSlips.reduce((a,x)=>satAdd(a,x.negative_quantity_units),0);
  const quantityUnknownLines=allSlips.reduce((a,x)=>satAdd(a,x.quantity_unknown_lines),0);
  return {count:rows.length,shown:slips.length,slips,unknown_status_orders:unknownStatusOrders,negative_quantity_lines:negativeLines,negative_quantity_units:negativeUnits,quantity_unknown_lines:quantityUnknownLines, // #764
    note:"個人情報（氏名・住所・メール）を含まない梱包用明細です。送り状は別途作成してください。発送処理は行いません。"
      +(negativeLines?`数量が負数の明細${negativeLines}件は梱包対象から分離し negative_quantity_* に開示しています。`:"")
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")};
}

/** 196: 売上目標との差から、残り日数で必要な1日売上・注文数を逆算する。 */
export function salesGoalGap(orders:any[],targetYen:number,remainingDays:number){
  if(!Number.isFinite(targetYen)||targetYen<0) throw new Error("target_yenは0以上の数値で指定してください。"); // #739
  if(!Number.isFinite(remainingDays)||remainingDays<0) throw new Error("remaining_daysは0以上の数値で指定してください。");
  const valid=orders.filter(o=>!isCancelled(o));
  const totals=valid.map(o=>orderTotal(o)); // #599 欠落を0円で平均分母に混ぜない
  const known=totals.filter((t):t is number=>t!==null);
  const current=sumFinite(known); // 判定78 補償付き加算（[1e308,100,-1e308]→100）
  const totalMissing=valid.length-known.length;
  const negativeOrders=known.filter(t=>t<0).length, negativeSales=sumFinite(known.filter(t=>t<0)); // 判定78
  const gap=Math.max(0,satSub(targetYen,current)); // 判定74
  const avg=known.length?meanOf(known):0; // 判定74 平均は逐次平均
  return {target_yen:targetYen,current_yen:current,gap_yen:gap,remaining_days:remainingDays,
    orders:valid.length,total_missing_orders:totalMissing,negative_total_orders:negativeOrders,negative_total_sales:negativeSales,average_order_value_orders:known.length,
    required_per_day_yen:remainingDays>0?clampFinite(Math.ceil(gap/remainingDays)):gap,
    average_order_yen:Math.round(avg),
    required_orders_total:avg>0?clampFinite(Math.ceil(gap/avg)):null,
    required_orders_per_day:avg>0&&remainingDays>0?round2(gap/avg/remainingDays):null,
    achieved:gap===0,
    note:"期間内の注文合計（キャンセル除外）との差です。将来の売上を保証するものではありません。"
      +(totalMissing?`合計金額が欠落した注文${totalMissing}件は現在売上・平均単価に含めていません（現在売上は既知分の下限です）。`:"")
      +(negativeOrders?`合計金額が負数の注文${negativeOrders}件（負合計${negativeSales}円）は現在売上・平均単価に純額で含めています。`:"")};
}

/** 197: 価格変更の売上影響を、利用者が置いた弾力性前提でシミュレーションする。 */
export function priceChangeSimulator(items:any[],orders:any[],percent:number,elasticity=-1,scale=1){ const sc=sampleScale(scale) /* 判定69 非有限scaleでnull化しない */; // #481 明細標本の絶対額を拡大
  items=dedupeItemsById(items); // 判定73
  if(!Number.isFinite(percent)||percent<=-100) throw new Error("percentは-100より大きい数値で指定してください（新価格が0以下になります）。"); // #739
  if(!Number.isFinite(elasticity)) throw new Error("elasticityは数値で指定してください。");
  const sold=new Map<string,number>(); let nameMatchedLines=0, nameAmbiguousLines=0;
  let quantityUnknownLines=0,negativeQuantityLines=0,negativeQuantityUnits=0; // 判定61 数量不明・負数量を黙って捨てない
  const itemNames=new Set(items.map(i=>nameKeyOf(name(i))).filter(Boolean)); // 判定67
  const nameCounts=new Map<string,number>(); const seenNameId=new Set<string>(); for(const i of items){const n=nameKeyOf(name(i)); if(!n)continue; const dk=n+"\u0000"+(firstIdKey(i.id,i.item_id) /* 判定77 */??("row"+seenNameId.size)); if(seenNameId.has(dk))continue; seenNameId.add(dk); nameCounts.set(n,satAdd(nameCounts.get(n)??0,1));} /* 判定63 同一ID重複行は同名複数にしない */ // #735
  const uniqueNames=new Set([...nameCounts].filter(([,c])=>c===1).map(([n])=>n));
  for(const o of orders){ if(isCancelled(o))continue;
    for(const it of pickOrderLines(o)){ // 判定65 無効要素だけの形状で正常明細を隠さない
      if(isCancelled(it))continue; const q=quantityOf(it);
      if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue; // #601
      const dk=firstIdKey(it.item_id,it.id);
      const ln=nameKeyOf(firstVisibleText(it?.name,it?.item_name,it?.title)); // 判定63 判定67
      let k=dk!==null?"id:"+dk:"";
      if(dk===null&&ln&&uniqueNames.has(ln)){k="name:"+ln;nameMatchedLines++;} // #653 #735 一意な名前のみ
      else if(dk===null&&ln&&itemNames.has(ln))nameAmbiguousLines++;
      if(k) sold.set(k,satAdd(sold.get(k)??0,q)); } }
  const qtyFactor=Math.max(0,1+elasticity*(percent/100)); // 名目変化率での係数（実効は商品ごと下で計算）
  const excludedPriceItems=items.filter(i=>(validNum(i.price)??0)<=0).length; // 判定63 価格欠落・0・負価格の除外を開示する
  const rows=items.filter(i=>(validNum(i.price)??0)>0).map(i=>{const ik=firstIdKey(i.id,i.item_id) /* 判定77 */;
    // #653 IDあり商品でもIDなし名前だけ明細を合算する
    const qRaw=satAdd(ik!==null?(sold.get("id:"+ik)??0):0,uniqueNames.has(nameKeyOf(name(i)))?(sold.get("name:"+nameKeyOf(name(i)))??0):0); const q=Math.round(satMul(qRaw,sc)); // 判定74 // #393/#481 #735
    const rawNewPrice=num(i.price)*(1+percent/100);
    const newPrice=Math.round(clampFinite(rawNewPrice)); // 判定74
    // 判定64 丸めで新価格が変わらない商品に需要変化を付けない。係数は実効変化率で計算する
    // 判定74 新価格が飽和した場合は実効変化率を指定率とし、売上も比率で出す（符号を反転させない）
    const effectivePercent=Number.isFinite(rawNewPrice)?ratioFinite(satSub(newPrice,num(i.price)),num(i.price))*100:percent;
    const itemQtyFactor=Math.max(0,1+elasticity*(effectivePercent/100));
    const before=satMul(num(i.price),q);
    const after=Number.isFinite(rawNewPrice)?satMul(satMul(newPrice,q),itemQtyFactor)
      :satMul(before,satMul(1+percent/100,itemQtyFactor)); // 判定74
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:num(i.price),new_price:newPrice,
      effective_percent:round2(effectivePercent),quantity_factor:round2(itemQtyFactor),
      rounding_affected:Math.abs(effectivePercent-percent)>1e-9,
      sold_quantity:q,sold_quantity_sampled:qRaw,sample_scale:sc,before_yen:before,after_yen:Math.round(after),diff_yen:Math.round(satSub(after,before))};})
    .sort((a,b)=>Math.abs(b.diff_yen)-Math.abs(a.diff_yen));
  const roundingAffected=rows.filter(r=>r.rounding_affected).length;
  return {percent,elasticity,quantity_factor:round2(qtyFactor),nominal_quantity_factor:round2(qtyFactor),
    rounding_affected_items:roundingAffected,
    count:rows.length,shown:Math.min(rows.length,50),
    excluded_missing_or_nonpositive_price_items:excludedPriceItems,
    total_before_yen:rows.reduce((s,r)=>satAdd(s,r.before_yen),0),
    total_after_yen:rows.reduce((s,r)=>satAdd(s,r.after_yen),0),
    total_diff_yen:rows.reduce((s,r)=>satAdd(s,r.diff_yen),0),
    items:rows.slice(0,50),name_matched_lines:nameMatchedLines,name_ambiguous_lines:nameAmbiguousLines, // #735
    quantity_unknown_lines:quantityUnknownLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,
    note:"弾力性は利用者の前提です。実際の需要反応は保証されません。価格は変更しません。需要係数は丸め後の実効変化率（effective_percent）で商品ごとに計算します。"
      +(roundingAffected?`丸めで実効変化率が指定率と異なる商品が${roundingAffected}件あります（rounding_affected）。`:"")
      +(quantityUnknownLines?`数量不明明細${quantityUnknownLines}件は販売数に含めていません。`:"")
      +(negativeQuantityLines?`数量が負数の明細${negativeQuantityLines}件は販売数から分離し negative_quantity_* に開示しています。`:"")
      +(excludedPriceItems?`価格が欠落・0以下でシミュレーションから除外した商品${excludedPriceItems}件があります。`:"")
      +(nameMatchedLines?`商品IDのない明細${nameMatchedLines}件は一意な商品名で結び付けています。`:"")+(nameAmbiguousLines?`同名商品が複数あるため結び付けなかった明細${nameAmbiguousLines}件があります。`:"")};
}

/** 198: 未発送注文へ現在庫を古い注文順に割り当てる計画を作る（在庫は変更しない）。 */
export function stockAllocationPlan(items:any[],orders:any[],details:Record<string,any>={}){
  // 判定78 同一商品の重複行で在庫プールを二重化しない。重複IDの開示は
  // dedupe 前の行で数え、在庫・種類は dedupeItemsById（欠落補完・
  // 種類和集合）後の1行だけから登録する。
  const duplicateItemIdsPre=new Set<string>(); const seenItemIdsPre=new Set<string>();
  for(const i of items){const ik=firstIdKey(i?.id,i?.item_id); if(ik===null)continue;
    if(seenItemIdsPre.has(ik))duplicateItemIdsPre.add(ik); seenItemIdsPre.add(ik);}
  items=dedupeItemsById(items);
  const stock=new Map<string,number>(); const names=new Map<string,string>();
  const unknownItems=new Set<string>(); const unknownVariations=new Set<string>();
  const anomalyItems=new Set<string>(); const anomalyVariations=new Set<string>(); // 判定61 小数・負在庫の割当を分離開示する
  // #769 種類はID・名前どちらのキーでも引けるよう別名→正規キーへ寄せる（在庫は正規キーにだけ持つ）
  const varAlias=new Map<string,string>(); const ambiguousVarAlias=new Set<string>();
  const varCanonicalKeys=new Map<string,Set<string>>();
  const varNames=new Map<string,string>(); // 判定64 種類ID指定でも種類名を保持する
  const registerVarAlias=(alias:string,canonical:string)=>{
    if(ambiguousVarAlias.has(alias))return;
    const prev=varAlias.get(alias);
    if(prev!==undefined&&prev!==canonical){varAlias.delete(alias);ambiguousVarAlias.add(alias);return;} // 同名別IDは名前では特定しない
    varAlias.set(alias,canonical);};
  let itemsMissingId=0; const duplicateItemIds=new Set<string>();
  const nameToId=new Map<string,string|null>(); // 判定63 名前だけ明細の一意照合（同一ID重複行は同一商品）
  for(const i of items){
    const ik=firstIdKey(i.id,i.item_id) /* 判定77 */;
    if(ik===null){itemsMissingId++;continue;} // #617 ID欠落商品を共通プールに入れない
    if(duplicateItemIdsPre.has(ik))duplicateItemIds.add(ik); // 判定78 重複は開示のみ・在庫は二重化しない
    stock.set(ik,effectiveStock(i));
    if(!names.has(ik))names.set(ik,name(i));
    {const n=nameKeyOf(name(i)); if(n){const prev=nameToId.get(n); nameToId.set(n,prev===undefined||prev===ik?ik:null);}}
    if(stockUnknown(i))unknownItems.add(ik); // #617 在庫不明開示
    {const a=stockAnomalies(i); if(a.decimal||a.negative||hasNegativeStock(i))anomalyItems.add(ik);}
    // 判定64 種類在庫が全て不明でも種類を登録する（不足を確定・stock_unknown:falseにしない）
    for(const v of dedupedVariations(Array.isArray(i.variations)?i.variations:[])){ // 判定67 同一種の完全同一重複行で在庫プールを二重にしない
      if(!v||typeof v!=="object"||Array.isArray(v))continue;
      const vid=firstIdKey(v?.id,v?.variation_id);
      const vname=firstVisibleText(v?.name,v?.variation_name,v?.title); /* 判定77 title別名 */ // 判定74 // 判定65 空白nameはvariation_nameへ
      if(vid===null&&!vname)continue; // IDも名前も無い要素は種類として登録しない
      const vk=ik+"\u0000"+(vid!==null?"id:"+vid:"name:"+nameKeyOf(vname)); // 判定67 // #681 正規キー
      if(vid!==null)registerVarAlias(ik+"\u0000id:"+vid,vk); // #769
      if(vname)registerVarAlias(ik+"\u0000name:"+nameKeyOf(vname),vk); // #769 ID付き種類も名前で引ける
      if(!varCanonicalKeys.has(ik))varCanonicalKeys.set(ik,new Set());
      varCanonicalKeys.get(ik)!.add(vk);
      if(vname&&!varNames.has(vk))varNames.set(vk,vname);
      if(!hasStockValue(v?.stock)){unknownVariations.add(vk);continue;} // #598
      {const vs=validNum(v.stock)!; if(!Number.isInteger(vs)||vs<0)anomalyVariations.add(vk);}
      stock.set(vk,validNum(v.stock)!);}} // 判定78 同一種重複行で種類プールも二重化しない（dedupe和集合で後行実値優先）
  const unknownStatusOrders=orders.filter(o=>undispatchedOrderState(o)==="unknown").length; // #764
  const rows=orders.filter(o=>undispatchedOrderState(o)==="pending") // #647 #725 #764
    .sort((a,b)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)); // #726 実時刻順
  const allocations:any[]=[]; const shortages:any[]=[];
  const entries:any[]=[]; let seq=0; let cancelledLines=0;
  for(const o of rows.slice(0,50)){
    const key=uniqueKeyOf(o.unique_key)??String(firstIdValue(o.id)??""); // 判定67/73 前後空白・不可視文字付きキーを表示・照合で分裂させない
    const d=lookupOrderDetail(details,o.unique_key)??{}; // 判定66/68 詳細キー前後空白を両方向吸収
    // #602 詳細明細が空なら一覧側明細を残す。unique_key欠落は詳細と対応付けしない（衝突防止）
    const pickAllocLines=(src:any)=>{for(const v of [src?.items,src?.lines,src?.order_items,src?.details]){const valid=validOrderLines(v);if(valid.length)return valid;}return null;};
    const srcItems=pickAllocLines(d)??pickAllocLines(o)??[]; // 判定64 [null]/[{}]詳細は一覧へ倒す
    for(const it of srcItems){if(isCancelled(it)){cancelledLines++;continue;} const vid=firstIdKey(it.variation_id,(it.variation&&typeof it.variation==="object"?it.variation.id:undefined),(it.variation&&typeof it.variation==="object"?it.variation.variation_id:undefined)); // 判定67
      const vname=firstVisibleText(it.variation_name,it.variation,(it.variation&&typeof it.variation==="object")?it.variation.name:undefined); // 判定74 // 判定63 種類オブジェクトの名前だけ指定も種類指定として扱う（pickingListと統一）
      entries.push({seq:seq++,key,it,vname,vid,hasVar:vid!==null||vname!==""});} // #681 #769 ID・名前の両方を保持
  }
  entries.sort((a,b)=>(a.hasVar?0:1)-(b.hasVar?0:1)||a.seq-b.seq); // #681
  let linesMissingId=0, quantityUnknownLines=0, negativeQuantityLines=0, negativeQuantityUnits=0, nameMatchedLines=0;
  for(const {seq:s,key,it,vname,vid,hasVar} of entries){
      let id=firstIdKey(it.item_id,it.id);
      if(id===null){const ln=(firstVisibleText(it?.name,it?.item_name,it?.title)).trim();
        const mapped=ln?nameToId.get(nameKeyOf(ln)):undefined; if(mapped){id=mapped;nameMatchedLines++;}} // 判定63 一意な名前だけ明細は在庫プールへ結び付ける
      const needRaw=quantityOf(it); // #601 キャンセル明細はentries生成時点で除外済み
      if(needRaw===null)quantityUnknownLines++;
      if(needRaw!==null&&needRaw<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,needRaw);}
      if(id===null)linesMissingId++;
      const need=needRaw===null?null:Math.max(0,needRaw);
      // #769 ID・名前どちらの指定でも正規キーへ解決する
      const varCandidates=id===null?[]:[...(vid!==null?[id+"\u0000id:"+vid]:[]),...(vname?[id+"\u0000name:"+nameKeyOf(vname)]:[])];
      const resolvedVar=varCandidates.map(c=>varAlias.get(c)??(stock.has(c)||unknownVariations.has(c)?c:undefined)).find(c=>c!==undefined)??null;
      // 判定65 商品・種類がカタログに無い不足を、在庫0の不足と区別して開示する
      const itemNotFound=id!==null&&!names.has(id);
      const variationAmbiguous=hasVar&&resolvedVar===null&&varCandidates.some(c=>ambiguousVarAlias.has(c));
      const variationNotFound=hasVar&&resolvedVar===null&&!variationAmbiguous&&id!==null&&names.has(id);
      const itemUnknown=id!==null&&(unknownItems.has(id)||(hasVar
        ? (resolvedVar!==null&&unknownVariations.has(resolvedVar))||varCandidates.some(c=>unknownVariations.has(c))
        : [...unknownVariations].some(k=>k.startsWith(id+"\u0000")))); // #681
      if(id===null||need===null){
        const row={order_key:key,item_id:id!==null?idValue(id):null,name:firstVisibleText(it?.name,it?.item_name,it?.title),variation_name:vname||(resolvedVar!==null?varNames.get(resolvedVar)??null:null),
          needed:need,allocated:0,shortage:need,stock_unknown:itemUnknown,
          item_not_found:itemNotFound,variation_not_found:variationNotFound,variation_ambiguous:variationAmbiguous,
          reason:id===null?"item_id_missing":"quantity_unknown",_seq:s};
        allocations.push(row); if(need!==null&&need>0)shortages.push(row);
        continue;
      }
      const skey=resolvedVar!==null&&stock.has(resolvedVar)?resolvedVar:null; // #681 #769
      const parentHave=stock.get(id)??0; const varKeys=[...(varCanonicalKeys.get(id)??[])].filter(k=>stock.has(k));
      const have=skey?Math.min(parentHave,stock.get(skey)??0):(hasVar?0:(varKeys.length?Math.min(parentHave,varKeys.reduce((sum,k)=>satAdd(sum,(stock.get(k)??0)),0)):parentHave)); // #681
      // 判定61 小数在庫から小数点数を割り当てない（整数分だけ割当、不足は整数で出す）
      const allocated=Math.min(Math.floor(Math.max(0,have)),need); stock.set(id,satSub(parentHave,allocated)); // 判定74
      if(skey)stock.set(skey,satSub(stock.get(skey)??0,allocated)); // 判定74
      else { let rest=allocated; for(const k of varKeys){const take=Math.min(rest,Math.max(0,stock.get(k)??0)); stock.set(k,(stock.get(k)??0)-take); rest-=take; if(!rest)break;} }
      const row={order_key:key,item_id:idValue(id),name:names.get(id)||firstVisibleText(it.name,it.item_name,it.title) /* 判定74 */,variation_name:vname||(resolvedVar!==null?varNames.get(resolvedVar)??null:null),needed:need,allocated,shortage:satSub(need,allocated) /* 判定74 */,stock_unknown:itemUnknown,
        item_not_found:itemNotFound,variation_not_found:variationNotFound,variation_ambiguous:variationAmbiguous,
        stock_anomaly:anomalyItems.has(id)||(resolvedVar!==null&&anomalyVariations.has(resolvedVar)),_seq:s};
      allocations.push(row); if(row.shortage>0)shortages.push(row);
  }
  allocations.sort((a,b)=>a._seq-b._seq); shortages.sort((a,b)=>a._seq-b._seq);
  for(const r of allocations)delete r._seq;
  const unknownAllocations=allocations.filter((r:any)=>r.stock_unknown).length;
  const itemNotFoundAllocations=allocations.filter((r:any)=>r.item_not_found).length; // 判定65
  const variationNotFoundAllocations=allocations.filter((r:any)=>r.variation_not_found).length;
  const variationAmbiguousAllocations=allocations.filter((r:any)=>r.variation_ambiguous).length;
  const anomalyAllocations=allocations.filter((r:any)=>r.stock_anomaly).length;
  return {order_count:rows.length,unknown_status_orders:unknownStatusOrders,shown_orders:Math.min(rows.length,50),allocation_truncated_orders:Math.max(0,rows.length-50),allocation_count:allocations.length, // #764 判定58 50件打ち切り明示
    shortage_count:shortages.length,allocations,shortages,
    items_missing_id:itemsMissingId,lines_missing_item_id:linesMissingId,name_matched_lines:nameMatchedLines,quantity_unknown_lines:quantityUnknownLines,cancelled_lines:cancelledLines,negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,
    duplicate_item_ids:[...duplicateItemIds],stock_unknown_items:unknownItems.size,stock_unknown_allocations:unknownAllocations,
    stock_anomaly_items:anomalyItems.size,stock_anomaly_allocations:anomalyAllocations,
    item_not_found_allocations:itemNotFoundAllocations,variation_not_found_allocations:variationNotFoundAllocations,variation_ambiguous_allocations:variationAmbiguousAllocations,
    note:"種類指定注文を優先し、次に種類未指定注文へ割り当てる計画です（各区分内は古い注文順）。在庫の予約・変更は行いません。明細が取得できない注文は割当対象になりません。"
      +(rows.length>50?`未発送注文${rows.length}件のうち先頭50件のみ割当対象です（残り${rows.length-50}件は打ち切りで未割当です）。`:"") // 判定58
      +(unknownAllocations?`在庫不明の割当${unknownAllocations}件は既知分の下限在庫での判定です（不足は多めに出る可能性があります）。`:"")
      +(anomalyAllocations?`小数・負在庫の商品への割当${anomalyAllocations}件は整数分だけを割り当て、stock_anomaly で開示しています（在庫データ異常として確認してください）。`:"")
      +(nameMatchedLines?`商品IDのない明細${nameMatchedLines}件は一意な商品名で在庫プールへ結び付けています。`:"")
      +(linesMissingId?`商品ID欠落明細${linesMissingId}件は在庫プールと対応付けせず不足として開示しています。`:"")
      +(itemNotFoundAllocations?`商品がカタログに無い割当${itemNotFoundAllocations}件は item_not_found として開示しています（在庫0の不足とは区別してください）。`:"")
      +(variationNotFoundAllocations?`指定種類が商品に無い割当${variationNotFoundAllocations}件は variation_not_found として開示しています。`:"")
      +(variationAmbiguousAllocations?`種類名が同名複数で特定できない割当${variationAmbiguousAllocations}件は variation_ambiguous として開示しています（種類ID指定が必要です）。`:"")
      +(cancelledLines?`キャンセル明細${cancelledLines}件は割当対象から除外しています。`:"")
      +(negativeQuantityLines?`数量が負数の明細${negativeQuantityLines}件は割当・不足に数えず negative_quantity_* に開示しています。`:"")
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")
      +(duplicateItemIds.size?`同一商品IDの重複行${duplicateItemIds.size}件は在庫プールを二重に数えず1行として扱っています（duplicate_item_ids）。`:"")}; // 判定78
}

/** 199: カタログ書き出しの完全性確認用に、商品ごとのハッシュ目録を生成する。 */
export function catalogBackupManifest(items:any[]){
  const entries=items.map(i=>{
    // 判定72 全値を型タグ付き構造でエンコードする。センチネル文字列
    // ("\u0000undefined" 等) と undefined/NaN/BigInt 等が衝突しない。
    // 判定71 欠落（キー自体が無い）は object のキー一覧の差として区別され、BigIntで例外にもしない
    const stable=(v:any,depth=0,ancestors=new Set<any>()):any=>{
      if(depth>500)return ["deep"]; // #364 判定68 深いネスト・循環で落ちない / 判定73 深さ50超の差も検知する
      if(v===undefined)return ["undefined"];
      if(v===null)return ["null"];
      // 判定73 Date/Map/Set/RegExp/Errorを通常オブジェクトに潰さない
      if(v instanceof Date)return ["date",Number.isNaN(v.getTime())?"invalid":v.toISOString()];
      if(v instanceof RegExp)return ["regexp",String(v)];
      if(v instanceof Error)return ["error",v.name,v.message];
      if(v instanceof Map||v instanceof Set){
        if(ancestors.has(v))return ["cycle"];
        ancestors.add(v);
        const parts=v instanceof Map?[...v.entries()].map(([k,val])=>[stable(k,depth+1,ancestors),stable(val,depth+1,ancestors)])
          :[...v.values()].map(x=>stable(x,depth+1,ancestors));
        ancestors.delete(v);
        parts.sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y)));
        return [v instanceof Map?"map":"set",parts];
      }
      if(Array.isArray(v)){
        if(ancestors.has(v))return ["cycle"];
        ancestors.add(v); const out=["array",v.map(x=>stable(x,depth+1,ancestors))]; ancestors.delete(v); return out;
      }
      if(typeof v==="object"){
        if(ancestors.has(v))return ["cycle"];
        ancestors.add(v);
        const out=["object",Object.keys(v).sort().map(k=>[k,stable(v[k],depth+1,ancestors)])];
        ancestors.delete(v); return out;
      }
      if(typeof v==="number")return ["number",Object.is(v,-0)?"-0":String(v)]; // NaN/Infinity/-0も区別
      if(typeof v==="string")return ["string",v];
      if(typeof v==="boolean")return ["boolean",v];
      if(typeof v==="bigint")return ["bigint",v.toString()];
      return [typeof v]; // function/symbol
    };
    const canonical=JSON.stringify(stable(i)); // #364 説明・カテゴリ・種類・画像含め全体を対象
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),sha256:createHash("sha256").update(canonical).digest("hex")};
  }).sort((a,b)=>String(a.item_id).localeCompare(String(b.item_id),"ja",{numeric:true})
    ||a.sha256.localeCompare(b.sha256)||String(a.name).localeCompare(String(b.name))); // 判定73 同一ID重複行でも入力順でrootが変わらない
  const root=createHash("sha256").update(entries.map(e=>e.sha256).join("\n")).digest("hex");
  return {item_count:entries.length,hash_version:2,root_sha256:root,entries, // #364
    note:"export_catalogの書き出しと一緒に保存すると、後日の改変・欠落確認に使えます。復元は行いません。"};
}

/** 200: 商品名・説明の整形案（全角空白・連続空白・誇大表現の除去）をプレビュー生成する。 */
export function itemCopyFixPreview(items:any[]){
  // 判定67 文案生成側（suggest.ts UNVERIFIED_CLAIMS）と除去対象を一致させる
  // （最高・最強・激安・大人気等が整形案に残らないようにする）
  const banned=["必ず儲かる","最安値保証","完売必至","売り切れ必至","ナンバーワン","限定価格","大特価","業界初","絶対","必ず","No.1","No1","史上","最強","最高","最安","激安","破格","今だけ","日本一","世界一","大人気","爆売れ"];
  // 判定66 全角・大小ゆれ（Ｎｏ．１ / no.1）やゼロ幅文字を挟んだ誇大表現も除去対象にする
  const clean=(s:string)=>{let out=s.normalize("NFKC").replace(INVISIBLE_RE,"").replace(/　/g," ").replace(/[ \t]{2,}/g," ").trim(); // 判定71 ソフトハイフン・タグ文字等を挟んだ誇大表現も除去する
    // 判定63 除去で前後が繋がって誇大表現が再生成される場合（絶絶対対→絶対）も消えるまで繰り返す
    for(let guard=0;guard<10;guard++){const before=out;
      // 判定68 空白・中黒等を挟んだ誇大表現（最 高／最・強）も除去する
      for(const b of banned)out=out.replace(new RegExp([...b].map(ch=>ch.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("[\\s　・･_\\-]*"),"gi"),"");
      if(out===before)break;}
    return out.replace(/[ \t]{2,}/g," ").trim();};
  const rows:any[]=[];
  for(const i of items){
    const beforeName=name(i), beforeDetail=firstVisibleText(i.detail,i.description) /* 判定74 */; // 判定52 detail:""フォールバック 判定63 非文字列説明を"[object Object]"にしない
    const afterName=clean(beforeName), afterDetail=clean(beforeDetail);
    if(afterName!==beforeName||afterDetail!==beforeDetail)
      rows.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,before_name:beforeName,after_name:afterName,
        // 判定66 除去で商品名が空になる整形案をそのまま適用できないよう明示する
        after_name_empty:afterName==="",
        detail_changed:afterDetail!==beforeDetail,
        after_detail_preview:truncateGraphemes(afterDetail,300)}); // 判定71 サロゲートペア・結合絵文字を分断しない
  }
  const emptyAfterName=rows.filter(r=>r.after_name_empty).length;
  return {count:rows.length,shown:Math.min(rows.length,50),items:rows.slice(0,50), // 判定65 打ち切り開示
    empty_after_name_items:emptyAfterName, // 判定66
    note:"整形案のプレビューです。商品は更新しません。誇大表現の除去は候補であり、事実に基づく表現かは人間が確認してください。"
      +(emptyAfterName?`除去により商品名が空になる商品が${emptyAfterName}件あります（after_name_empty）。そのまま適用せず商品名を付け直してください。`:"")};
}
