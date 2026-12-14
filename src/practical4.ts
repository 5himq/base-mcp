/** v0.0.21 候補185〜190: 実用性・安全性・導入容易性（全て読み取りのみ）。 */
import { effectiveStock, stockUnknown, hasNegativeStock, stockAnomalies, dedupedVariations } from "./stock.js";
import { validNum, quantityOf, orderTotal, idKeyOf, firstIdKey, firstIdValue, nameKeyOf, validItemCount, hasVisibleText , satAdd , satMul , tieCmp , idValue , codeTextOf } from "./values.js";
import { parseTimestampMs } from "./dates.js";
import { isCancelled, undispatchedOrderState, pickOrderLines, hasTimestamp, uniqueKeyOf } from "./normalize.js"; // #540 #647 #764
const num=(v:any)=>validNum(v)??0;
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定73 不可視のみは欠落
const brief=(i:any)=>({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:validNum(i.price),stock:effectiveStock(i),stock_unknown:stockUnknown(i),visible:i.visible===true?true:i.visible===false?false:null,identifier:codeTextOf(i.identifier,i.code,i.sku) /* 判定77 sku別名 */ /* 判定74 */});

export function soldOutVisibleItems(items:any[]){
  const eff=(i:any)=>effectiveStock(i);
  // #656 売り切れは在庫ちょうど0のみ。負在庫は売り切れに数えず分離開示する
  // 判定58: 種類在庫の相殺（[{stock:1},{stock:-1}] で合計0）も売り切れにしない
  const rows=items.filter(i=>i.visible===true&&eff(i)===0&&!stockUnknown(i)&&!hasNegativeStock(i)).map(i=>({...brief(i),stock:eff(i)})); // #609 visible:"false"等を公開扱いしない
  const unknownVisible=items.filter(i=>i.visible===true&&stockUnknown(i)).length; // #597
  const negativeVisible=items.filter(i=>i.visible===true&&hasNegativeStock(i));
  return {count:rows.length,stock_unknown_visible_items:unknownVisible,
    negative_stock_visible_items:negativeVisible.length,
    negative_stock_items:negativeVisible.slice(0,50).map(i=>({...brief(i),stock:eff(i)})),
    items:rows.slice(0,50),
    note:"公開中なのに在庫0の商品です。自動で非公開にはしません。再入荷か非公開化を人間が判断してください。"+(unknownVisible?`公開中で在庫不明の商品${unknownVisible}件は売り切れに数えていません。`:"")+(negativeVisible.length?`公開中で負在庫の商品${negativeVisible.length}件は売り切れに数えず negative_stock_items に開示しています。`:"")};
}
export function zeroPriceItems(items:any[]){
  const rows=items.filter(i=>{const p=validNum(i.price);return p!==null&&p<=0;}).map(brief)
    .sort((a,b)=>(b.visible===true?1:0)-(a.visible===true?1:0)); // #609
  const missing=items.filter(i=>validNum(i.price)===null);
  return {count:rows.length,visible_count:rows.filter(r=>r.visible===true).length,unknown_count:rows.filter(r=>r.visible!==true&&r.visible!==false).length,
    price_missing_or_invalid_items:missing.length,items:rows.slice(0,50),
    note:"価格0以下の商品です。価格欠落・不正の商品は0円と区別し price_missing_or_invalid_items に数えています。無料配布が意図的な場合もあるため、自動で価格は付けません。"};
}
export function emptyCategories(categories:any[],items:any[]){
  // #541/#610 子カテゴリ使用で親も空でない。数値IDは先行ゼロ・型違いを同一視、非数値IDは区別。
  // 判定78 parent_name のみの親も名前が一意なら特定して使用中と数えるため、
  // 名前→ID対応を親関係の収集より先に作る。
  const nameToIds=new Map<string,string[]>();
  for(const c of categories){const k=firstIdKey(c?.id,c?.category_id);const nm=hasVisibleText(c?.name)?c.name.trim():(hasVisibleText(c?.category_name)?c.category_name.trim():"");
    if(k!==null&&nm){const nk=nameKeyOf(nm); const arr=nameToIds.get(nk)??[]; if(!arr.includes(k))arr.push(k); nameToIds.set(nk,arr);}}
  const parentIdByName=(nm:any):string|null=>{ if(!hasVisibleText(nm))return null;
    const ids=nameToIds.get(nameKeyOf(nm.trim())); return ids&&ids.length===1?ids[0]:null; };
  const parentOf=new Map<string,Set<string>>();
  // 判定72 ネストした parent オブジェクトの祖先連鎖も全て登録する（深さ上限なし・循環は訪問済みで防止）
  for(const c of categories){ let cur:any=c; const seenObj=new Set<any>();
    while(cur&&typeof cur==="object"&&!seenObj.has(cur)){ seenObj.add(cur);
      const k=firstIdKey(cur?.id,cur?.category_id);
      const pidRaw=firstIdValue(cur.parent&&typeof cur.parent==="object"?firstIdValue(cur.parent.id,cur.parent.category_id):null,cur.parent_id); // 判定67
      // 判定78 parent_id が無く parent_name（または parent オブジェクトの名前）だけでも親関係を登録する
      const pid=idKeyOf(pidRaw)??parentIdByName(cur.parent_name)
        ??(cur.parent&&typeof cur.parent==="object"?parentIdByName(hasVisibleText(cur.parent.name)?cur.parent.name:cur.parent.category_name):null);
      // 判定65/71 同一IDの重複行で親関係を出現順に失わない（親なし行・別親の行でも全ての親を保持する）
      if(k!==null&&pid!==null){const set=parentOf.get(k)??new Set<string>(); set.add(pid); parentOf.set(k,set);}
      cur=cur.parent&&typeof cur.parent==="object"?cur.parent:null; } }
  const used=new Set<string>();
  // 判定72 深さ上限で祖先を黙って切らない。訪問済み集合で循環を防ぎ、明示スタックで辿る
  const mark=(id:string)=>{ const stack=[id]; while(stack.length){ const cur=stack.pop()!;
      if(used.has(cur))continue; used.add(cur);
      for(const pid of parentOf.get(cur)??[]) if(!used.has(pid))stack.push(pid); } }; // 判定71 競合する親は全て使用中にする
  // #960 category_name のみの商品は、同名カテゴリが一意な場合だけ使用中として数える（同名複数は特定しない）判定78 nameToIds は冒頭で構築済み
  for(const i of items){
    // 判定64 categories が不正要素だけなら category_name/category/category_id 単独形状へ倒す
    const validCats=Array.isArray(i.categories)?i.categories.filter((c:any)=>c&&typeof c==="object"&&!Array.isArray(c)
      &&(firstIdKey(c.id,c.category_id)!==null||hasVisibleText(c.name)||hasVisibleText(c.category_name))):[]; // 判定72
    // 判定72 フラット parent_id/parent_name も読み、親カテゴリを使用中にする
    const catList=validCats.length?validCats
      :(i.category&&typeof i.category==="object"&&!Array.isArray(i.category)
        ?[{...i.category,parent_id:i.category.parent_id??i.parent_id,parent_name:i.category.parent_name??i.parent_name}]
      :(hasVisibleText(i.category_name)||hasVisibleText(i.category)||idKeyOf(i.category_id)!==null
        ?[{id:i.category_id,name:(hasVisibleText(i.category_name)?i.category_name.trim():(hasVisibleText(i.category)?i.category.trim():"")),parent_id:i.parent_id,parent_name:i.parent_name}]:[]));
    if(!catList.length){ const pid=parentIdByName(i.parent_name); if(pid!==null)mark(pid); } // 判定78 parent_nameのみの商品でも親を使用中と数える
    for(const c of catList){
    if(!c||typeof c!=="object")continue;
    if(firstIdKey(c.id,c.category_id)===null){
      const nm=hasVisibleText(c.name)?c.name.trim():(hasVisibleText(c.category_name)?c.category_name.trim():"");
      const ids=nm?nameToIds.get(nameKeyOf(nm)):undefined; /* 判定67 */ if(ids&&ids.length===1)mark(ids[0]);
      // 判定72 名前だけカテゴリでもフラット親があれば親を使用中にする
      const pid=idKeyOf(c.parent_id)??parentIdByName(c.parent_name); if(pid!==null)mark(pid); // 判定78 parent_nameのみの親
      if(c.parent&&typeof c.parent==="object"){const pk=firstIdKey(c.parent.id,c.parent.category_id)??parentIdByName(hasVisibleText(c.parent.name)?c.parent.name:c.parent.category_name); if(pk!==null)mark(pk);}
      continue; }
    // 判定72 深さ上限で切らない。訪問済みオブジェクト・IDで循環を防ぐ
    let cur:any=c; const seenObj=new Set<any>(); const seenKey=new Set<string>();
    while(cur&&typeof cur==="object"&&!seenObj.has(cur)){ seenObj.add(cur);
      const k=firstIdKey(cur?.id,cur?.category_id);
      if(k!==null){ if(seenKey.has(k)&&!(cur.parent&&typeof cur.parent==="object"))break; seenKey.add(k); mark(k); }
      // 判定78 parent_name のみの親へも辿る（名前が一意な場合だけ）
      const nextParentId=cur?.parent_id??parentIdByName(cur?.parent_name);
      cur=cur?.parent&&typeof cur.parent==="object"?cur.parent:(nextParentId!==undefined&&nextParentId!==null?{id:nextParentId,parent_id:cur.parent_parent_id,parent_name:cur.parent_parent_name}:null); } } }
  const seen=new Set<string>(); const rows:any[]=[]; let missingId=0;
  // 判定66 同一IDの重複行で先行の空名に後行の正式名を潰されないよう名前を先に寄せる
  const nameById=new Map<string,string>();
  for(const c of categories){ const k=firstIdKey(c?.id,c?.category_id); if(k===null)continue;
    const nm=hasVisibleText(c?.name)?c.name.trim():(hasVisibleText(c?.category_name)?c.category_name.trim():""); // 判定72
    if(nm&&!nameById.has(k))nameById.set(k,nm); }
  for(const c of categories){ const k=firstIdKey(c?.id,c?.category_id);
    if(k!==null){ if(seen.has(k))continue; seen.add(k); if(used.has(k))continue; }
    else missingId++;
    rows.push({category_id:firstIdValue(c?.id,c?.category_id), // 判定67
      name:k!==null?(nameById.get(k)??""):(hasVisibleText(c?.name)?c.name.trim():(hasVisibleText(c?.category_name)?c.category_name.trim():""))}); } // #543 id欠落は個別扱い
  return {count:rows.length,categories:rows.slice(0,50),checked_items:items.length,missing_category_id_count:missingId,
    note:"取得範囲の商品に1件も付いていないカテゴリです（子カテゴリ使用中の親は空に数えません。数値IDの先行ゼロ・型違いは同一視します）。自動削除はしません（取得上限外の商品に付いている可能性を明示）。"};
}
export function variationPriceSpread(items:any[],ratioThreshold=3){
  if(!Number.isFinite(ratioThreshold)||ratioThreshold<=1) throw new Error("ratio_thresholdは1より大きい数値で指定してください。"); // #739
  const rows:any[]=[];
  for(const i of items){const allVars=Array.isArray(i.variations)?dedupedVariations(i.variations):[]; // 判定68 同一種重複行を二重計上しない
    const vars=allVars.filter((v:any)=>v&&typeof v==="object"&&(validNum(v.price)??0)>0); // #961 null要素で例外にしない
    if(vars.length<2)continue;const prices=vars.map((v:any)=>validNum(v.price)!);
    const min=prices.reduce((a:number,b:number)=>Math.min(a,b)),max=prices.reduce((a:number,b:number)=>Math.max(a,b)); // 判定67 spreadのスタック超過防止
    if(max/min>=ratioThreshold)rows.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),visible:i.visible===true?true:i.visible===false?false:null,min_price:min,max_price:max,
      ratio:Math.min(Number.MAX_VALUE,Math.round(max/min*100)/100),variation_count:allVars.length,priced_variation_count:vars.length});} // #740 variation_countは全種類数、価格ありは別開示 // 判定71 比率溢れでInfinity→JSON nullにしない
  rows.sort((a,b)=>(b.ratio-a.ratio)||(b.max_price-a.max_price)); // 判定71 上限張り付き同士でも並びを安定させる
  return {count:rows.length,ratio_threshold:ratioThreshold,items:rows.slice(0,50),
    note:"種類間で価格差が大きい商品です。サイズ差等で正当な場合もあるため、自動修正はしません。"};
}
export function hiddenWithStock(items:any[]){
  const eff=(i:any)=>effectiveStock(i); // #416
  // #848 小数・負在庫（種類相殺で正味正を含む）は通常の在庫金額へ混ぜず異常として分離する
  const anomalyOf=(i:any)=>{const a=stockAnomalies(i);return{decimal:a.decimal,negative:a.negative||hasNegativeStock(i),negative_units:a.negative_units};};
  const hidden=items.filter(i=>i.visible===false);
  const rows=hidden.filter(i=>{const a=anomalyOf(i);return eff(i)>0&&!a.decimal&&!a.negative;}).map(i=>({...brief(i),stock:eff(i)}))
    .sort((a,b)=>satMul(b.stock,Math.max(0,b.price??0))-satMul(a.stock,Math.max(0,a.price??0))||tieCmp(a,b)); // #740 負価格で並び順を反転させない（合計と同基準）
  const anomalyRows=hidden.filter(i=>{const a=anomalyOf(i);return a.decimal||a.negative;})
    .map(i=>{const a=anomalyOf(i);return{...brief(i),stock:eff(i),decimal_stock:a.decimal,negative_stock:a.negative,negative_stock_units:a.negative_units};});
  const unknownStock=rows.filter(r=>r.stock_unknown).length; const priceMissing=rows.filter(r=>r.price===null||r.price<0).length;
  const anomalyPositive=anomalyRows.filter(r=>r.stock>0).length;
  return {count:rows.length,total_stock_value:rows.reduce((s,r)=>satAdd(s,satMul(r.stock,Math.max(0,r.price??0))),0),stock_unknown_items:unknownStock,price_missing_value_items:priceMissing,total_is_lower_bound:unknownStock>0||priceMissing>0||anomalyPositive>0,items:rows.slice(0,50), // #684 #848
    decimal_stock_items:hidden.filter(i=>stockAnomalies(i).decimal).length,
    negative_stock_items:hidden.filter(i=>stockAnomalies(i).negative||hasNegativeStock(i)).length,
    stock_anomaly_items:anomalyRows.length,stock_anomaly_rows:anomalyRows.slice(0,50),
    note:"在庫があるのに非公開の商品です。売り逃しの確認用で、自動公開はしません。"+(unknownStock?`在庫不明${unknownStock}件を含むため在庫金額は既知分の下限です。`:"")+(priceMissing?`価格欠落・負価格${priceMissing}件の評価額を含まないため金額は下限です。`:"")+(anomalyRows.length?`小数・負在庫の非公開商品${anomalyRows.length}件は在庫金額に数えず stock_anomaly_rows に分離しています。`:"")};
}
export function dispatchChecklist(orders:any[]){
  const unknownStatusOrders=orders.filter(o=>undispatchedOrderState(o)==="unknown").length; // #764
  const rows=orders.filter(o=>undispatchedOrderState(o)==="pending") // #647 #725 #764 未知・完了ステータスを未発送に入れない
    .sort((a,b)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)) // #726 TZオフセット込みの実時刻順・不正日時は末尾 #720
    .map(o=>{const lines=pickOrderLines(o); // 判定65 無効要素だけの形状で正常明細を隠さない
      // #655 item_count は明細から再計算。負数・小数の数量/item_count は不明として開示
      const qtyOk=(d:any)=>{const q=quantityOf(d);return q!==null&&Number.isInteger(q)&&q>=0;};
      const knownQty=lines.filter((d:any)=>!isCancelled(d)&&qtyOk(d)).reduce((a,d)=>satAdd(a,quantityOf(d)!),0);
      // 判定63 負数量は「数量不明」ではなく負数量として分離開示する（packing/pickingと統一）
      const negLines=lines.filter((d:any)=>!isCancelled(d)&&(quantityOf(d)??0)<0);
      const unknownQty=lines.filter((d:any)=>!isCancelled(d)&&!qtyOk(d)).length; // 既存意味（負数量含む）を保持し、負数量は negative_quantity_* で追加開示
      // 判定65 空白・非文字列の unique_key は id へ、不正な ordered_at は created_at へ倒す
      return {order_key:uniqueKeyOf(o.unique_key)??idValue(o.id) /* 判定74 */, // 判定73 不可視のみはidへ倒す
        ordered_at:hasTimestamp(o.ordered_at)?o.ordered_at:(hasTimestamp(o.created_at)?o.created_at:(o.ordered_at??o.created_at??null)),
        total:orderTotal(o), // #599 欠落はnull
        item_count:lines.length?(unknownQty&&!knownQty?null:knownQty):validItemCount(o.item_count),
        item_count_unknown_lines:unknownQty,negative_quantity_lines:negLines.length,negative_quantity_units:negLines.reduce((a,d)=>satAdd(a,quantityOf(d)!),0),
        item_count_invalid:o.item_count!==null&&o.item_count!==undefined&&validItemCount(o.item_count)===null,
        steps:["明細と在庫を照合","梱包・送り状を作成","dispatch_orderはconfirm_target_idに注文キーを正確に再入力"]};});
  return {count:rows.length,shown:Math.min(rows.length,50),orders:rows.slice(0,50),unknown_status_orders:unknownStatusOrders, // #764
    total_missing_orders:rows.filter(r=>r.total===null).length,item_count_invalid_orders:rows.filter(r=>r.item_count_invalid).length,
    negative_quantity_lines:rows.reduce((a,r)=>satAdd(a,r.negative_quantity_lines),0),negative_quantity_units:rows.reduce((a,r)=>satAdd(a,r.negative_quantity_units),0),
    note:"未発送注文の作業チェックリストです。個人情報は含みません。発送処理自体は行いません。"
      +(unknownStatusOrders?`ステータスが未知・完了等の注文${unknownStatusOrders}件は未発送に入れず unknown_status_orders に分離しています。`:"")};
}
