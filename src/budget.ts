/** #421 書き込み予算の返却判定。全件失敗でも結果不明（実行されたか不明）が
 * 含まれる場合は返却しない（返却すると上限を突破して再実行できてしまう）。 */
const UNKNOWN_RE=/結果不明|結果(が|は)不明|実行されたかどうかは不明|実行されたか(どうか)?(は)?不明|届いたかどうか(は)?不明|届いたか不明|送信されたかどうか不明|送信結果(が|は)?不明|到達(したか|したかどうか)?(は)?不明|通知が届いたかどうか|再送すると重複|Webhook送信失敗: HTTP 5\d\d|送信済み|outcomeUnknown|応答が大きすぎる|タイムアウト|ネットワークエラー|接続(が|に)?(切断|失敗)|応答がありません|応答なし|HTTP 5\d\d|\b5\d\d (Bad Gateway|Internal Server Error|Service Unavailable|Gateway Timeout)|一部(送信|実行|成功|失敗)|部分的に(成功|完了|実行|送信)|半分(成功|完了)|\d+\s*\/\s*\d+\s*(成功|完了|送信)|partially\s+succeeded|partial\s+success|成功しました|実行済みかもしれません|timeout|timed\s+out|network\s+error|connection\s+(reset|closed|failed)|unknown\s+outcome|outcome\s+unknown|HTTP\s+3\d\d|connection\s+refused|socket\s+hang\s+up|fetch\s+failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|service\s+unavailable|upstream\s+error|通信エラー|接続できません|結果を確認できません|応答が返りません|処理が完了したか不明|already\s+(sent|delivered|executed|completed|processed)|届いている可能性|処理済みかもしれません|完了している可能性|二重送信の恐れ|重複する恐れ|送信された可能性|実行された可能性|届いた可能性|connection\s+dropped|socket\s+closed|upstream\s+unavailable|応答が途中で切れ|送信できたか(分かりません|不明)|実行できたか(分かりません|不明)|完了したか確認できません|一部だけ(完了|成功)|\d+件(は)?(送信|成功|完了)しました|bad gateway|deadline exceeded|connection (aborted|terminated|interrupted)|network unreachable|host unreachable|dns resolution failed|socket error|broken pipe|premature close|response truncated|incomplete response|no response from server|server did not respond|通信が途絶え|接続が途中で切れ|送信中に切断|完了したかどうか分かりません|実行されたか確認できません|届いたか確認できません|途中まで送信しました|処理中です|受付済み|キューに入り|応答が遅すぎ|in progress|queued for processing|accepted for processing|一部は完了|送信は完了しています|処理は完了しました|完了した可能性|実行されたかもしれません|結果は分かりません|成否は不明|成功したかどうか分かりません|応答が途中で途切れ|接続がリセットされ|サーバーが応答しません|リクエストは受理され|キューに登録され|応答が途中で途絶え|サーバーからの返事がありません|リクエストが届いたか分かりません|完了したかどうかは分かりません|送信できたかどうか不明|途中で接続が切れ|応答を受信できません|結果の確認が取れません|実行の有無が不明|反映されたかどうか不明|二重に実行される恐れ|再実行すると重複する可能性|一部は反映済み|途中まで処理され|半分ほど完了|件は完了し、残りは不明|response was cut off|server stopped responding|could not confirm the outcome|outcome could not be verified|may have been processed|unclear whether it succeeded|partially applied|some items were updated|half of the items succeeded|connection lost mid-request|reply never arrived|no confirmation received|status unknown|result indeterminate|execution status unclear|may or may not have been sent|possibly delivered|likely processed|probably succeeded|おそらく完了|たぶん送信済み|完了したと思われ|送信された模様|処理が進行中|非同期で実行中|完了通知待ち|審査中です|承認待ちです|保留中です|一時停止中です|再試行中です|リトライ中です/i; // 判定73 結果不明・進行中の言い換えも返却しない // 判定72 完了・結果不明・受理の言い換えも返却しない // 判定70 処理中・受付済み・キュー投入も結果不明 // 判定69 接続断・応答不完全・確認不能の言い換え // 判定68 接続断・完了不明・一部完了の言い換え // 判定66 結果不明・実行済みの言い換え // 判定65 英語・日本語の結果不明文言 // #465/#856／判定62 助詞入り文言／判定63 タイムアウト・接続断・5xx・部分成功文言も返却しない
export function writeBudgetRefund(text:string,isError:boolean|undefined):boolean{
  const txt=(text??"").replace(/^予期しないエラーが発生しました: /, ""); // 判定74 err接頭辞を除いて接頭辞判定する
  // 判定74: 接頭辞がゲート/保護IDでも、後段に成功を主張する矛盾文があれば返却しない
  const CONTRADICTION_RE=/成功しました|完了しました|実行しました|送信しました|削除しました|変更しました|反映しました|発送しました|キャンセルしました|返金しました|登録しました|保存しました|更新しました|作成しました|通知しました|処理しました|適用しました|確定しました|公開しました|承認しました|\b(deleted|executed|completed|finished|sent|delivered|processed|shipped|cancelled|canceled|refunded|published|updated|created)\s+(successfully|ok)\b|\bsuccessfully\s+(deleted|executed|completed|sent|delivered|processed|shipped|cancelled|canceled|refunded|published|updated|created)\b|\b(was|has been|have been)\s+(deleted|executed|completed|sent|delivered|processed|shipped|cancelled|canceled|refunded|published|updated|created)\b/i;
  // 判定77: 成功文言はゲート接頭辞の有無によらず返却しない（本文・JSONの
  // note・入れ子のどこにあっても、executed:false等と矛盾する成功主張として扱う）。
  if(CONTRADICTION_RE.test(txt))return false;
  if(isError&&!UNKNOWN_RE.test(txt)&&!CONTRADICTION_RE.test(txt)&&/^(実行しませんでした。|書き込みは無効です|Read-Only安全モード|商品ID( \d+)? は ?.*保護されている|カテゴリID( \d+)? は ?.*保護されている|保護されているため実行しませんでした|セッション書き込み上限|BASE_MCP_MAX_WRITES_PER_SESSION は)/.test(txt))return true; // #574 保護IDを再掲しないエラー文でも返却判定を維持
  let parsed:any=null; try{parsed=JSON.parse(txt);}catch{/* 非JSON */}
  if(parsed&&typeof parsed==="object"){
    const isTrue=(v:any)=>v===true||v===1||(typeof v==="string"&&["true","yes","on"].includes(v.trim().toLowerCase())); // 判定64 文字列"true"／判定65 数値1・yes・onも真として扱う
    const isFalse=(v:any)=>v===false||v===0||(typeof v==="string"&&["false","no","off"].includes(v.trim().toLowerCase())); // 判定67 dry_run/executedの文字列・数値の偽形
    // 判定75: 深さ9以上の入れ子にある成功証拠（sent:true等）も見逃さない。
    // 再帰でなく明示スタックの反復走査とし、総ノード予算で打ち切る。
    // 予算超過時は証拠の有無を確定できないため返却しない（fail-closed）。
    {
      const stems75 = new Set(["done","finished","complete","completed","success","succeeded","successful","ok","sent","delivered","executed","processed","shipped","dispatched","cancelled","canceled","refunded","paid","published","deleted","created","updated","notified","archived","fulfilled","applied","confirmed","registered","saved","modified","stored","written","verified","handled","inserted","removed","changed","affected","accepted","submitted","queued","pending","in_progress","processing","partial","partially_completed","partially_succeeded","partial_success","unpublished"]);
      const statusKeys75 = new Set(["status","state","outcome","result","phase","stage","progress","delivery_status","notification_status"]);
      const norm75 = (k: string) => k.trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[-\s]+/g, "_");
      const num75 = (v: any) => typeof v === "number" ? v : (typeof v === "string" && /^\d+(\.\d+)?\s*(件|items?|rows?)?$/.test(v.trim()) ? parseFloat(v) : undefined);
      const evidence75 = (o: Record<string, unknown>): boolean => {
        for (const [rawK, val] of Object.entries(o)) {
          const k = norm75(rawK);
          if (statusKeys75.has(k) && typeof val === "string" && stems75.has(norm75(val).replace(/[.!。！]+$/, ""))) return true;
          if (k === "error" && typeof val === "string" && (UNKNOWN_RE.test(val) || /already\s+(sent|delivered|executed|completed|processed)|request\s+accepted|http\s*202|送信済み|処理は完了|完了しています|gateway\s+timeout|http\/1\.1\s+5\d\d/i.test(val))) return true;
          if (["outcome_unknown","result_unknown","delivery_unknown","indeterminate","timed_out"].includes(k) && isTrue(val)) return true;
          if ((k === "http_status" || k === "status_code") && ((typeof val === "number" && val >= 200 && val < 300) || (typeof val === "string" && /^2\d\d(\s|$)/.test(val.trim())))) return true;
          if (k.endsWith("_at") && ((typeof val === "string" && val.trim() !== "" && (stems75.has(k.slice(0, -3)) && !["created","updated","ok","success"].includes(k.slice(0, -3)))) || (typeof val === "number" && val > 0) || val === true)) return true;
          if (["success_rate","completion_rate","progress_percent","progress_rate"].includes(k) && (num75(val) ?? 0) > 0) return true;
          // 件数形: sent_count / total_sent / items_sent / sent_items 等
          const countStem = k.replace(/_(count|total|items|rows)$/, "").replace(/^(total|items|rows)_/, "");
          if (countStem !== k && stems75.has(countStem) && (num75(val) ?? 0) > 0) return true;
          if (["succeeded_count","successes","items_sent","items_deleted","orders_cancelled","orders_canceled","refunds_issued","notifications_sent","chunks_delivered","sent_chunks","chunks_sent","notified_chunks","delivered_count","partial_sent"].includes(k)
            && ((num75(val) ?? 0) > 0 || isTrue(val) || (Array.isArray(val) && val.length > 0))) return true;
          if (stems75.has(k) && (isTrue(val) || (num75(val) ?? 0) > 0 || (typeof val === "string" && stems75.has(norm75(val))))) return true;
          if (isTrue(val)) { for (const stem of stems75) if (k.endsWith(`_${stem}`)) return true; }
        }
        return false;
      };
      let nodes75 = 0;
      const stack75: unknown[] = [parsed];
      let budgetExceeded75 = false;
      while (stack75.length > 0) {
        const cur = stack75.pop();
        if (cur === null || typeof cur !== "object") continue;
        if (++nodes75 > 100_000) { budgetExceeded75 = true; break; }
        if (!Array.isArray(cur) && evidence75(cur as Record<string, unknown>)) return false;
        for (const v of Object.values(cur as Record<string, unknown>)) {
          if (v !== null && typeof v === "object") stack75.push(v);
        }
      }
      if (budgetExceeded75) return false;
    }
    // 判定75: 明細errorの結果不明文言（ok:false無し）・日本語/複合/句読点付き状態・
    // 数値/真偽の*_at・「1件」形式の件数・202状態でも返却しない
    {
      let nodes75=0;
      const status75=(v:any)=>typeof v==="string"?v.trim().toLowerCase().replace(/[.!。！]+$/,"").replace(/[\s-]+/g,"_"):"";
      const done75=new Set(["done","completed","success","succeeded","sent","delivered","executed","finished","complete","done_ok","successfully_completed","completed_successfully","完了","成功","送信済み","実行済み","発送済み","処理完了","送信完了","202","202_accepted","accepted_202"]);
      const scan75=(v:any,depth:number):boolean=>{
        if(depth>8||nodes75++>5000||v===null||typeof v!=="object")return false;
        if(Array.isArray(v))return v.some((x)=>scan75(x,depth+1));
        for(const [k,val] of Object.entries(v)){
          const nk=k.trim().replace(/([a-z0-9])([A-Z])/g,"$1_$2").toLowerCase().replace(/[\s-]+/g,"_"); // 判定76 camelCaseキー（sentCount等）も判定する
          if(["status","state","outcome","result","phase","stage","progress"].includes(nk)&&done75.has(status75(val)))return true;
          if(nk==="error"&&typeof val==="string"&&(UNKNOWN_RE.test(val)||/already\s+(sent|delivered|executed|completed|processed)|request\s+accepted|http\s*202|送信済み|処理は完了|完了しています|gateway\s+timeout|http\/1\.1\s+5\d\d/i.test(val)))return true;
          if(nk.endsWith("_at")&&(typeof val==="number"&&val>0||val===true))return true;
          if(/(^|_)(sent|succeeded|success|completed|done|executed|delivered|processed)(_count|_total)?$/.test(nk)&&typeof val==="string"&&/^\d+\s*(件|items?|rows?)?$/.test(val.trim())&&parseInt(val,10)>0)return true;
          if(nk==="outcome"&&status75(val)==="unknown")return true;
          if(["outcome_unknown","result_unknown","delivery_unknown","indeterminate","timed_out"].includes(nk)&&isTrue(val))return true; // 判定76 outcomeUnknown等の入れ子表示
        }
        return Object.values(v).some((x)=>scan75(x,depth+1));
      };
      if(scan75(parsed,0))return false;
    }
    // 判定73: 適用/確定/登録/保存/変更済みの別名（状態・真偽・件数・時刻・進捗率）と
    // ハイフン/空白区切りの状態表記でも返却しない（executed:falseと矛盾する成功表示を見落とさない）
    {
      const done73=["applied","confirmed","registered","saved","modified","stored","written","verified","in-progress","in progress","partially-completed","partially completed","partially-succeeded","partially succeeded"];
      const true73=["applied","modified","confirmed","verified","registered","saved","stored","written"];
      const count73=["modified_count","changed","affected_rows","rows_affected","records_updated","orders_shipped","refunds","notifications","delivered_chunks"];
      const at73=["saved_at","registered_at","applied_at","modified_at","confirmed_at"];
      const rate73=["success_rate","completion_rate","progress_percent"];
      const num73=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+(\.\d+)?$/.test(v.trim())?Number(v):undefined);
      let nodes73=0;
      const scan73=(v:any,depth:number):boolean=>{
        if(depth>8||nodes73++>5000||v===null||typeof v!=="object")return false;
        if(Array.isArray(v))return v.some((x)=>scan73(x,depth+1));
        for(const k of true73)if(isTrue(v[k]))return true;
        for(const k of [...count73,...rate73])if((num73(v[k])??0)>0)return true;
        for(const k of ["status","state","outcome","result","phase","stage","progress"])if(typeof v[k]==="string"&&done73.includes(v[k].trim().toLowerCase()))return true;
        for(const k of at73)if(typeof v[k]==="string"&&v[k].trim()!=="")return true;
        return Object.values(v).some((x)=>scan73(x,depth+1));
      };
      if(scan73(parsed,0))return false;
    }
    // 判定74: done/finished/complete/success/ok/sent等の汎用キー走査（真偽・件数・
    // 時刻・状態値、ハイフン/空白/大文字ゆれ含む）。executed:falseと矛盾する
    // 成功表示がどの入れ子にあっても返却しない。
    {
      const stems74=["done","finished","complete","completed","success","succeeded","successful","ok","sent","delivered","executed","processed","shipped","dispatched","cancelled","canceled","refunded","paid","published","deleted","created","updated","notified","archived","fulfilled","applied","confirmed","registered","saved","modified","stored","written","verified","handled","inserted","removed","changed","affected","accepted","submitted","queued","pending","in_progress","partial","partially_completed","partially_succeeded"];
      const atStems74=stems74.filter((x)=>x!=="created"&&x!=="updated"&&x!=="ok"&&x!=="success");
      const norm74=(k:string)=>k.trim().replace(/([a-z0-9])([A-Z])/g,"$1_$2").toLowerCase().replace(/[-\s]+/g,"_"); // 判定76 camelCaseキー（completedAt等）も判定する
      const num74=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+(\.\d+)?$/.test(v.trim())?Number(v):undefined);
      let nodes74=0;
      const scan74=(v:any,depth:number):boolean=>{
        if(depth>8||nodes74++>5000||v===null||typeof v!=="object")return false;
        if(Array.isArray(v))return v.some((x)=>scan74(x,depth+1));
        for(const [rawK,val] of Object.entries(v)){
          const k=norm74(rawK);
          if(["status","state","outcome","result","phase","stage","progress","delivery_status","notification_status"].includes(k)&&typeof val==="string"&&stems74.includes(norm74(val)))return true;
          for(const stem of stems74){
            if(k===stem&&(isTrue(val)||(num74(val)??0)>0||(typeof val==="string"&&stems74.includes(norm74(val)))))return true;
            if((k===`${stem}_count`||k===`${stem}_total`||k===`total_${stem}`||k===`${stem}_items`||k===`items_${stem}`||k===`${stem}_rows`||k===`rows_${stem}`)&&(num74(val)??0)>0)return true;
            if(k.endsWith(`_${stem}`)&&isTrue(val))return true;
          }
          for(const stem of atStems74)if(k===`${stem}_at`&&typeof val==="string"&&val.trim()!=="")return true;
          if((k==="success_rate"||k==="completion_rate"||k==="progress_percent"||k==="progress_rate")&&(num74(val)??0)>0)return true;
        }
        return Object.values(v).some((x)=>scan74(x,depth+1));
      };
      if(scan74(parsed,0))return false;
    }
    // 判定72: 成功件数の別名・部分完了・ok文字列・sent数値文字列・HTTP状態文字列でも返却しない
    {
      const aliasCounts72=["succeeded_count","successes","successful","items_sent","items_deleted","orders_cancelled","orders_canceled","refunds_issued","notifications_sent","chunks_delivered","total_success","total_succeeded"];
      const doneStr72=["success","succeeded","ok","completed","done","sent","delivered","executed","processed","finished","complete","partially_completed","partially_complete","partial_completed","successful"];
      const num72=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+$/.test(v.trim())?Number(v):undefined);
      let nodes72=0;
      const scan72=(v:any,depth:number):boolean=>{
        if(depth>8||nodes72++>5000||v===null||typeof v!=="object")return false;
        if(Array.isArray(v))return v.some((x)=>scan72(x,depth+1));
        for(const k of aliasCounts72){const x=v[k];if((num72(x)??0)>0||isTrue(x)||(Array.isArray(x)&&x.length>0)||(typeof x==="string"&&doneStr72.includes(x.trim().toLowerCase())))return true;}
        if(isTrue(v.partially_completed)||(num72(v.partially_completed)??0)>0)return true;
        for(const k of ["status","state","outcome","result","phase","stage","progress","ok","success"])if(typeof v[k]==="string"&&doneStr72.includes(v[k].trim().toLowerCase()))return true;
        if((num72(v.sent)??0)>0)return true; // results明細・入れ子のsent:"1"等
        if([v.http_status,v.status_code].some((x:any)=>(typeof x==="number"&&x>=200&&x<300)||(typeof x==="string"&&/^2\d\d(\s|$)/.test(x.trim()))))return true; // "201 Created"等
        return Object.values(v).some((x)=>scan72(x,depth+1));
      };
      if(scan72(parsed,0))return false;
    }
    // 判定71: 深い入れ子・別名配列（orders/notifications/executions等）の成功表示も
    // 返却しない（executed:false等の返却トリガーと矛盾する成功表示を見落とさない）。
    {
      const doneStates71=["success","succeeded","ok","completed","done","sent","delivered","executed","processed","finished","complete","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","created","updated","deleted","notified","archived","unpublished","accepted","submitted","queued","pending","in_progress","processing","partial","partially_succeeded"];
      const trueKeys71=["ok","success","executed","completed","done","sent","delivered","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","notified","created","updated","deleted","processed","partial","partial_success"];
      const countKeys71=["succeeded","success_count","ok_count","completed_count","processed_count","sent_count","updated_count","created_count","deleted_count","cancelled_count","canceled_count","refunded_count","shipped_count","dispatched_count","fulfilled_count","paid_count","archived_count","sent_chunks","chunks_sent","notified_count","applied_count","changed_count","inserted_count","removed_count","handled_count","done_count","finished_count","complete_count","executed_count","partial_sent"];
      const atKeys71=["sent_at","delivered_at","completed_at","executed_at","finished_at","processed_at","notified_at","published_at","deleted_at","shipped_at","dispatched_at","cancelled_at","canceled_at","refunded_at","paid_at","fulfilled_at","archived_at"];
      let nodes=0;
      const deepDone=(v:any,depth:number):boolean=>{
        if(depth>8||nodes++>5000||v===null||typeof v!=="object")return false;
        if(Array.isArray(v))return v.some((x)=>deepDone(x,depth+1));
        for(const k of trueKeys71)if(isTrue(v[k]))return true;
        for(const k of countKeys71){const n=typeof v[k]==="number"?v[k]:(typeof v[k]==="string"&&/^\d+$/.test(v[k].trim())?Number(v[k]):0);if(n>0)return true;}
        for(const k of ["status","state","outcome","result","phase","stage","progress"])if(doneStates71.includes(String(v[k]??"").trim().toLowerCase()))return true;
        for(const k of atKeys71)if(typeof v[k]==="string"&&v[k].trim()!=="")return true;
        if([v.http_status,v.status_code].some((x:any)=>(typeof x==="number"||(typeof x==="string"&&/^\d+$/.test(x.trim())))&&Number(x)>=200&&Number(x)<300))return true;
        return Object.values(v).some((x)=>deepDone(x,depth+1));
      };
      // トップレベル自体の成功表示は既存判定に委ね、入れ子分だけをここで見る
      // （dry_runプレビューのトップレベルexecuted:false等を成功と誤認しない）。
      const nestedValues=Array.isArray(parsed)?parsed:Object.values(parsed);
      if(nestedValues.some((v)=>v!==null&&typeof v==="object"&&deepDone(v,0)))return false;
    }
    // 判定67: トップレベルが明細配列そのものの場合も成功明細を見落とさない
    const results=Array.isArray(parsed)?parsed:(Array.isArray(parsed.results)?parsed.results:[]);
    // 判定68: data.results / summary / result / items等の入れ子に成功明細・件数があっても返却しない
    if(!Array.isArray(parsed)){
      // 判定70: data.data.results / payload.items / data.summary / meta.counts等、
      // 2階層までの入れ子明細・集計箱も成功表示として見る（発送/取消/返金等の状態別名含む）
      const isBox=(b:any)=>b&&typeof b==="object"&&!Array.isArray(b);
      const boxes1=[parsed,parsed.data,parsed.payload,parsed.response,parsed.output,parsed.meta,parsed.info].filter(isBox);
      const boxes=[...boxes1,...boxes1.flatMap((b:any)=>[b.data,b.payload,b.response,b.output,b.meta,b.info])].filter(isBox);
      const nestedArrays=boxes.flatMap((b:any)=>[b.results,b.items,b.details,b.entries,b.rows,b.list,b.records]).filter(Array.isArray);
      const nestedRows=nestedArrays.flat();
      const doneStates=["success","succeeded","ok","completed","done","sent","delivered","executed","processed","finished","complete","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","created","updated","deleted","notified","archived","unpublished"];
      const doneAts=(r:any)=>[r.sent_at,r.delivered_at,r.completed_at,r.executed_at,r.finished_at,r.processed_at,r.notified_at,r.published_at,r.deleted_at,r.shipped_at,r.dispatched_at,r.cancelled_at,r.canceled_at,r.refunded_at,r.paid_at,r.fulfilled_at,r.archived_at].some((v:any)=>typeof v==="string"&&v.trim()!=="");
      const rowDone=(r:any)=>r&&typeof r==="object"&&(isTrue(r.ok)||isTrue(r.success)||isTrue(r.executed)||isTrue(r.completed)||isTrue(r.done)||isTrue(r.sent)||isTrue(r.delivered)||isTrue(r.shipped)||isTrue(r.dispatched)||isTrue(r.cancelled)||isTrue(r.canceled)||isTrue(r.refunded)||isTrue(r.fulfilled)||isTrue(r.paid)||[r.status,r.state,r.outcome,r.result,r.phase,r.stage,r.progress].some((v:any)=>doneStates.includes(String(v??"").trim().toLowerCase()))||doneAts(r));
      if(nestedRows.some(rowDone))return false;
      const numNested=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+$/.test(v.trim())?Number(v):undefined);
      const countKeys=["succeeded","success","success_count","ok_count","completed_count","processed_count","sent_count","updated_count","created_count","deleted_count","cancelled_count","canceled_count","refunded_count","shipped_count","dispatched_count","fulfilled_count","paid_count","archived_count","sent","delivered","processed","handled","done","finished","completed","executed","notified","published","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","archived"];
      const boxDone=(box:any)=>isBox(box)&&(countKeys.some((k)=>(numNested(box[k])??0)>0)||isTrue(box.ok)||isTrue(box.success)||isTrue(box.executed)||isTrue(box.completed)||isTrue(box.sent)||isTrue(box.delivered)||isTrue(box.shipped)||isTrue(box.dispatched)||isTrue(box.cancelled)||isTrue(box.canceled)||isTrue(box.refunded)||isTrue(box.fulfilled)||isTrue(box.paid)||isTrue(box.processed));
      for(const b of boxes){ if(boxDone(b.summary)||boxDone(b.counts)||boxDone(b.totals)||boxDone(b.stats)||boxDone(b.metrics)||boxDone(b.result))return false; }
      for(const box of [parsed.counts,parsed.totals,parsed.stats,parsed.metrics,parsed.data,parsed.meta,parsed.info]){ if(boxDone(box))return false; }
    }
    // 判定63: 成功明細の別名形（status成功・ok文字列）でも返却しない
    // 判定67: ok/successの1・yes形、statusの数値文字列"200"でも返却しない
    if(results.some((r:any)=>isTrue(r)||(typeof r==="string"&&["success","succeeded","ok","completed","done","sent","delivered","executed","processed","finished","complete","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","created","updated","deleted","notified","archived","unpublished","accepted","submitted","queued","pending","in_progress","processing","partial","partially_succeeded"].includes(r.trim().toLowerCase()))||(r&&(isTrue(r.ok)||isTrue(r.success)||isTrue(r.executed)||isTrue(r.completed)||isTrue(r.done)||isTrue(r.sent)||isTrue(r.delivered)||isTrue(r.published)||isTrue(r.notified)||isTrue(r.created)||isTrue(r.updated)||isTrue(r.deleted)||[r.status,r.state,r.outcome,r.result,r.phase,r.stage,r.progress].some((v:any)=>["success","succeeded","ok","completed","done","accepted","submitted","queued","pending","in_progress","processing","partial","partially_succeeded","sent","delivered","executed","processed","finished","complete","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","created","updated","deleted","notified","archived","unpublished"].includes(String(v??"").trim().toLowerCase()))||[r.sent_at,r.delivered_at,r.completed_at,r.executed_at,r.finished_at,r.processed_at,r.notified_at,r.published_at,r.deleted_at,r.shipped_at,r.dispatched_at,r.cancelled_at,r.canceled_at,r.refunded_at,r.paid_at,r.fulfilled_at,r.archived_at].some((v:any)=>typeof v==="string"&&v.trim()!=="")||[r.http_status,r.status_code,r.status].some((v:any)=>(typeof v==="number"||(typeof v==="string"&&/^\d+$/.test(v.trim())))&&Number(v)>=200&&Number(v)<300)))))return false; // 判定79-84 明細スカラー成功形も返却しない（候補1730） // #721/判定66 明細の成功別名・HTTP成功
    if(typeof parsed.created==="number"&&parsed.created>0)return false;
    // 判定63: 実行済みを示す別名フィールド（真偽・件数）でも返却しない
    if(isTrue(parsed.ok)||isTrue(parsed.success)||isTrue(parsed.completed))return false; // 判定67 文字列・数値の真形も含む
    const numEarly=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+$/.test(v.trim())?Number(v):undefined);
    if(["success_count","ok_count","completed_count","updated","deleted","sent","partial_sent","sentChunks","chunksSent","notified_count","applied_count","changed_count","sent_count","updated_count","created_count","cancelled_count","canceled_count","refunded_count","refunded","dispatched_count","dispatched","published_count","deleted_count","inserted_count","removed_count","processed_count","handled_count","done_count","finished_count","complete_count","executed_count"].some((k)=>(numEarly(parsed[k])??0)>0))return false; // 判定64 sent_count/updated_count
    // 判定63: 結果不明のトップレベル表示はresults有無によらず優先する（明細の通常エラーで相殺しない）
    if(isTrue(parsed.executed))return false; // 判定65 executed:1等でも返却しない
    // 判定66: トップレベルのstatus/outcome等の実行済み・結果不明表示も返却しない
    const topStatus=[parsed.status,parsed.state,parsed.result,parsed.outcome,parsed.delivery_status,parsed.notification_status]
      .filter((v:any)=>typeof v==="string").map((v:string)=>v.trim().toLowerCase());
    if(topStatus.some((v:string)=>["accepted","submitted","queued","pending","in_progress","processing","sent","delivered","success","succeeded","completed","done","partial","partially_succeeded","executed","shipped","dispatched","cancelled","canceled","refunded","fulfilled","paid","published","created","updated","deleted","notified","archived","unpublished"].includes(v)))return false;
    if([parsed.notification_sent,parsed.sent,parsed.published,parsed.created,parsed.updated,parsed.deleted,parsed.shipped,parsed.dispatched,parsed.cancelled,parsed.canceled,parsed.refunded,parsed.fulfilled,parsed.paid,parsed.archived].some((v:any)=>isTrue(v)))return false; // 判定70 発送/取消/返金等の実行済み真偽
    const topUnknown=isTrue(parsed.outcome_unknown)||isTrue(parsed.outcomeUnknown)||isTrue(parsed.unknown)
      ||isTrue(parsed.result_unknown)||isTrue(parsed.delivery_unknown)||isTrue(parsed.indeterminate)||isTrue(parsed.timed_out)
      ||topStatus.some((v:string)=>["unknown","indeterminate","outcome_unknown","timed_out","timeout"].includes(v))
      ||["unknown","unknown_count","outcome_unknown_count","timeout_count","indeterminate_count"].some((k)=>(numEarly(parsed[k])??0)>0);
    const topText=[parsed.note,parsed.message,parsed.error,parsed.blocked_reason].filter((v:any)=>typeof v==="string").join("\n");
    const hasUnknown=topUnknown||UNKNOWN_RE.test(topText)
      ||results.some((r:any)=>r&&r.ok===false&&UNKNOWN_RE.test(String(r.error??"")))
      ||(results.length===0&&UNKNOWN_RE.test(txt)); // 判定63 明細外の結果不明文言も相殺しない
    if(isTrue(parsed.partial_success)||isTrue(parsed.notified))return false; // 判定61 件数欄と矛盾しても部分成功・通知済みは返却しない／判定64 "true"文字列
    // 判定62: 実行済み・部分成功・送信済みを示す別名フィールドでも返却しない
    if(isTrue(parsed.partial)||isTrue(parsed.delivered)||isTrue(parsed.executed))return false;
    if(["sent_chunks","chunks_sent","notified_chunks","delivered_count"].some((k)=>typeof parsed[k]==="number"&&parsed[k]>0))return false;
    // 判定63: 数値文字列の件数でも判定する（"1"成功をexecuted:falseで返却しない）
    const num=(v:any)=>typeof v==="number"?v:(typeof v==="string"&&/^\d+$/.test(v.trim())?Number(v):undefined);
    const succeeded=num(parsed.succeeded), failed=num(parsed.failed);
    if(succeeded!==undefined&&failed!==undefined){
      if(succeeded>0)return false; // 部分成功は消費
      return !hasUnknown; // 全件失敗: 結果不明を含むなら返却しない
    }
    if(isFalse(parsed.executed)||isTrue(parsed.dry_run)||(typeof parsed.blocked_reason==="string"&&parsed.blocked_reason.startsWith("実行しませんでした。")))return !hasUnknown; // 判定67/74 blocked_reason単独の偽装では返却しない（自前ゲート文の接頭辞のみ）
    if(hasUnknown)return false;
  }
  if(isError)return !UNKNOWN_RE.test(txt);
  return false;
}
