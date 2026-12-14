import { csvCell } from "./practical.js";
import { hasImage } from "./images.js";
import { effectiveStock, stockUnknown, hasNegativeStock, stockAnomalies, dedupedVariations } from "./stock.js";
import { validNum, quantityOf, orderTotal, idKeyOf, firstIdKey, nameKeyOf, validItemCount, firstValidNum, charCount , sampleScale, INVISIBLE_RE, hasVisibleText, dedupeItemsById  , tieCmp , satAdd , satMul , satSub , clampFinite , firstVisibleText , idValue , codeTextOf , firstIdValue } from "./values.js"; // 判定70
import { isCancelled, pickOrderLines, orderStatusKey, hasTimestamp, uniqueKeyOf } from "./normalize.js"; // #540
/** v0.0.19 候補165〜170: 実用性・安全性・導入容易性。 */
const num=(v:any)=>validNum(v)??0; // #601 true/[]を数値化しない
const effStock=(i:any)=>effectiveStock(i); // #416
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const idKey=(v:any)=>idKeyOf(v)??""; // #603/#610 数値ID同一視・非数値区別・欠落は空
const descOf=(i:any)=>hasVisibleText(i?.detail)?i.detail:(hasVisibleText(i?.description)?i.description:""); // 判定52/73 不可視のみは欠落
const lineName=(d:any):string=>nameKeyOf(firstVisibleText(d?.name,d?.item_name,d?.title)); // 判定74 // 判定67 名前照合キー化 // #653 判定63 item_nameも読む
/** #771 空配列は欠落として次候補へ倒す（#473原則）。正規形状items→実形状lines→order_items→details の最初の非空明細。
 * 併存して食い違う場合は正規化済みitems/linesを優先し、古いorder_itemsで上書きしない。 */
const orderLines=(o:any):any[]=>pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない
export function reorderSuggestions(items:any[],orders:any[],days=30,leadDays=7,scale=1){ // #413 標本は母集団へ拡大推定
  // 判定69 負・NaNの日数で発注推奨を捏造しない（他計画系のパラメータ検証と統一）
  if(!Number.isFinite(days)||days<1)throw new Error("daysは1以上の数値で指定してください。");
  if(!Number.isFinite(leadDays)||leadDays<0)throw new Error("lead_daysは0以上の数値で指定してください。");
  scale=sampleScale(scale); items=dedupeItemsById(items); // 判定73 重複行の二重計上防止
  const sold=new Map<string,number>(); let quantityUnknownLines=0, nameMatchedLines=0, nameAmbiguousLines=0;
  const itemNames=new Set(items.map(i=>nameKeyOf(name(i))).filter(Boolean)); // 判定67
  // #735 同名商品が複数ある名前は一意でないため、名前だけ明細を全同名商品へ二重計上しない（#686 と同基準）
  const nameCounts=new Map<string,number>(); const seenNameId=new Set<string>(); for(const i of items){const n=nameKeyOf(name(i)); if(!n)continue; const dk=n+"\u0000"+(firstIdKey(i.id,i.item_id) /* 判定77 */??("row"+seenNameId.size)); if(seenNameId.has(dk))continue; seenNameId.add(dk); nameCounts.set(n,satAdd(nameCounts.get(n)??0,1));} /* 判定63 同一ID重複行は同名複数にしない */
  const uniqueNames=new Set([...nameCounts].filter(([,c])=>c===1).map(([n])=>n));
  let negativeQuantityLines=0,negativeQuantityUnits=0; // #849 横展開: 負数量を黙って捨てない
  for(const o of orders){ if(isCancelled(o))continue;
    for(const d of orderLines(o)){ if(isCancelled(d))continue; // #771
      const q=quantityOf(d); if(q===null){quantityUnknownLines++;continue;} if(q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue; // #601 #721 小数数量は不明
      const dk=firstIdKey(d.item_id,d.id); const ln=lineName(d); // 判定67
      let k=dk!==null?"id:"+dk:"";
      if(dk===null&&ln&&uniqueNames.has(ln)){k="name:"+ln;nameMatchedLines++;} // #653 IDなし明細を名前で結び付けた件数
      else if(dk===null&&ln&&itemNames.has(ln))nameAmbiguousLines++; // #735
      if(k)sold.set(k,satAdd(sold.get(k)??0,q)); } }
  // #848 小数・負在庫は残日数・発注候補へ混ぜず異常として分離する（負の残日数を出さない）
  const anomalyOf=(i:any)=>{const a=stockAnomalies(i);return{decimal:a.decimal,negative:a.negative||hasNegativeStock(i),negative_units:a.negative_units};};
  const allRows=items.map(i=>{const ik=firstIdKey(i.id,i.item_id) /* 判定77 */;
    // #653 IDあり商品でも、IDなし名前だけ明細（name:キー）を合算する。#735 一意な名前のみ
    const raw=satAdd(ik!==null?(sold.get("id:"+ik)??0):0,uniqueNames.has(nameKeyOf(name(i)))?(sold.get("name:"+nameKeyOf(name(i)))??0):0); // 判定74
    // 判定72 表示用整数（sold_in_period）と未丸め推定を分け、残日数・発注候補は未丸めから計算する
    const sEst=satMul(raw,scale); /* 判定74 */ const s=Math.round(sEst); const daily=sEst/Math.max(1,days);const stock=effStock(i);const unk=stockUnknown(i);
    const anom=anomalyOf(i); const isAnom=anom.decimal||anom.negative;
    const daysLeft=!isAnom&&daily>0?Math.max(0,stock)/daily:null; // #848 負残日数是正
    const suggested=!isAnom&&daily>0?Math.max(0,Math.ceil(satSub(satMul(satMul(daily,leadDays),2),stock))):0; // 判定74
    // #605 在庫不明は下限在庫での推定として開示（残日数は下限・推奨数は上限寄り）
    // 判定76 残日数は飽和させてから丸める（clamp後に*10するとInfinity→JSON null化する）
    const daysLeftRounded=daysLeft===null?null:(Math.abs(clampFinite(daysLeft))>=1e15?clampFinite(daysLeft):Math.round(clampFinite(daysLeft)*10)/10);
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),stock,stock_unknown:unk,stock_is_lower_bound:unk,sold_in_period:s,sold_in_period_sampled:raw,estimated_days_left:daysLeftRounded,_daysLeft:daysLeft===null?null:clampFinite(daysLeft),suggested_reorder_qty:suggested,decimal_stock:anom.decimal,negative_stock:anom.negative,negative_stock_units:anom.negative_units};});
  const anomalyRows=allRows.filter(r=>(r.decimal_stock||r.negative_stock)&&r.sold_in_period_sampled>0).map(({_daysLeft,...r})=>r);
  const rows=allRows.filter(r=>!r.decimal_stock&&!r.negative_stock)
    .filter(r=>r.sold_in_period_sampled>0&&(r._daysLeft??999)<=leadDays*2).sort((a,b)=>(a._daysLeft??999)-(b._daysLeft??999)||tieCmp(a,b)) // 判定73
    .map(({_daysLeft,...r})=>r); // 判定76 内部用 _daysLeft を出力へ漏らさない（コメントに飲まれていた）
  const unknownStock=rows.filter(r=>r.stock_unknown).length;
  return {days,lead_days:leadDays,count:rows.length,items:rows.slice(0,50),sample_scale:scale,
    stock_unknown_items:unknownStock,quantity_unknown_lines:quantityUnknownLines,name_matched_lines:nameMatchedLines,name_ambiguous_lines:nameAmbiguousLines, // #735
    negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,
    decimal_stock_items:items.filter((i:any)=>stockAnomalies(i).decimal).length,
    negative_stock_items:items.filter((i:any)=>stockAnomalies(i).negative||hasNegativeStock(i)).length,
    stock_anomaly_items:items.filter((i:any)=>{const a=anomalyOf(i);return a.decimal||a.negative;}).length,
    stock_anomaly_rows:anomalyRows.slice(0,50),
    note:(scale>1?"明細は等間隔標本のため販売数を母集団へ拡大推定しています。発注はしません。":"販売明細が取得できた注文のみで推定します。発注はしません。")
      +(unknownStock?`在庫不明${unknownStock}件は既知分の下限在庫で推定しています（残日数は下限、推奨数量は多めに出ます）。`:"")
      +(nameMatchedLines?`商品IDのない明細${nameMatchedLines}件は一意な商品名で結び付けています。`:"")
      +(nameAmbiguousLines?`同名商品が複数あるため結び付けなかった明細${nameAmbiguousLines}件があります。`:"")
      +(anomalyRows.length?`小数・負在庫で販売実績のある商品${anomalyRows.length}件は残日数・発注候補に数えず stock_anomaly_rows に分離しています。`:"")
      +(negativeQuantityLines?`数量が負数の明細${negativeQuantityLines}件は販売数から分離し negative_quantity_* に開示しています。`:"")};
}
export function slowMovingItems(items:any[],orders:any[],minStock=1,sampled=false){ // #413
  if(!Number.isFinite(minStock)||minStock<0)throw new Error("min_stockは0以上の数値で指定してください。"); // 判定70 NaNで滞留0件を捏造しない
  items=dedupeItemsById(items); // 判定73
  const sold=new Set<string>(); let nameMatchedLines=0, nameAmbiguousLines=0;
  let negativeQuantityLines=0,negativeQuantityUnits=0; // 判定61 負数量明細を黙って捨てない
  const itemNames=new Set(items.map(i=>nameKeyOf(name(i))).filter(Boolean)); // 判定67
  const nameCounts=new Map<string,number>(); const seenNameId=new Set<string>(); for(const i of items){const n=nameKeyOf(name(i)); if(!n)continue; const dk=n+"\u0000"+(firstIdKey(i.id,i.item_id) /* 判定77 */??("row"+seenNameId.size)); if(seenNameId.has(dk))continue; seenNameId.add(dk); nameCounts.set(n,satAdd(nameCounts.get(n)??0,1));} /* 判定63 同一ID重複行は同名複数にしない */ // #735
  const uniqueNames=new Set([...nameCounts].filter(([,c])=>c===1).map(([n])=>n));
  for(const o of orders){ if(isCancelled(o))continue;
    for(const d of orderLines(o)){ if(isCancelled(d))continue; // #771
      const q=quantityOf(d); if(q!==null&&q<0){negativeQuantityLines++;negativeQuantityUnits=satAdd(negativeQuantityUnits,q);continue;} if(q===0)continue; // #601 数量不明でも販売明細の存在は数える
      const dk=firstIdKey(d?.item_id,d?.id); const ln=lineName(d); // 判定65 null明細で例外にしない
      if(dk!==null)sold.add("id:"+dk);
      else if(ln&&uniqueNames.has(ln)){sold.add("name:"+ln); nameMatchedLines++;} // #735 一意な名前のみ
      else if(ln&&itemNames.has(ln))nameAmbiguousLines++; } }
  const isSold=(i:any)=>{const ik=firstIdKey(i.id,i.item_id) /* 判定77 */;
    // #653 IDあり商品でも名前だけ明細で売れたものは死に筋にしない。#735 一意な名前のみ
    return (ik!==null&&sold.has("id:"+ik))||(uniqueNames.has(nameKeyOf(name(i)))&&sold.has("name:"+nameKeyOf(name(i))));};
  // 判定61 小数・負在庫（種類相殺で正味正を含む）は滞留評価額へ混ぜず異常として分離する
  const anomalyOf=(i:any)=>{const a=stockAnomalies(i);return{decimal:a.decimal,negative:a.negative||hasNegativeStock(i),negative_units:a.negative_units};};
  const brief=(i:any)=>{const price=validNum(i.price);const a=anomalyOf(i);return{item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price,stock:effStock(i),stock_unknown:stockUnknown(i),inventory_value:satMul(Math.max(0,price??0),effStock(i)),visible:i.visible===true?true:i.visible===false?false:null,decimal_stock:a.decimal,negative_stock:a.negative,negative_stock_units:a.negative_units};};
  const rows=items.filter(i=>effStock(i)>=minStock&&!isSold(i)&&!anomalyOf(i).decimal&&!anomalyOf(i).negative)
    .map(brief).sort((a,b)=>b.inventory_value-a.inventory_value||tieCmp(a,b)); // 判定73
  const anomalyRows=items.filter(i=>!isSold(i)&&(anomalyOf(i).decimal||anomalyOf(i).negative)).map(brief);
  const unknownStock=rows.filter(r=>r.stock_unknown).length;
  const priceMissing=rows.filter(r=>r.stock>0&&(r.price===null||r.price<0)).length; // #684 在庫0の価格欠落で下限にしない
  const anomalyPositive=anomalyRows.filter(r=>r.stock>0&&r.stock>=minStock&&(r.price===null||r.price!==0)).length; // 判定71 最小在庫未満・評価額0の異常在庫で下限扱いにしない
  return {count:rows.length,total_inventory_value:rows.reduce((s,r)=>satAdd(s,r.inventory_value),0),stock_unknown_items:unknownStock,price_missing_value_items:priceMissing,total_is_lower_bound:unknownStock>0||priceMissing>0||anomalyPositive>0,
    negative_stock_items:items.filter(i=>hasNegativeStock(i)).length,decimal_stock_items:items.filter(i=>stockAnomalies(i).decimal).length,
    stock_anomaly_items:anomalyRows.length,stock_anomaly_rows:anomalyRows.slice(0,50),
    negative_quantity_lines:negativeQuantityLines,negative_quantity_units:negativeQuantityUnits,
    name_matched_lines:nameMatchedLines,name_ambiguous_lines:nameAmbiguousLines,items:rows.slice(0,50),judgment_uncertain:sampled, // #735
    note:(unknownStock?`在庫不明${unknownStock}件を含むため在庫評価額は既知分の下限です。`:"")+(anomalyRows.length?`小数・負在庫の未販売商品${anomalyRows.length}件は滞留評価額に数えず stock_anomaly_rows に分離しています。`:"")+(negativeQuantityLines?`数量が負数の明細${negativeQuantityLines}件は販売実績に数えず negative_quantity_* に開示しています。`:"")+(nameMatchedLines?`商品IDのない明細${nameMatchedLines}件は一意な商品名で結び付けています。`:"")+(nameAmbiguousLines?`同名商品が複数あるため結び付けなかった明細${nameAmbiguousLines}件があります。`:"")+(sampled?"明細は標本のため、未抽出注文で売れた商品が混ざる可能性があります（判定不確実）。値下げ・削除はしません。":"対象期間に販売明細が確認できなかった在庫商品です。値下げ・削除はしません。")};
}
export function exportOrdersMasked(orders:any[],format="json"){
  const rows=orders.map(o=>{const lines=orderLines(o); // #771 空order_itemsで実明細itemsを隠さない
    // #655 輸出の item_count は明細から再計算する（負数・小数の数量や item_count をそのまま出さない）
    const qtyOk=(d:any)=>{const q=quantityOf(d);return q!==null&&Number.isInteger(q)&&q>=0;};
    const knownQty=lines.filter((d:any)=>!isCancelled(d)&&qtyOk(d)).reduce((a,d)=>satAdd(a,quantityOf(d)!),0);
    const negLines=lines.filter((d:any)=>!isCancelled(d)&&(quantityOf(d)??0)<0); // 判定63 負数量を数量不明に混ぜない
    const unknownQty=lines.filter((d:any)=>!isCancelled(d)&&!qtyOk(d)).length; // 既存意味（負数量含む）を保持し、負数量は negative_quantity_* で追加開示
    const rawCount=o.item_count;
    const countInvalid=rawCount!==null&&rawCount!==undefined&&validItemCount(rawCount)===null;
    // 判定65 空白・非文字列の unique_key は null、不正な ordered_at は created_at へ、
    // status は発送・キャンセルの実証を含む統一キーで出す（by_statusと一致させる）
    return {unique_key:uniqueKeyOf(o.unique_key), // 判定73
      ordered_at:hasTimestamp(o.ordered_at)?o.ordered_at:(hasTimestamp(o.created_at)?o.created_at:(o.ordered_at??o.created_at??null)),
      status:orderStatusKey(o),
      total:orderTotal(o),shipping_fee:firstValidNum(o.amounts?.shipping_fee,o.shipping_fee), // amounts側を正とする（送料分析と同基準） // #599 欠落は空欄/null（0円にしない）
      item_count:lines.length?(unknownQty&&!knownQty?null:knownQty):validItemCount(rawCount),
      item_count_unknown_lines:unknownQty,negative_quantity_lines:negLines.length,negative_quantity_units:negLines.reduce((a,d)=>satAdd(a,quantityOf(d)!),0),item_count_invalid:countInvalid};});
  const totalMissing=rows.filter(r=>r.total===null).length;
  const countInvalidOrders=rows.filter(r=>r.item_count_invalid).length;
  // 判定64 CSVでも数量不明・負数量の列を出し、item_count が確定値に見えないようにする
  const unknownLinesTotal=rows.reduce((a,r)=>satAdd(a,r.item_count_unknown_lines),0);
  const negLinesTotal=rows.reduce((a,r)=>satAdd(a,r.negative_quantity_lines),0);
  const negUnitsTotal=rows.reduce((a,r)=>satAdd(a,r.negative_quantity_units),0);
  if(format==="csv"){const head=["unique_key","ordered_at","status","total","shipping_fee","item_count","item_count_unknown_lines","negative_quantity_lines","negative_quantity_units","item_count_invalid"]; // 判定77 CSVでも item_count の不正を開示する
    return {format,count:rows.length,total_missing_orders:totalMissing,item_count_invalid_orders:countInvalidOrders,item_count_unknown_lines:unknownLinesTotal,negative_quantity_lines:negLinesTotal,negative_quantity_units:negUnitsTotal,csv:[head,...rows.map(r=>head.map(h=>(r as any)[h]??""))].map(r=>r.map(csvCell).join(",")).join("\n"),personal_info_included:false};}
  return {format,count:rows.length,total_missing_orders:totalMissing,item_count_invalid_orders:countInvalidOrders,item_count_unknown_lines:unknownLinesTotal,negative_quantity_lines:negLinesTotal,negative_quantity_units:negUnitsTotal,orders:rows,personal_info_included:false};
}
export function bulkPriceAdjustPreview(items:any[],percent:number,roundTo=10,maxChangeYen=100000){
  if(!Number.isFinite(percent)||Math.abs(percent)>50) throw new Error("percentは-50〜50の範囲で指定してください（一括誤操作防止）。"); // #739 NaNを通さない
  if(!Number.isInteger(roundTo)||roundTo<1||!Number.isFinite(maxChangeYen)||maxChangeYen<0) throw new Error("round_toは1以上の整数（円単位）、max_change_yenは0以上の数値で指定してください。"); // 判定70 小数円の新価格を作らない
  // #608 価格欠落/不正・負価格を0円商品と区別して除外開示する
  const missing:any[]=[]; const negative:any[]=[]; const validRows:any[]=[]; let zeroPrice=0;
  for(const i of items){const before=validNum(i.price);
    if(before===null){missing.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:i.price??null});continue;}
    if(before<0){negative.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:before});continue;}
    if(before===0)zeroPrice++;
    const raw=satMul(before,1+percent/100); // 判定74
    const after=Math.max(0,satMul(Math.round(raw/Math.max(1,roundTo)),Math.max(1,roundTo))); // 判定74
    validRows.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),before,after,change:satSub(after,before)});}
  const rows=validRows.filter(r=>Math.abs(r.change)<=maxChangeYen);
  // 判定64 丸めで0円化する商品（0%指定でも起こる）を件数・一覧で警告する
  const roundedToZero=rows.filter(r=>r.before>0&&r.after===0);
  return {percent,round_to:roundTo,count:rows.length,shown:Math.min(rows.length,100),excluded_over_cap:validRows.length-rows.length, // #966 打ち切り開示
    rounded_to_zero_items:roundedToZero.length,rounded_to_zero_item_list:roundedToZero.slice(0,50),
    excluded_missing_or_invalid_price:missing.length,excluded_missing_or_invalid_price_items:missing.slice(0,50),
    excluded_negative_price:negative.length,excluded_negative_price_items:negative.slice(0,50),
    zero_price_items:zeroPrice,items:rows.slice(0,100),
    note:"プレビューのみです。価格は変更しません。価格欠落・不正・負価格の商品は0円として扱わず除外しています。適用する場合は商品ごとに確認して update_item を使ってください。"
      +(roundedToZero.length?`警告: 丸めにより0円になる商品が${roundedToZero.length}件あります（rounded_to_zero_item_list）。round_to を小さくするか対象から外してください。`:"")};
}
export function itemHealthCheck(items:any[]){
  const rows=items.map(i=>{const issues:string[]=[];
    if(!name(i))issues.push("商品名なし"); const _hp=validNum(i.price); if(_hp===null)issues.push("価格欠落・不正"); else if(_hp<=0)issues.push("価格0以下");
    if(!descOf(i).trim())issues.push("説明文なし"); else if(charCount(descOf(i).trim())<30)issues.push("説明文が短い"); // 判定52 #727
    if(!codeTextOf(i.identifier,i.code,i.sku) /* 判定77 sku別名 */)issues.push("商品コードなし"); // 判定74 不可視のみコードは無し / 判定75 code別名・数値コードも有りとする
    if(!hasImage(i))issues.push("画像なし（取得範囲内）"); // #488
    if(i.visible===true&&effStock(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i))issues.push("公開中だが在庫0"); // #609 #656 負在庫は別issue 判定58 種類相殺で合計0も在庫0にしない
    if(i.visible===true&&stockUnknown(i))issues.push("公開中だが在庫不明"); // #597
    if(hasNegativeStock(i))issues.push("負在庫"); // #620
    if(stockAnomalies(i).decimal)issues.push("小数在庫");
    return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),score:Math.max(0,100-issues.length*20),issues};})
    .sort((a,b)=>a.score-b.score||tieCmp(a,b)); // 判定73
  const needing=rows.filter(r=>r.issues.length);
  return {count:rows.length,average_score:rows.length?Math.round(rows.reduce((s,r)=>satAdd(s,r.score),0)/rows.length):0,
    // 判定65 打ち切り総数を開示する（countは走査総数であり要対応総数ではない）
    items_needing_attention_count:needing.length,items_needing_attention_shown:Math.min(needing.length,50),
    items_needing_attention:needing.slice(0,50),note:"取得できた項目だけの簡易点検です。自動修正はしません。"};
}
export function duplicateVariationNames(items:any[]){
  const rows:any[]=[]; let invalidVariationElements=0,invalidVariationsItems=0; // 判定61 null要素で例外にしない
  for(const i of items){const vars=Array.isArray(i.variations)?dedupedVariations(i.variations):(i.variations??[]);if(!Array.isArray(vars)){invalidVariationsItems++;continue;} // 判定68 同一種重複行を名前重複にしない
    // 判定75 同一種IDの重複行（在庫・価格だけ違う等）は別種類の名前重複にしない
    const seen=new Map<string,Set<string>>();let rowSeq=0;for(const v of vars){if(!v||typeof v!=="object"||Array.isArray(v)){invalidVariationElements++;continue;} /* 判定63 配列要素も不正 */ const raw=firstVisibleText(v.name,v.variation_name,v.title); /* 判定77 title別名 */ /* 判定74 */ /* 判定65 空白nameはvariation_nameへ倒す */ const k=raw.normalize("NFKC").replace(INVISIBLE_RE,"").toLowerCase().replace(/[\s　]+/g,""); /* 判定67/70 異体字セレクタ・タグ文字ゆれも重複検出する */ if(k){const identity=firstIdKey(v.id,v.variation_id)??("row"+(rowSeq++));const set=seen.get(k)??new Set<string>();set.add(identity);seen.set(k,set);}} // #728 全角・空白ゆれを同一種類名へ寄せる。非文字列は欠落扱い
    const dups=[...seen].filter(([,c])=>c.size>1).map(([n,c])=>({name:n,count:c.size}));
    if(dups.length)rows.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),duplicates:dups});}
  return {count:rows.length,items:rows.slice(0,50),invalid_variation_elements:invalidVariationElements,invalid_variations_items:invalidVariationsItems,note:"種類名の重複は注文・在庫管理の取り違え原因になります。自動修正はしません。"};
}
