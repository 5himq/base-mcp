/** v0.20.0 候補175〜180: 実用性・安全性・導入容易性（全て読み取り/計画のみ）。 */
const num=(v:any)=>Number(v??0)||0;
const name=(i:any)=>String(i?.name??i?.title??"");
const csvCell=(v:unknown)=>{let s=v==null?"":String(v);if(/^[=+\-@\t\r]/.test(s))s=`'${s}`;return `"${s.replace(/"/g,'""')}"`;};

export function stocktakeSheet(items:any[],format="csv",onlyVisible=false){
  const src=onlyVisible?items.filter(i=>i.visible):items;
  const rows=src.map(i=>({item_id:i.id,name:name(i),identifier:i.identifier??"",system_stock:num(i.stock),counted_stock:"",difference:"",visible:i.visible??null}))
    .sort((a,b)=>String(a.identifier||a.name).localeCompare(String(b.identifier||b.name),"ja"));
  if(format==="csv"){const head=["item_id","name","identifier","system_stock","counted_stock","difference","visible"];
    return {format,count:rows.length,csv:[head,...rows.map(r=>head.map(h=>(r as any)[h]))].map(r=>r.map(csvCell).join(",")).join("\n"),
      note:"棚卸し表です。counted_stockに実数を入れてください。在庫は変更しません。CSV数式インジェクション対策済み。"};}
  return {format,count:rows.length,items:rows,note:"棚卸し表です。在庫は変更しません。"};
}

export function duplicateIdentifiers(items:any[]){
  const by=new Map<string,any[]>(); const missing:any[]=[];
  for(const i of items){const code=String(i.identifier??"").trim();
    if(!code){missing.push({item_id:i.id,name:name(i),visible:i.visible??null});continue;}
    by.set(code,[...(by.get(code)??[]),{item_id:i.id,name:name(i),visible:i.visible??null}]);}
  const duplicates=[...by].filter(([,v])=>v.length>1).map(([identifier,v])=>({identifier,count:v.length,items:v}));
  return {duplicate_count:duplicates.length,duplicates:duplicates.slice(0,50),missing_count:missing.length,missing:missing.slice(0,50),
    note:"商品コードの重複は棚卸し・CSV取込・差分照合の取り違え原因になります。自動修正はしません。"};
}

export function uncategorizedItems(items:any[]){
  const rows=items.filter(i=>!Array.isArray(i.categories)||i.categories.length===0)
    .map(i=>({item_id:i.id,name:name(i),price:num(i.price),stock:num(i.stock),visible:i.visible??null}))
    .sort((a,b)=>Number(b.visible)-Number(a.visible)||b.stock-a.stock);
  return {count:rows.length,visible_count:rows.filter(r=>r.visible).length,items:rows.slice(0,50),
    note:"取得範囲内でカテゴリ未設定の商品です。自動分類・自動追加はしません。"};
}

export function priceOutliers(items:any[],ratioThreshold=5){
  const prices=items.map(i=>num(i.price)).filter(p=>p>0).sort((a,b)=>a-b);
  if(prices.length<3)return {count:0,median_price:prices[0]??0,items:[],note:"価格のある商品が3件未満のため判定しません。"};
  const mid=Math.floor(prices.length/2);
  const median=prices.length%2?prices[mid]:(prices[mid-1]+prices[mid])/2;
  const rows=items.filter(i=>num(i.price)>0).map(i=>{const p=num(i.price);const ratio=p/median;
      return {item_id:i.id,name:name(i),price:p,ratio_to_median:Math.round(ratio*100)/100,
        suspicion:ratio>=ratioThreshold?"高すぎ（桁ミスの疑い）":ratio<=1/ratioThreshold?"安すぎ（桁ミスの疑い）":""};})
    .filter(r=>r.suspicion).sort((a,b)=>Math.abs(Math.log(b.ratio_to_median))-Math.abs(Math.log(a.ratio_to_median)));
  return {median_price:median,ratio_threshold:ratioThreshold,count:rows.length,items:rows.slice(0,50),
    note:"中央値から大きく外れた価格だけを返します。高額商品・セール品も混ざるため、自動修正はしません。"};
}

export function variationStockGaps(items:any[]){
  const rows:any[]=[];
  for(const i of items){const vars=Array.isArray(i.variations)?i.variations:[];if(!vars.length)continue;
    const varStock=vars.reduce((s:number,v:any)=>s+num(v.stock),0);const parent=num(i.stock);
    const zeroVars=vars.filter((v:any)=>num(v.stock)<=0).map((v:any)=>({variation_id:v.id??null,name:String(v.name??v.variation_name??"")}));
    if(varStock!==parent||(i.visible&&zeroVars.length))
      rows.push({item_id:i.id,name:name(i),visible:i.visible??null,parent_stock:parent,variations_stock_total:varStock,
        mismatch:varStock!==parent,zero_stock_variations:zeroVars});}
  return {count:rows.length,items:rows.slice(0,50),
    note:"商品在庫と種類在庫合計の不一致、公開中の種類在庫0を返します。取得範囲内の判定で、自動修正はしません。"};
}

const DANGER:Record<string,string>={delete_item:"BASE_MCP_ENABLE_DELETE",delete_category:"BASE_MCP_ENABLE_DELETE",
  delete_variation:"BASE_MCP_ENABLE_DELETE",delete_item_image:"BASE_MCP_ENABLE_DELETE",remove_item_from_category:"BASE_MCP_ENABLE_DELETE",
  set_item_visibility:"BASE_MCP_ENABLE_PUBLISH",dispatch_order:"BASE_MCP_ENABLE_DISPATCH_CANCEL",cancel_order:"BASE_MCP_ENABLE_DISPATCH_CANCEL",
  update_order_amounts:"BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",update_order_customer_email:"BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",
  update_order_shipping_address:"BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE",update_order_delivery_datetime:"BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE"};
const WRITE=new Set(["create_item_draft","update_item","update_stock","adjust_stock","clone_item_draft","create_category","update_category",
  "add_variation","update_variation","reorder_variations","create_upload_url","add_item_image","bulk_add_item_images","reorder_item_images",
  "add_item_to_category","reorder_item","reorder_category","bulk_update_stock","bulk_create_item_drafts","import_item_csv_drafts","set_shop_memo"]);
export function safeWritePlan(operations:string[]){
  const rows=operations.map(op=>{
    if(DANGER[op])return {operation:op,risk:"danger",required_env:["BASE_MCP_ENABLE_WRITE=1",`${DANGER[op]}=1`],
      required_args:["confirm=true","confirm_target_id（対象IDの正確な再入力）"],dry_run_first:true,
      advice:"まずconfirm省略でプレビューを見て、対象IDを声に出して照合してから実行してください。"};
    if(WRITE.has(op))return {operation:op,risk:"write",required_env:["BASE_MCP_ENABLE_WRITE=1"],
      required_args:["confirm=true"],dry_run_first:true,advice:"まずconfirm省略でプレビューを見てください。"};
    if(op.startsWith("notify_"))return {operation:op,risk:"external_send",required_env:["BASE_MCP_WEBHOOK_URL（Slack/Discord公式ホストのみ）"],
      required_args:["confirm=true","dry_run=false"],dry_run_first:true,advice:"まずdry_run=trueで本文を確認してください。"};
    return {operation:op,risk:"read_or_unknown",required_env:[],required_args:[],dry_run_first:false,
      advice:"読み取り系か未知の操作名です。recommend_toolsで正確なツール名を確認してください。"};
  });
  return {count:rows.length,operations:rows,executed:false,
    note:"計画のみです。何も実行しません。危険操作は既定無効で、フラグ・confirm・対象ID一致がすべて必要です。"};
}
