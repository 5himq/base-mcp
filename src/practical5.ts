/** v0.0.22 候補195〜200: 検出ではなく成果物・計画・シミュレーション（全て読み取り/生成のみ）。 */
import { createHash } from "node:crypto";
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const round2=(n:number)=>Math.round(n*100)/100;

/** 195: 未発送注文の梱包明細（個人情報なし）を印刷用テキストで生成する。 */
export function packingSlipsMasked(orders:any[],details:Record<string,any>={}){
  const rows=orders.filter(o=>!o.dispatched&&!o.cancelled&&String(o.status??"")!=="cancelled")
    .sort((a,b)=>String(a.ordered_at??a.created_at??"").localeCompare(String(b.ordered_at??b.created_at??"")));
  const slips=rows.slice(0,50).map(o=>{
    const key=String(o.unique_key??o.id??"");
    const d=details[key]??o;
    const lines=(Array.isArray(d.items)?d.items:[]).map((it:any)=>({
      name:String(it.name??it.item_name??it.title??"商品"),quantity:(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1))),
      variation:String(it.variation_name??it.variation??"")}));
    const text=[`梱包明細 注文キー: ${key}`,`注文日時: ${o.ordered_at??o.created_at??"-"}`,
      ...lines.map((l:any)=>`- ${l.name}${l.variation?`（${l.variation}）`:""} x ${l.quantity}`),
      `合計点数: ${lines.reduce((s:number,l:any)=>s+l.quantity,0)}`].join("\n");
    return {order_key:key,total_quantity:lines.reduce((s:number,l:any)=>s+l.quantity,0),lines,text};
  });
  return {count:slips.length,slips,note:"個人情報（氏名・住所・メール）を含まない梱包用明細です。送り状は別途作成してください。発送処理は行いません。"};
}

/** 196: 売上目標との差から、残り日数で必要な1日売上・注文数を逆算する。 */
export function salesGoalGap(orders:any[],targetYen:number,remainingDays:number){
  const valid=orders.filter(o=>!o.cancelled&&String(o.status??"")!=="cancelled");
  const current=valid.reduce((s,o)=>s+num(o.total??o.total_price),0);
  const gap=Math.max(0,targetYen-current);
  const avg=valid.length?current/valid.length:0;
  return {target_yen:targetYen,current_yen:current,gap_yen:gap,remaining_days:remainingDays,
    required_per_day_yen:remainingDays>0?Math.ceil(gap/remainingDays):gap,
    average_order_yen:Math.round(avg),
    required_orders_total:avg>0?Math.ceil(gap/avg):null,
    required_orders_per_day:avg>0&&remainingDays>0?round2(gap/avg/remainingDays):null,
    achieved:gap===0,
    note:"期間内の注文合計（キャンセル除外）との差です。将来の売上を保証するものではありません。"};
}

/** 197: 価格変更の売上影響を、利用者が置いた弾力性前提でシミュレーションする。 */
export function priceChangeSimulator(items:any[],orders:any[],percent:number,elasticity=-1){
  const sold=new Map<string,number>();
  for(const o of orders){ if(o.cancelled||String(o.status??"")==="cancelled")continue;
    for(const it of (Array.isArray(o.items)?o.items:[])){
      const k=String(it.item_id??it.id??it.name??""); if(k) sold.set(k,(sold.get(k)??0)+(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1)))); } }
  const qtyFactor=Math.max(0,1+elasticity*(percent/100));
  const rows=items.filter(i=>num(i.price)>0).map(i=>{
    const q=sold.get(String(i.id))??sold.get(name(i))??0;
    const before=num(i.price)*q, after=Math.round(num(i.price)*(1+percent/100))*q*qtyFactor;
    return {item_id:i.id,name:name(i),price:num(i.price),new_price:Math.round(num(i.price)*(1+percent/100)),
      sold_quantity:q,before_yen:before,after_yen:Math.round(after),diff_yen:Math.round(after-before)};})
    .sort((a,b)=>Math.abs(b.diff_yen)-Math.abs(a.diff_yen));
  return {percent,elasticity,quantity_factor:round2(qtyFactor),
    total_before_yen:rows.reduce((s,r)=>s+r.before_yen,0),
    total_after_yen:rows.reduce((s,r)=>s+r.after_yen,0),
    total_diff_yen:rows.reduce((s,r)=>s+r.diff_yen,0),
    items:rows.slice(0,50),
    note:"弾力性は利用者の前提です。実際の需要反応は保証されません。価格は変更しません。"};
}

/** 198: 未発送注文へ現在庫を古い注文順に割り当てる計画を作る（在庫は変更しない）。 */
export function stockAllocationPlan(items:any[],orders:any[],details:Record<string,any>={}){
  const stock=new Map<string,number>(); const names=new Map<string,string>();
  for(const i of items){stock.set(String(i.id),num(i.stock));names.set(String(i.id),name(i));}
  const rows=orders.filter(o=>!o.dispatched&&!o.cancelled&&String(o.status??"")!=="cancelled")
    .sort((a,b)=>String(a.ordered_at??a.created_at??"").localeCompare(String(b.ordered_at??b.created_at??"")));
  const allocations:any[]=[]; const shortages:any[]=[];
  for(const o of rows.slice(0,50)){
    const key=String(o.unique_key??o.id??""); const d=details[key]??o;
    for(const it of (Array.isArray(d.items)?d.items:[])){
      const id=String(it.item_id??it.id??""); const need=(it.status==="cancelled"?0:Math.max(0,num(it.quantity??it.count??1)));
      const have=stock.get(id)??0; const allocated=Math.min(have,need);
      stock.set(id,have-allocated);
      const row={order_key:key,item_id:id||null,name:names.get(id)??String(it.name??""),needed:need,allocated,shortage:need-allocated};
      allocations.push(row); if(row.shortage>0)shortages.push(row);
    }
  }
  return {order_count:Math.min(rows.length,50),allocation_count:allocations.length,
    shortage_count:shortages.length,allocations,shortages,
    note:"古い注文順の割当計画です。在庫の予約・変更は行いません。明細が取得できない注文は割当対象になりません。"};
}

/** 199: カタログ書き出しの完全性確認用に、商品ごとのハッシュ目録を生成する。 */
export function catalogBackupManifest(items:any[]){
  const entries=items.map(i=>{
    const canonical=JSON.stringify({id:i.id,name:name(i),price:num(i.price),stock:num(i.stock),
      visible:Boolean(i.visible),identifier:String(i.identifier??"")});
    return {item_id:i.id,name:name(i),sha256:createHash("sha256").update(canonical).digest("hex")};
  }).sort((a,b)=>String(a.item_id).localeCompare(String(b.item_id),"ja",{numeric:true}));
  const root=createHash("sha256").update(entries.map(e=>e.sha256).join("\n")).digest("hex");
  return {item_count:entries.length,root_sha256:root,entries,
    note:"export_catalogの書き出しと一緒に保存すると、後日の改変・欠落確認に使えます。復元は行いません。"};
}

/** 200: 商品名・説明の整形案（全角空白・連続空白・誇大表現の除去）をプレビュー生成する。 */
export function itemCopyFixPreview(items:any[]){
  const banned=["絶対","必ず儲かる","No.1","ナンバーワン","日本一","最安値保証"];
  const clean=(s:string)=>{let out=s.replace(/　/g," ").replace(/[ \t]{2,}/g," ").trim();
    for(const b of banned)out=out.split(b).join(""); return out.replace(/[ \t]{2,}/g," ").trim();};
  const rows:any[]=[];
  for(const i of items){
    const beforeName=name(i), beforeDetail=String(i.detail??i.description??"");
    const afterName=clean(beforeName), afterDetail=clean(beforeDetail);
    if(afterName!==beforeName||afterDetail!==beforeDetail)
      rows.push({item_id:i.id,before_name:beforeName,after_name:afterName,
        detail_changed:afterDetail!==beforeDetail,
        after_detail_preview:afterDetail.slice(0,300)});
  }
  return {count:rows.length,items:rows.slice(0,50),
    note:"整形案のプレビューです。商品は更新しません。誇大表現の除去は候補であり、事実に基づく表現かは人間が確認してください。"};
}
