import { csvCell } from "./practical.js";
import { effectiveStock, hasVariationStock, stockUnknown, hasStockValue, stockAnomalies, hasNegativeStock, dedupedVariations } from "./stock.js";
import { validNum, idKeyOf, firstIdKey, firstIdValue, medianSorted, INVISIBLE_RE, hasVisibleText , satAdd , firstVisibleText , idValue , codeTextOf } from "./values.js"; // 判定70
/** v0.0.20 候補175〜180: 実用性・安全性・導入容易性（全て読み取り/計画のみ）。 */
const num=(v:any)=>validNum(v)??0;
const name=(i:any)=>hasVisibleText(i?.name)?i.name:(hasVisibleText(i?.title)?i.title:""); // 非文字列名を"[object Object]"等にしない・空名はtitleへ // 判定72 不可視のみは欠落

export function stocktakeSheet(items:any[],format="csv",onlyVisible=false){
  const src=onlyVisible?items.filter(i=>i.visible===true):items; // #477/#609
  // 判定61 種類相殺で正味が整数でも小数・負の構成要素を棚卸し行に明示する
  const rows=src.map(i=>{const a=stockAnomalies(i);return{item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),identifier:codeTextOf(i.identifier,i.code,i.sku) /* 判定77 sku別名 */ /* 判定74 */,system_stock:effectiveStock(i),stock_unknown:stockUnknown(i),decimal_stock:a.decimal,negative_stock:a.negative||hasNegativeStock(i),counted_stock:"",difference:"",visible:i.visible===true?true:i.visible===false?false:null};})
    .sort((a,b)=>String(a.identifier||a.name).localeCompare(String(b.identifier||b.name),"ja"));
  const unknownCount=rows.filter(r=>r.stock_unknown).length;
  const decimalCount=rows.filter(r=>r.decimal_stock).length,negativeCount=rows.filter(r=>r.negative_stock).length;
  if(format==="csv"){const head=["item_id","name","identifier","system_stock","stock_unknown","decimal_stock","negative_stock","counted_stock","difference","visible"]; // #606 stock_unknown列
    return {format,count:rows.length,stock_unknown_items:unknownCount,decimal_stock_items:decimalCount,negative_stock_items:negativeCount,csv:[head,...rows.map(r=>head.map(h=>(r as any)[h]))].map(r=>r.map(csvCell).join(",")).join("\n"),
      note:"棚卸し表です。counted_stockに実数を入れてください。stock_unknown=trueの行はsystem_stockが既知分の下限です。decimal_stock/negative_stock=trueの行は在庫データ異常として確認してください。在庫は変更しません。CSV数式インジェクション対策済み。"};}
  return {format,count:rows.length,stock_unknown_items:unknownCount,decimal_stock_items:decimalCount,negative_stock_items:negativeCount,items:rows,note:"棚卸し表です。在庫は変更しません。"};
}

export function duplicateIdentifiers(items:any[]){
  const by=new Map<string,any[]>(); const missing:any[]=[]; const invalid:any[]=[];
  for(const i of items){
    // 判定58: 非文字列 identifier（数値・真偽値・オブジェクト等）を文字列化して
    // 重複誤検出しない。欠落・空白文字列とは分けて invalid として開示する
    // 判定75 非文字列 identifier でも実コードの code 別名があればそちらで判定する
    if(i.identifier!==null&&i.identifier!==undefined&&typeof i.identifier!=="string"
      &&!((typeof i.code==="string"&&codeTextOf(i.code))||(typeof i.sku==="string"&&codeTextOf(i.sku)))){ // 判定77 sku別名の実コードでも判定する
      invalid.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),visible:i.visible??null});continue;}
    const code=typeof i.identifier==="string"||i.identifier===null||i.identifier===undefined
      ? codeTextOf(i.identifier,i.code,i.sku) /* 判定77 sku別名 */ : codeTextOf(i.code,i.sku); // 判定74 不可視のみidentifierでcodeを塞がない / 判定75 数値identifierは従来どおりinvalid側（code/sku実値がある場合のみそちらで判定）
    const codeKey=code; // 判定70/74 全角・不可視ゆれを除いた表示コードで重複検出する
    // 判定72 空白・不可視のみのコードは欠落として開示し、空キーで重複判定に入れない
    if(!codeKey){missing.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),visible:i.visible??null});continue;}
    const rowsForCode=by.get(codeKey)??[];
    const ik=firstIdKey(i.id,i.item_id) /* 判定77 */;
    if(ik!==null&&rowsForCode.some((r:any)=>idKeyOf(r.item_id)===ik))continue;
    by.set(codeKey,[...rowsForCode,{item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),visible:i.visible??null,_code:code}]);}
  const duplicates=[...by].filter(([,v])=>v.length>1).map(([,v])=>({identifier:v[0]._code,count:v.length,items:v.map(({_code,...r}:any)=>r)})); // 判定70
  return {duplicate_count:duplicates.length,duplicates:duplicates.slice(0,50),missing_count:missing.length,missing:missing.slice(0,50),
    invalid_identifier_count:invalid.length,invalid_identifiers:invalid.slice(0,50),
    note:"商品コードの重複は棚卸し・CSV取込・差分照合の取り違え原因になります。自動修正はしません。"
      +(invalid.length?`文字列でない商品コード${invalid.length}件は重複判定に入れず invalid_identifiers に開示しています。`:"")};
}

export function uncategorizedItems(items:any[]){
  // 判定58: 形状判定を analyzeCategories / emptyCategories と整合させる。
  // categories 欠落・非配列・空配列＝未設定。非空だが全要素が非オブジェクト
  // （null・数値・文字列）＝不正要素として未設定とは分けて開示する（#682）。
  const brief=(i:any)=>({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:validNum(i.price),stock:effectiveStock(i),stock_unknown:stockUnknown(i),visible:i.visible===true?true:i.visible===false?false:null});
  const sortRows=(rows:any[])=>rows.sort((a,b)=>(b.visible===true?1:0)-(a.visible===true?1:0)||b.stock-a.stock); // #609
  // #960 category_name/category単独形状は未設定に数えない（assortmentGapPlanと統一）
  const hasFallbackCat=(i:any)=> idKeyOf(i?.category_id)!==null // 判定64 category_id単独形状もカテゴリあり
    ||hasVisibleText(i?.category_name) // 判定72 不可視のみのカテゴリ名は未設定
    ||hasVisibleText(i?.category)
    ||(i?.category&&typeof i.category==="object"&&(firstIdKey(i.category.id,i.category.category_id)!==null
      ||hasVisibleText(i.category.name)
      ||hasVisibleText(i.category.category_name)))
;
  const rows=sortRows(items.filter(i=>(!Array.isArray(i.categories)||i.categories.length===0)&&!hasFallbackCat(i)).map(brief));
  // #853 {id:null,name:""} のような、IDも名前も無いオブジェクト要素も不正として開示する
  const isValidCat=(c:any)=>!!c&&typeof c==="object"&&!Array.isArray(c)
    &&(firstIdKey(c.id,c.category_id)!==null||hasVisibleText(c.name)
      ||hasVisibleText(c.category_name)); // #960 要素別名 // 判定72 不可視のみの名前は不正要素
  // 判定63 category_name/category 単独形状でカテゴリが定まる商品は、不正要素があっても
  // 「カテゴリ不正」商品に数えない（未設定でもない）。要素自体の不正は下の件数で開示する。
  const invalidRows=sortRows(items.filter(i=>Array.isArray(i.categories)&&i.categories.length>0
    &&i.categories.every((c:any)=>!isValidCat(c))&&!hasFallbackCat(i)).map(brief));
  const invalidElementItems=items.filter(i=>Array.isArray(i.categories)
    &&i.categories.some((c:any)=>!isValidCat(c))).length;
  return {count:rows.length,visible_count:rows.filter(r=>r.visible===true).length,unknown_count:rows.filter(r=>r.visible!==true&&r.visible!==false).length,items:rows.slice(0,50),
    invalid_category_count:invalidRows.length,invalid_category_items:invalidRows.slice(0,50),
    invalid_category_element_items:invalidElementItems,
    note:"取得範囲内でカテゴリ未設定の商品です。自動分類・自動追加はしません。"
      +(invalidRows.length?`カテゴリ要素が不正な商品${invalidRows.length}件は未設定に数えず invalid_category_items に開示しています。`:"")
      +(invalidElementItems>invalidRows.length?`有効なカテゴリと不正なカテゴリ要素（IDも名前も無い等）が混在する商品が${invalidElementItems-invalidRows.length}件あります。`:"")};
}

export function priceOutliers(items:any[],ratioThreshold=5){
  if(!Number.isFinite(ratioThreshold)||ratioThreshold<=1) throw new Error("ratio_thresholdは1より大きい数値で指定してください。"); // #739
  const prices=items.map(i=>validNum(i.price)).filter((p):p is number=>p!==null&&p>0).sort((a,b)=>a-b); const excludedPrice=items.length-prices.length;
  if(prices.length<3)return {count:0,shown:0,excluded_missing_or_invalid_price:excludedPrice,median_price:prices.length?medianSorted(prices):0,items:[], // 判定70
note:"価格のある商品が3件未満のため判定しません。価格欠落・不正・0以下の商品は excluded_missing_or_invalid_price に数えています。"}; // #966 早期returnでも除外件数を開示
  const median=medianSorted(prices); // 判定70 中央値の溢れ防止
  // 判定78 ratio_to_median を小数第2位丸めで0にしない。小さい比率は
  // 有効数字2桁で出し（例 0.0000012）、巨大比率は溢れさせない。
  const ratioDisplay=(ratio:number):number=>{
    if(!(ratio>0))return Number.MIN_VALUE; // 判定78 アンダーフローでも0にしない（正の最小値）
    if(ratio>=0.005)return Math.min(Number.MAX_VALUE,Math.abs(ratio)>=1e15?ratio:Math.round(ratio*100)/100); // 判定71 比率溢れでInfinity→JSON nullにしない
    return Number(ratio.toPrecision(2));};
  const rows=items.filter(i=>(validNum(i.price)??0)>0).map(i=>{const p=validNum(i.price)!;const ratio=p/median;
      return {item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),price:p,ratio_to_median:ratioDisplay(ratio), // 判定71/78
        suspicion:ratio>=ratioThreshold?"高すぎ（桁ミスの疑い）":ratio<=1/ratioThreshold?"安すぎ（桁ミスの疑い）":""};})
    .filter(r=>r.suspicion).sort((a,b)=>(Math.abs(Math.log(b.ratio_to_median))-Math.abs(Math.log(a.ratio_to_median)))||(b.price-a.price)); // 判定71 上限張り付き同士でも並びを安定させる
  return {median_price:median,ratio_threshold:ratioThreshold,count:rows.length,shown:Math.min(rows.length,50),excluded_missing_or_invalid_price:excludedPrice,items:rows.slice(0,50), // #966
    note:"中央値から大きく外れた価格だけを返します。高額商品・セール品も混ざるため、自動修正はしません。"};
}

export function variationStockGaps(items:any[]){
  const rows:any[]=[]; let invalidVariationsItems=0,invalidVariationElements=0; // #961 非配列・null要素を黙って落とさない
  const hasVal=(v:any)=>hasStockValue(v); // #598 空白/非数値/真偽値/配列は不明
  for(const i of items){if(i.variations!==null&&i.variations!==undefined&&!Array.isArray(i.variations)){invalidVariationsItems++;continue;} const vars=Array.isArray(i.variations)?dedupedVariations(i.variations):[]; invalidVariationElements=satAdd(invalidVariationElements,vars.filter((v:any)=>!v||typeof v!=="object"||Array.isArray(v)).length); // 判定63 配列要素も不正
    // 判定64 種類の有無で分岐する。種類なし商品は出さず、種類在庫が全て不明でも不整合検出から消さない
    const validVars=vars.filter((v:any)=>v&&typeof v==="object"&&!Array.isArray(v));
    if(!validVars.length)continue;
    const unknownStockVars=vars.filter((v:any)=>!hasVal(v?.stock)).length; // 判定67 null等の不正要素も在庫不明として数える（partial判定と一致させる）
    const allUnknown=vars.length>0&&unknownStockVars===vars.length; // 判定67
    const partial=vars.some((v:any)=>!hasVal(v?.stock)); // #539 一部欠落は不一致と確定しない（null要素も不明）
    const parentMissing=!hasVal(i.stock); // 判定52 親在庫欠落を0として不一致確定しない
    const varStock=vars.reduce((s,v)=>satAdd(s,(hasVal(v?.stock)?num(v.stock):0)),0);const parent=parentMissing?null:num(i.stock);
    const varBrief=(v:any)=>({variation_id:firstIdValue(v?.id,v?.variation_id),name:firstVisibleText(v?.name,v?.variation_name,v?.title) /* 判定77 */ /* 判定74 */}); // 判定67 空白名・無効IDは別名へ倒す
    const zeroVars=vars.filter((v:any)=>hasVal(v?.stock)&&num(v.stock)===0).map(varBrief); // #740 負在庫を在庫0種類に混ぜない
    const negativeVars=vars.filter((v:any)=>hasVal(v?.stock)&&num(v.stock)<0).map((v:any)=>({...varBrief(v),stock:num(v.stock)}));
    // 判定61 小数種類在庫も相殺で消さず開示する（合計が親と一致しても異常として出す）
    const decimalVars=vars.filter((v:any)=>hasVal(v?.stock)&&!Number.isInteger(num(v.stock))).map((v:any)=>({...varBrief(v),stock:num(v.stock)}));
    if((!partial&&!parentMissing&&varStock!==parent)||(i.visible===true&&(zeroVars.length||negativeVars.length||decimalVars.length))||partial||parentMissing) // #609 visible:"false"を公開扱いしない #740
      rows.push({item_id:firstIdValue(i.id,i.item_id) /* 判定77 item_id別名 */,name:name(i),visible:i.visible===true?true:i.visible===false?false:null,parent_stock:parent,parent_stock_missing:parentMissing,
        variations_stock_total:allUnknown?null:varStock, // 判定64 全不明の合計を0と確定しない
        variations_count:validVars.length,invalid_variation_elements:vars.length-validVars.length,unknown_stock_variations:unknownStockVars,
        variation_stock_unknown_all:allUnknown,variation_stock_unknown_partial:partial&&!allUnknown,
        mismatch:!partial&&!parentMissing&&varStock!==parent,stock_unknown:partial||parentMissing,zero_stock_variations:zeroVars,negative_stock_variations:negativeVars,decimal_stock_variations:decimalVars});}
  return {count:rows.length,shown:Math.min(rows.length,50),invalid_variations_items:invalidVariationsItems,invalid_variation_elements:invalidVariationElements,
    variation_stock_unknown_all_items:rows.filter(r=>r.variation_stock_unknown_all).length,
    variation_stock_unknown_partial_items:rows.filter(r=>r.variation_stock_unknown_partial).length,
    items:rows.slice(0,50),
    note:"商品在庫と種類在庫合計の不一致、公開中の種類在庫0を返します。親在庫・種類在庫が欠落している場合は不一致と確定せず stock_unknown として返します。取得範囲内の判定で、自動修正はしません。"};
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
    if(op==="switch_shop_profile")return {operation:op,risk:"profile_switch",required_env:[], // #502 切替は書き込みではないが以後の対象が変わる
      required_args:["confirm=true","profile（切替先プロファイル名）"],dry_run_first:true,
      advice:"BASE側のデータは変更しませんが、以後の全ツールの対象ショップが変わります。切替後は list_shop_profiles で active を確認し、書き込み時は confirm_profile の一致を必須としてください。"};
    if(op==="clear_cache")return {operation:op,risk:"local_cache",required_env:[], // #502 ローカルキャッシュのみ
      required_args:[],dry_run_first:false,
      advice:"このプロセスの応答キャッシュだけを消去します。BASE側のデータは変更せず、確認も不要です。次回取得で最新状態を取り直します。"};
    if(DANGER[op])return {operation:op,risk:"danger",required_env:["BASE_MCP_ENABLE_WRITE=1",`${DANGER[op]}=1`],
      required_args:["confirm=true","confirm_target_id（対象IDの正確な再入力）","confirm_profile（プロファイル使用時は対象プロファイル名の一致）"],dry_run_first:true, // #579
      advice:"まずconfirm省略でプレビューを見て、対象IDを声に出して照合してから実行してください。プロファイル使用時は confirm_profile が現在の対象ショップと一致しないと実行されません。保護ID（BASE_MCP_PROTECTED_ITEM_IDS / BASE_MCP_PROTECTED_CATEGORY_IDS）に含まれる対象は実行できません。書き込み予算（BASE_MCP_MAX_WRITES_PER_SESSION）を超えた場合も実行されません。"}; // #579
    if(WRITE.has(op))return {operation:op,risk:"write",required_env:["BASE_MCP_ENABLE_WRITE=1"],
      required_args:["confirm=true"],dry_run_first:true,advice:"まずconfirm省略でプレビューを見てください。"};
    if(["notify_low_stock","notify_undispatched","notify_daily_sales"].includes(op))return {operation:op,risk:"external_send",required_env:["BASE_MCP_WEBHOOK_URL（Slack/Discord公式ホストのみ）"], // #579 未知のnotify_*を外部送信に分類しない
      required_args:["confirm=true","dry_run=false"],dry_run_first:true,advice:"まずdry_run=trueで本文を確認してください。"};
    return {operation:op,risk:"read_or_unknown",required_env:[],required_args:[],dry_run_first:false,
      advice:"読み取り系か未知の操作名です。recommend_toolsで正確なツール名を確認してください。"};
  });
  return {count:rows.length,operations:rows,executed:false,
    note:"計画のみです。何も実行しません。危険操作は既定無効で、フラグ・confirm・対象ID一致がすべて必要です。"};
}
