/**
 * BASE向け日本語MCPサーバー。
 *
 * 設計原則:
 * - ローカル実行（stdio）。Personal Access Token は利用者のPC内だけに置き、
 *   第三者クラウドに預けない。
 * - 読み取りは既定で有効。書き込みは BASE_MCP_ENABLE_WRITE=1 と confirm:true
 *   が必要で、省略時は dry-run プレビューだけ返す。
 * - 危険操作（削除・公開切替・キャンセル・発送・個人情報更新）は
 *   グループ別フラグ＋対象ID一致確認＋監査ログ付き（docs/design-dangerous-ops.md）。
 *   既定は全て無効。
 * - 注文者情報はマスキング既定。解除は BASE_MCP_UNMASK=1 許可時のみ。
 *   危険操作ツールの出力では解除しない。
 */
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BaseClient, BaseApiError, runWithAbortSignal } from "./client.js";
import { maskPersonalInfo, hideEmailFields, scrubSecretText } from "./masking.js"; // 判定74 errスクラブ
import { normalizeOrder, normalizeOrders, isCancelled, mergeOrderDetail, representedScale, hasUniqueKey, undispatchedOrderState } from "./normalize.js";
import { imageCount as imageCountOf } from "./images.js";
import { fetchItemsWith, fetchOrdersWith } from "./fetchers.js";
import { writeBudgetRefund } from "./budget.js";
import { orderStateKey } from "./order-state.js";
import { effectiveStock } from "./stock.js";
import { createHash } from "node:crypto";
import { maskPiiDeep, scrubPiiText, customerHash } from "./pii.js";
import { guardOutput, guardErrorText, INJECTION_WARNING, escapeHiddenChars } from "./injection.js"; // 判定72 elicitation対象ID表示の隠し文字逃がし
import { isToolAllowed, type ToolProfileSelection } from "./tool-profiles.js";
import {
  DANGER_GROUP_ENV,
  DANGER_GROUP_LABEL,
  dangerGate,
  defaultAuditLog,
  type AuditLogFn,
  type DangerGroup,
  auditFileHealthy,
} from "./dangerous.js";
import { summarizeSales, findLowStock, analyzeShop, findUndispatched, analyzeCustomers, findDormantCustomers, analyzeBestSellers, analyzeCategories, analyzeCampaign, analyzeSeasonality, resolveSeasonalPeriod, buildSalesReport, type OrderSummaryLike, type ItemLike, type OrderDetailLike } from "./analysis.js";
import { sendWebhook, estimateNotifyLowStockChunks, countWebhookChunks } from "./webhook.js";
import { suggestItemCopy, suggestPrice, draftSnsPost } from "./suggest.js";
import { buildSetupDiagnosis, type SetupProbeResult } from "./diagnosis.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { envFlag } from "./env.js";
import { assertDateRange, isValidDateString, jstToday, addDaysToDateString, parseTimestampMs } from "./dates.js";
import { compactValue } from "./compact.js";
import { pickFields, recommendTools, envelope, PreviewBindingStore, type PreviewBinding } from "./quality.js";
import { itemDataQuality, inventoryValuation, duplicateItems, priceDistribution, fulfillmentAging, searchItemsLocal } from "./insights2.js";
import { orderValueDistribution, shippingFeeAnalysis, orderItemCountDistribution, variationImbalance, stockConcentration, descriptionLengthDistribution } from "./insights3.js";
import { orderStatusBreakdown, cancellationAnalysis, itemVisibilitySummary, imageCoverage, titleLengthDistribution, variationCoverage } from "./insights4.js";
import { stockLevelDistribution, priceEndingAnalysis, shippingBySubtotalBand, inventoryByVisibility, variationStockDistribution, titleKeywordFrequency } from "./insights5.js";
import { adjustedStock, catalogToCsv, cloneDraftPayload, currentStock, parseProtectedItemIds, parseWriteBudget, validateItemCsv, diffCatalog, pickingList, parseMaxResultChars, capResultText } from "./practical.js";
import { reorderSuggestions, slowMovingItems, exportOrdersMasked, bulkPriceAdjustPreview, itemHealthCheck, duplicateVariationNames } from "./practical2.js";
import { stocktakeSheet, duplicateIdentifiers, uncategorizedItems, priceOutliers, variationStockGaps, safeWritePlan } from "./practical3.js";
import { soldOutVisibleItems, zeroPriceItems, emptyCategories, variationPriceSpread, hiddenWithStock, dispatchChecklist } from "./practical4.js";
import { packingSlipsMasked, salesGoalGap, priceChangeSimulator, stockAllocationPlan, catalogBackupManifest, itemCopyFixPreview } from "./practical5.js";
import { operationsCalendarPlan, bundleCandidatePlan, repeatIntervalPlan, markdownClearancePlan, launchReadinessChecklist, shippingCapacityPlan } from "./practical6.js";
import { campaignRoiPlan, freeShippingThresholdPlan, assortmentGapPlan, inventoryTurnoverPlan, cohortRetentionPlan, workQueuePlan } from "./practical7.js";
import { demandForecastPlan, priceLadderPlan, customerLtvPlan, seasonalItemPlan, revenueConcentrationPlan, fulfillmentSlaPlan } from "./practical8.js";
import {
  allShopProfiles, describeShopProfiles, duplicateTokenProfiles, effectiveTokenValue, findShopProfile, initialShopProfile, parseShopProfiles, profilesConfigured,
} from "./profiles.js";
import {
  categoryMembershipSnapshot, categorySnapshot, creationSnapshot, dangerousSnapshot,
  itemUpdateSnapshot, reorderSnapshot, shopMemoSnapshot, stockSnapshot, variationSnapshot,
  type Snapshot,
} from "./snapshot.js";

export const SERVER_NAME = "base-mcp-jp";
export const SERVER_VERSION = "0.0.76";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

/** 判定74: 非Errorのthrow（文字列・null・オブジェクト・Symbol等）でも落ちず、
 * 秘密・PIIを伏せてエラー文にする。message/toStringが例外を投げる値にも耐える。 */
export function safeErrorMessage(e: unknown): string {
  let raw: string;
  try {
    if (e instanceof BaseApiError) raw = e.message;
    else if (e instanceof Error) raw = `予期しないエラーが発生しました: ${e.message}`;
    else if (typeof e === "string") raw = `予期しないエラーが発生しました: ${e}`;
    else if (e !== null && typeof e === "object" && typeof (e as { message?: unknown }).message === "string")
      raw = `予期しないエラーが発生しました: ${(e as { message: string }).message}`;
    else raw = `予期しないエラーが発生しました: ${String(e)}`;
  } catch {
    raw = "予期しないエラーが発生しました（詳細を表示できません）。";
  }
  return scrubPiiText(scrubSecretText(raw));
}
function err(e: unknown): ToolResult {
  return { content: [{ type: "text", text: guardErrorText(safeErrorMessage(e)) }], isError: true }; // 判定74
}

function maybeCompact(data: unknown, compact?: boolean): unknown {
  return compact ? compactValue(data) : data;
}

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

/** 実在日付のみ許可する日付引数（#95。2026-02-30 等を弾く）。 */
const dateString = () =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD形式で指定してください")
    .refine(isValidDateString, "実在しない日付です。YYYY-MM-DDで正しい日付を指定してください");

export interface ServerOptions {
  /** 多店舗用にトークンからクライアントを作る工場（テスト時に差し替える）。 */
  clientFactory?: (token: string) => BaseClient;
  /** 危険操作の監査ログ出力先（テスト用差し替え）。 */
  auditLog?: AuditLogFn;
  /** --mock モードか（#49）。モックであることを診断・プロファイル一覧に明示する。 */
  mock?: boolean;
  /** 業務別ツールプロファイル＆Read-Only安全モード（#53）。 */
  toolProfile?: ToolProfileSelection;
  /** PII自動マスキングモード（#54）。UNMASK許可より優先される。 */
  maskPii?: boolean;
}

export function createServer(initialClient: BaseClient, options: ServerOptions = {}): McpServer {
  const clientFactory = options.clientFactory ?? ((token: string) => new BaseClient({ token }));
  const mockMode = options.mock ?? false;
  const auditLog: AuditLogFn = mockMode ? () => {} : (options.auditLog ?? defaultAuditLog); // #469 モック危険操作は実監査ログへ書かない
  const toolProfile: ToolProfileSelection = options.toolProfile ?? { profile: "all", readonly: false };
  const maskPii = options.maskPii ?? false;
  // #54: 全ツール出力をPIIマスキングしてから返す（エラー文も伏せる）。
  const safeMaxChars=()=>{try{return parseMaxResultChars(process.env.BASE_MCP_MAX_RESULT_CHARS) ?? 20000;}catch{return 20000;}}; // #580 設定値を実際に使う。未設定・不正値は20000（#568 診断・エラー経路を壊さない）
  const rawJsonByResult = new WeakMap<object, string>(); // #658 切り詰め前JSONは列挙可能プロパティに置かない（上限迂回防止）
  // 判定67: 外部データ由来の __security_notice 偽装を素通ししない。本物の警告は
  // findings がある場合にサーバー側で上書きする。警告なしの場合はキー自体を落とす。
  const stripSpoofedNotice = (out: unknown): unknown => {
    // 判定68: 入れ子（item配下・配列要素）や隠し文字除去で衝突した
    // "__security_notice (2)" 形式の偽装も落とす。本物の警告はこの後に
    // サーバー側でトップレベルへ付ける。guardOutputの複製をその場で掃除する。
    const walk = (v: unknown, depth = 0): void => {
      if (depth > 60 || v === null || typeof v !== "object") return;
      if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
      for (const k of Object.keys(v as Record<string, unknown>)) {
        if (k === "__security_notice" || /^__security_notice \(\d+\)$/.test(k)) {
          delete (v as Record<string, unknown>)[k];
        } else {
          walk((v as Record<string, unknown>)[k], depth + 1);
        }
      }
    };
    walk(out);
    return out;
  };
  const ok = (data: unknown): ToolResult => {
    // #60: 間接プロンプトインジェクション防御。外部由来の自由文を走査し、
    // 隠し文字を除去、命令らしい文言には警告を付ける（データであり指示ではない）。
    const guarded = guardOutput(maskPii ? maskPiiDeep(data) : data);
    let out: unknown = stripSpoofedNotice(guarded.value); // 判定67/68 偽装を先に落とす
    if (guarded.findings.length > 0) {
      const notice = { warning: INJECTION_WARNING, findings: guarded.findings };
      out = out !== null && typeof out === "object" && !Array.isArray(out)
        ? { __security_notice: notice, ...(out as Record<string, unknown>) } // 判定74 切り詰めで警告が消えないよう先頭
        : { __security_notice: notice, data: out };
    }
    const raw=JSON.stringify(out); const r:ToolResult={ content: [{ type: "text", text: capResultText(raw, safeMaxChars()) }] }; rawJsonByResult.set(r, raw); return r; // #565/#658 予算精算は切り詰め前JSONで（WeakMap保持・クライアントへ送らない）
  };
  const err = (e: unknown): ToolResult => {
    // 判定74: maskPiiでなくても秘密・PIIはエラー文から伏せる。非Errorも安全に文字列化する。
    return { content: [{ type: "text", text: capResultText(guardErrorText(safeErrorMessage(e)), safeMaxChars()) }], isError: true }; // #377
  };
  // マルチショッププロファイル（#50）: 現在の操作対象クライアントとプロファイル名。
  // 切替は switch_shop_profile（confirm必須）でのみ行う。
  let client = initialClient;
  // #584 表示名とconfirm_profile要求を一致させる。main=BASE_ACCESS_TOKEN のような
  // default実体は、その実名（main）を最初からactiveにする（"default"表示と食い違わせない）。
  let initialProfileName = "default";
  try { initialProfileName = initialShopProfile(process.env).name; } catch { /* 定義不正はdefaultProfileErrorで扱う */ }
  let activeProfile = initialProfileName;
  const initialTokenRef = { profileName: initialProfileName, matches: (c: string | undefined) => initialClient.matchesToken(c) }; // #666 値は出さず一致判定のみ
  let defaultProfileError: string | null = null; // #373 解決失敗時は別ショップへ書かない
  try { const def = parseShopProfiles(process.env).find(p=>p.name==="default");
    if (def && def.tokenEnv !== "BASE_ACCESS_TOKEN") { const t = process.env[def.tokenEnv]?.trim();
      if (t) client = clientFactory(t); else defaultProfileError = `defaultプロファイルのトークン環境変数 ${def.tokenEnv} が未設定のため、書き込み・通知送信を実行しません。`; }
  } catch { defaultProfileError = "プロファイル定義が不正なため、書き込み・通知送信を実行しません。BASE_MCP_PROFILES / BASE_MCP_SHOPS を確認してください。"; }
  // #82: 呼び出し開始時にclient/profileを固定する。並行する
  // switch_shop_profile があっても、実行中の呼び出しは開始時点の
  // ショップに対して完結する（途中切替による誤爆防止）。
  interface CallContext { client: BaseClient; profile: string; previewKey?: string; preview?: PreviewBinding; previewExpiresAt?: number; reservedWrites?: number; writeBudgetLimit?: number | null } // #589/#662
  const callContext = new AsyncLocalStorage<CallContext>();
  const pinnedClient = (): BaseClient => callContext.getStore()?.client ?? client;
  const pinnedProfile = (): string => callContext.getStore()?.profile ?? activeProfile;

  // 実測2026-12-14: POST /api/items は type と item_tax_type が必須で、
  // stock / visible は未認識キーとして400になる。作成直後は非公開で、
  // 応答は {item_id} のみ。在庫は作成後に PUT stock で設定する。
  async function createItemViaApi(payload: Record<string, unknown>): Promise<unknown> {
    const { stock, visible: _visible, ...rest } = payload as Record<string, unknown> & { stock?: unknown };
    const apiPayload = {
      type: "normal",
      item_tax_type: rest.item_tax_type === "reduced" ? "reduced" : "standard",
      ...rest,
    };
    const created = await pinnedClient().post("/api/items", apiPayload) as Record<string, unknown> | null;
    const itemId = created && typeof created === "object"
      ? (created.item_id ?? created.id) : undefined;
    const stockCount = typeof stock === "number" && Number.isInteger(stock) && stock > 0 ? stock : 0;
    if (stockCount > 0 && (typeof itemId === "number" || typeof itemId === "string")) {
      await pinnedClient().put(`/api/items/${itemId}/stock`, { count: stockCount });
    }
    return created;
  }

  async function fetchItems(c: BaseClient, maxItems: number, visible?: boolean): Promise<ItemLike[]> {
    return fetchItemsWith(c, maxItems, visible); // #417 同一バッチ重複排除・打ち切り整合
  }

  async function fetchOrders(
    c: BaseClient,
    from?: string,
    to?: string,
    maxPages = 5,
  ): Promise<{ orders: OrderSummaryLike[]; truncated: boolean }> {
    return fetchOrdersWith(c, from, to, maxPages); // #417 paginationなしでも続き取得
  }

  // #537/#602 明細取得割合で拡大: 一覧明細または取得詳細の明細が実際に存在する注文だけを
  // 代表として数える。空詳細で一覧明細を上書きせず、unique_key欠落は詳細と対応付けしない。
  async function fetchOrderDetails(orders: OrderSummaryLike[], maxDetails: number): Promise<{details:OrderDetailLike[];failed:number;eligible:number;sampled:boolean;estimate_scale:number;represented:number;missing_unique_key_orders:number}> {
    const eligible = orders.filter((o) => !isCancelled(o));
    const targets = eligible.length<=maxDetails ? eligible : Array.from({length:maxDetails},(_,i)=>eligible[Math.floor(i*eligible.length/maxDetails)]);
    const details: OrderDetailLike[] = []; let failed=0, missingKey=0;
    const fetchedByKey: Record<string,any> = Object.create(null); // 判定71 "__proto__" キーの詳細を保持する
    for (const o of targets) {
      if (!hasUniqueKey(o)) { missingKey++; continue; } // #602 欠落キー衝突で同一明細を重複計上しない
      try {
        const detail = normalizeOrder(await pinnedClient().get<OrderDetailLike>(`/api/orders/${encodeURIComponent(o.unique_key)}`));
        const merged = mergeOrderDetail(o, detail); // #602 空詳細は一覧明細を残す
        details.push(merged); fetchedByKey[o.unique_key] = merged;
      } catch { failed++; }
    }
    const rep = representedScale(eligible, fetchedByKey);
    // #845 集計分母（aggregated）は実際に集計へ入る詳細だけにする。
    // 非キャンセル注文で、キャンセルでない数量既知・正の明細が1件以上ある詳細のみ。
    // 空明細・全明細キャンセル／数量0・負・不明の詳細は分母に入れない
    // （拡大率を薄めて母集団推定を過小にしない）。representedは母集団側の代表数として別開示。
    const lineQty = (line:any):number|null => {
      for (const v of [line?.amount, line?.quantity, line?.count]) {
        const n = typeof v === "number" ? v : (typeof v === "string" && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(v.trim()) ? Number(v.trim()) : null);
        if (n !== null && Number.isInteger(n)) return n;
      }
      return null;
    };
    const aggregated = details.filter((d:any)=>{
      if (isCancelled(d)) return false;
      const rows = Array.isArray(d.lines)&&d.lines.length ? d.lines : (Array.isArray(d.items) ? d.items : []);
      return rows.some((line:any)=>!isCancelled(line) && (lineQty(line) ?? 0) > 0);
    }).length;
    return {details,failed,eligible:eligible.length,
      sampled:eligible.length>maxDetails||failed>0||missingKey>0||aggregated<eligible.length,
      estimate_scale:aggregated?Math.max(Math.round(eligible.length/aggregated*10000)/10000,aggregated<eligible.length?1.0001:1):1, // 判定71 標本を丸めで全件扱いにしない
      represented:rep.represented,missing_unique_key_orders:missingKey};
  }
  /**
   * プロファイル誤爆防止（#50）: プロファイルが明示定義されている場合、
   * 書き込み実行には confirm_profile への現在プロファイル名の明示一致が必須。
   * 未定義（単一ショップ）では従来どおり要求しない。
   */
  function profileGateError(confirmProfile?: string): string | null {
    if (defaultProfileError && pinnedProfile() === "default") return defaultProfileError; // #373/#697 切替後は復旧
    if (!profilesConfigured(process.env)) return null;
    if (confirmProfile === pinnedProfile()) return null;
    return (
      `実行しませんでした。書き込み先ショップの明示確認が必要です。` +
      `confirm_profile に現在のプロファイル名 "${pinnedProfile()}" を正確に指定してください` +
      `（現在: ${confirmProfile === undefined ? "未指定" : "不一致"}）。` + // 判定66 入力値を再掲しない
      `意図したショップでない場合は switch_shop_profile で切り替えてから実行してください。`
    );
  }

  function writeGate(confirm?: boolean, confirmProfile?: string): ToolResult | null {
    if (toolProfile.readonly) {
      return err(new Error("Read-Only安全モード（--readonly）では書き込みできません。読み取り専用ツールだけが有効です。"));
    }
    if (!confirm) return null;
    const profileError = profileGateError(confirmProfile);
    if (profileError) return err(new Error(profileError));
    if (!envFlag(process.env.BASE_MCP_ENABLE_WRITE)) {
      return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、必要なスコープのトークンを使ってください。"));
    }
    return null;
  }

  const confirmProfileArg = {
    confirm_profile: z.string().max(100).optional().describe(
      "書き込み先プロファイル名の明示確認。プロファイル定義時（BASE_MCP_PROFILES / BASE_MCP_SHOPS）は必須で、現在のプロファイル名と完全一致しないと実行しません。list_shop_profiles で確認できます。",
    ),
  };

  // ---- 書き込み前スナップショット（#48）用ヘルパー ----
  type Rec = Record<string, unknown>;
  const unwrapRec = (data: unknown, key: string): Rec => {
    if (data === null || typeof data !== "object") return {};
    const obj = data as Rec;
    const inner = obj[key];
    return (inner !== null && typeof inner === "object" ? inner : obj) as Rec;
  };
  let writeCount = 0; // #148
  const previewStore=new PreviewBindingStore(); // #560/#589/#590 上限500・TTL10分
  const attachPreviewState=(state:string)=>{ const k=callContext.getStore()?.previewKey; if(k) previewStore.attachState(k,state); };
  const boundPreviewState=():string|undefined=>callContext.getStore()?.preview?.state;
  const previewExpiresAtIso=():string|undefined=>{ const t=callContext.getStore()?.previewExpiresAt; return t?new Date(t).toISOString():undefined; };
  const fetchItemRec = async (itemId: number, fresh = false): Promise<Rec> => unwrapRec(await pinnedClient().get(`/api/items/${itemId}`, {}, { noCache: fresh }), "item"); // #320
  // #589 プレビュー時点の対象状態指紋。confirm時に現在状態と比べ、変化していたら再プレビューを要求する。
  const stockStateKey = (item: Rec, itemId: number, variationId?: number): string => JSON.stringify({
    item_id: itemId, variation_id: variationId ?? null,
    stock: currentStock(item as any, variationId),
    variation_ids: (Array.isArray(item.variations) ? item.variations : []).map((v:any)=>Number(v.id)).sort((x:number,y:number)=>x-y),
  });
  const cloneStateKey = (item: Rec): string => JSON.stringify({
    name: item.name ?? item.title ?? null, price: item.price ?? null,
    detail: item.detail ?? item.description ?? null, identifier: item.identifier ?? null,
    stock: item.stock ?? null,
    variations: (Array.isArray(item.variations) ? item.variations : []).map((v:any)=>[Number(v.id), v.stock ?? null]),
  });
  const previewStateChangedError = () => { const k=callContext.getStore()?.previewKey; if(k) previewStore.tombstone(k, callContext.getStore()?.preview); // #659 状態変化で失敗したconfirmの再送を止める
    return err(new Error("プレビュー後に商品状態（在庫・複製元内容等）が変化しています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で現在状態を確認してから実行してください。")); };
  // #660 プレビュー状態指紋（危険操作・通常書き込み共通）。個人情報を含む注文は
  // orderStateKey がハッシュ化する。商品系は内容そのものを指紋にする（出力しない）。
  const itemStateKey = (item: Record<string, unknown>) => JSON.stringify({
    id: item.id, title: item.title ?? null, name: item.name ?? null, visible: item.visible,
    price: item.price ?? null, proper_price: item.proper_price ?? null, stock: item.stock ?? null,
    detail: item.detail ?? null, description: item.description ?? null, identifier: item.identifier ?? null,
    quantity_limit: item.quantity_limit ?? null, sales_status: item.sales_status ?? null, type: item.type ?? null,
    variations: (Array.isArray(item.variations)?item.variations:[]).map((v:any)=>[v.id,v.name??null,v.identifier??null,v.barcode??null,v.stock??null,v.price??null]),
    images: (Array.isArray(item.images)?item.images:[]).map((i:any)=>[i.id??null,i.url??null,i.order??i.list_order??null]),
    categories: (Array.isArray(item.categories)?item.categories:[]).map((c:any)=>[c.id,c.name??null,c.parent_id??c.parent?.id??null]),
    options: item.options ?? null,
  });
  const categoryStateKey = (category: Record<string, unknown>) => JSON.stringify({
    id: category.id, name: category.name ?? null,
    parent_id: category.parent_id ?? (category.parent as any)?.id ?? null,
    parent_name: (category.parent as any)?.name ?? null,
    list_order: category.list_order ?? category.order ?? null,
    description: category.description ?? null, visible: category.visible ?? null,
    item_count: category.item_count ?? (Array.isArray(category.items) ? category.items.length : null),
  });
  const variationStateKey = (v: Record<string, unknown>) => JSON.stringify([v.id, v.name ?? null, v.identifier ?? null, v.barcode ?? null, v.stock ?? null, v.price ?? null]);
  const imageStateKey = (i: Record<string, unknown>) => JSON.stringify([i.id ?? null, i.url ?? null, i.order ?? i.list_order ?? null, i.width ?? null, i.height ?? null]);
  /** dry-run用: スナップショット取得に失敗してもプレビュー自体は返す。 */
  async function trySnapshot(fn: () => Promise<Snapshot>): Promise<{ snapshot: Snapshot } | { snapshot_error: string }> {
    try {
      return { snapshot: await fn() };
    } catch (e) {
      return { snapshot_error: `書き込み前スナップショットを取得できませんでした: ${safeErrorMessage(e)}` }; // 判定74
    }
  }
  const withUndo = (snapshot: Snapshot) => ({ snapshot, undo_instructions: snapshot.undo_instructions });

  const itemLocks=new Map<string,Promise<unknown>>(); // #412 adjust_stock対象別直列化
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  // #53: プロファイル外・readonly時の書き込み系ツールは登録自体しない。
  {
    const original = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
    (server as unknown as { registerTool: unknown }).registerTool = (
      name: string,
      config: { annotations?: { readOnlyHint?: boolean } },
      cb: (...args: unknown[]) => unknown,
    ) => {
      if (!isToolAllowed(name, toolProfile, config?.annotations)) return undefined;
      // #82: 呼び出し開始時点のclient/profileを固定して実行する。
      const pinned = (...args: unknown[]) => {
        const startClient = client, startProfile = activeProfile; // #501 開始時点を固定（待機中の切替に引きずられない）
        // #492 default解決失敗時は読み取りも止める（別ショップのデータを返さない）。
        // 復旧・診断系（プロファイル一覧/切替/推薦/安全計画/CSV検証/メトリクス）だけ許可する。
        if (defaultProfileError && startProfile === "default" && !["list_shop_profiles","switch_shop_profile","recommend_tools","safe_write_plan","validate_item_csv","server_metrics","setup_diagnosis"].includes(name))
          return err(new Error(`${defaultProfileError} 読み取りも停止しています。list_shop_profiles で状態を確認し、switch_shop_profile で有効なプロファイルへ切り替えるか、設定を直して再起動してください。`));
        // #147/#148: 保護商品とセッション書き込み上限（暴走・誤爆の上限）。
        const a = (args[0] ?? {}) as Record<string, unknown>;
        { // #702 制御文字・双方向制御・名称改行／判定67 深さ上限なし（反復走査）・キー側・行区切り等も対象
          const CTRL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/; // ゼロ幅接合子等（絵文字シーケンス）は正規入力のため対象外
          const bad=():boolean=>{ const seen=new WeakSet<object>(); const stack:Array<[unknown,string]>=[[a,""]];
            while(stack.length){ const [v,k]=stack.pop()!;
              if(typeof v==="string"){ if(CTRL.test(v)||(/^(name|new_name|title|category_name|variation_name)$/.test(k)&&/[\r\n]/.test(v))) return true; continue; }
              if(v!==null&&typeof v==="object"){ if(seen.has(v)) continue; seen.add(v);
                if(Array.isArray(v)){ for(const x of v) stack.push([x,k]); }
                else for(const [kk,vv] of Object.entries(v as Record<string,unknown>)){ if(CTRL.test(kk)) return true; stack.push([vv,kk]); } } }
            return false; };
          if (bad()) return err(new Error("引数に制御文字・双方向制御文字、または名称への改行が含まれているため実行しませんでした。")); }
        const isWrite = config?.annotations?.readOnlyHint !== true;
        let reservedBulkN = 0; // #319
        let writeBudgetLimit: number | null = null; // #662 notify実チャンク再判定用
        const executing = isWrite && name !== "switch_shop_profile" && (name.startsWith("notify_") ? (a.confirm === true && a.dry_run === false) : a.confirm === true); // #312
        if (executing) {
          const protectedIds = parseProtectedItemIds(process.env.BASE_MCP_PROTECTED_ITEM_IDS);
          const targets: number[] = [];
          if (typeof a.item_id === "number") targets.push(a.item_id);
          if ((name === "delete_item" || name === "set_item_visibility") && typeof a.confirm_target_id === "string") targets.push(Number(a.confirm_target_id));
          // 判定74: entries/items/lines以外の容器・複製元・ID配列でも保護商品を拾う
          const collectIds=(v:unknown,depth=0):void=>{ if(depth>6||v===null||typeof v!=="object")return;
            if(Array.isArray(v)){for(const x of v)collectIds(x,depth+1);return;}
            const r=v as Record<string,unknown>;
            for(const k of ["item_id","source_item_id","original_item_id","clone_source_id","neighbor_item_id"]) if(typeof r[k]==="number")targets.push(r[k] as number);
            if(Array.isArray(r.item_ids)) for(const x of r.item_ids) if(typeof x==="number")targets.push(x);
            for(const [k,val] of Object.entries(r)) if(val!==null&&typeof val==="object")collectIds(val,depth+1); };
          collectIds(a); // #269: entries[]等の迂回防止
          const protectedCats = parseProtectedItemIds(process.env.BASE_MCP_PROTECTED_CATEGORY_IDS);
          const catTargets:number[]=[];
          const collectCats=(v:unknown,depth=0):void=>{ if(depth>6||v===null||typeof v!=="object")return;
            if(Array.isArray(v)){for(const x of v)collectCats(x,depth+1);return;}
            const r=v as Record<string,unknown>;
            for(const k of ["category_id","parent_id","neighbor_category_id"]) if(typeof r[k]==="number")catTargets.push(r[k] as number);
            if(Array.isArray(r.category_ids)) for(const x of r.category_ids) if(typeof x==="number")catTargets.push(x);
            for(const val of Object.values(r)) if(val!==null&&typeof val==="object")collectCats(val,depth+1); };
          collectCats(a);
          const catHit=catTargets.find(id=>protectedCats.has(id));
          if (catHit !== undefined)
            return err(new Error(`カテゴリID ${catHit} は BASE_MCP_PROTECTED_CATEGORY_IDS で保護されているため実行しませんでした。`));
          if (typeof a.neighbor_item_id === "number") targets.push(a.neighbor_item_id); const hit = targets.find(id => protectedIds.has(id));
          if (hit !== undefined) return err(new Error(`商品ID ${hit} は BASE_MCP_PROTECTED_ITEM_IDS で保護されているため実行しませんでした。保護を外す場合は環境変数を変更して再起動してください。`));
          const budget = parseWriteBudget(process.env.BASE_MCP_MAX_WRITES_PER_SESSION); writeBudgetLimit = budget;
          if (process.env.BASE_MCP_MAX_WRITES_PER_SESSION !== undefined && budget === null)
            return err(new Error("BASE_MCP_MAX_WRITES_PER_SESSION は1以上の整数で指定してください。安全のため書き込みを実行しませんでした。"));
          if (budget !== null) {
            const csvRows = typeof a.csv === "string" ? (()=>{ try{ const v=validateItemCsv(a.csv); return v.ok && v.drafts.length<=20 ? v.drafts.length : 1; }catch{ return 1; } })() : 0; // #721 末尾改行・空行で過大予約しない（検証失敗・20件超は作成0件で返却される）
            // #503 notify分割送信の概算換算（low_stockは走査件数から分割数を概算、他は1通）
            const notifyEst=name==="notify_low_stock"?estimateNotifyLowStockChunks(typeof a.max_items==="number"?a.max_items:200):1; // #588 実分割見込み（1行約48字・分割上限から換算。実数は精算で補正）
            const bulkKeys=["entries","items",...(a.stage==="add_uploaded_images"?["file_ids"]:a.stage==="issue_upload_urls"||a.stage===undefined?["content_types"]:[])]; // #721 bulk_add発行stageはcontent_types件数分書く
            const bulkN=Math.max(1,csvRows,notifyEst,...bulkKeys.map(k=>Array.isArray(a[k])?(a[k] as unknown[]).length:1)); // #701 1回のAPI書き込み（reorder/dispatch/金額更新）は1件。影響件数と混ぜない
            if (writeCount + bulkN > budget) return err(new Error(`セッション書き込み上限（${budget}回）に達するため実行しませんでした（今回${bulkN}件）。続ける場合は上限を見直して再起動してください。`));
            writeCount += bulkN; reservedBulkN = bulkN; // #319 開始時に予約（並行突破防止・引数へ書かない）
          }
        }
        // #560/#589/#590 dry-runプレビューの内容ハッシュ（＋対象状態指紋）を上限・TTL付きで記録し、
        // confirm時に内容変更・有効期限切れなら再プレビューを要求する
        let previewKey: string|undefined; let previewBinding: PreviewBinding|undefined; let previewExpiresAt: number|undefined;
        if (isWrite && name!=="switch_shop_profile") { const {confirm:_c,confirm_profile:_cp,confirm_target_id:_ct,dry_run:_d,...rest}=a as any;
          if (name==="bulk_add_item_images" && rest.stage===undefined) rest.stage="issue_upload_urls"; // 既定stageの明示/省略で束縛を割らない
          const stable=(v:any):any=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
          const h=createHash("sha256").update(JSON.stringify(stable(rest))).digest("hex"); // 引数キー順で束縛を割らない
          // #660 プレビュー/confirmでキーを安定させる（confirm_target_id有無で変わらない）。
          // ID引数なし書き込みは内容ハッシュでもキーを分離する: A→B とプレビューしても
          // BのconfirmでAの束縛が消えず、confirm A も束縛照合される（キー衝突防止）。
          // ID有りは従来どおり対象単位の単一キー（最新プレビューが正・不一致は墓標）。
          const idParts=[a.unique_key,a.item_id,a.variation_id,a.image_id,a.category_id].filter((v)=>v!==undefined&&v!=="");
          const basePk=`${startProfile}:${name}:${idParts.join(":")}`;
          const hashSeparated=idParts.length===0;
          const pk=hashSeparated?`${basePk}:${h}`:basePk; previewKey=pk;
          if (!executing) previewExpiresAt=previewStore.set(pk,h);
          else { const taken=previewStore.take(pk, h); // 判定74 完了墓標と別内容を区別
            if (taken.status==="expired") { if(reservedBulkN>0)writeCount-=reservedBulkN; return err(new Error("プレビューの有効期限（10分）が切れています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で内容を確認してから実行してください。")); }
            if (taken.status==="tombstone") { if(reservedBulkN>0)writeCount-=reservedBulkN; return err(new Error("前回のconfirmがプレビュー期限切れ・内容不一致・状態変化で中止されています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で内容を確認してから実行してください。")); } // #659
            if (taken.status==="ok") { previewBinding=taken.binding; if (taken.binding.hash!==h) {
              if (envFlag(process.env.BASE_MCP_ENABLE_WRITE) || name.startsWith("notify_")) { previewStore.tombstone(pk, taken.binding); if(reservedBulkN>0)writeCount-=reservedBulkN; return err(new Error("プレビュー時と実行内容が変わっています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で内容を確認してから実行してください。")); } // #659
              previewStore.restore(pk, taken.binding); previewBinding=undefined; // 書き込み無効時は実行されないため束縛を戻し、ゲートエラーを優先する
            } }
            else if (hashSeparated && previewStore.hasOtherBinding(`${basePk}:`, pk)
              && (envFlag(process.env.BASE_MCP_ENABLE_WRITE) || name.startsWith("notify_"))) {
              // 別内容のプレビュー束縛が残っているのに、未プレビュー内容でconfirmした。
              // 「束縛なし」として素通りさせず墓標化して再プレビューを要求する（#659）。
              previewStore.tombstoneOthers(`${basePk}:`, pk);
              if(reservedBulkN>0)writeCount-=reservedBulkN;
              return err(new Error("プレビュー時と実行内容が変わっています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で内容を確認してから実行してください。"));
            } } }
        const signal = (args[1] as { signal?: AbortSignal } | undefined)?.signal; // #385
        if (executing && signal?.aborted) { if (previewKey && previewBinding) previewStore.restoreIfAbsent(previewKey, previewBinding); if (reservedBulkN>0) writeCount-=reservedBulkN; return err(new Error("キャンセルされたため実行しませんでした。")); }
        const invoke=async()=>{
          // 判定74: 注文操作（発送・キャンセル・金額・個人情報更新等）でも、
          // 注文明細に保護商品が含まれていれば実行しない。確認できない場合は
          // fail-closedで止める（保護商品を注文経由で変更させない）。
          if (executing && typeof a.unique_key === "string" && a.unique_key && !name.startsWith("notify_")) {
            const protectedIds = parseProtectedItemIds(process.env.BASE_MCP_PROTECTED_ITEM_IDS);
            if (protectedIds.size > 0) {
              let orderRaw: unknown;
              try { orderRaw = await startClient.get(`/api/orders/${encodeURIComponent(a.unique_key)}`, {}, { noCache: true }); }
              catch { return err(new Error("保護商品の確認ができないため実行しませんでした。注文を取得できる状態で再試行してください。")); }
              const found:number[]=[];
              // 判定75: 文字列item_id（"123"）も保護商品照合の対象にする。
              // 深さ・ノード数の上限を超えたら未確認としてfail-closedで止める
              // （上限の先に保護商品が隠れていても素通りさせない）。
              let orderTruncated=false; let orderNodes=0;
              const asItemId=(v:unknown):number|undefined=>typeof v==="number"&&Number.isSafeInteger(v)?v:typeof v==="string"&&/^\d+$/.test(v.trim())&&Number.isSafeInteger(Number(v.trim()))?Number(v.trim()):undefined;
              const walkOrder=(v:unknown,depth=0,parentKey=""):void=>{ if(v===null||typeof v!=="object")return;
                if(depth>16||++orderNodes>10_000){orderTruncated=true;return;}
                if(Array.isArray(v)){for(const x of v)walkOrder(x,depth+1,parentKey);return;}
                const r=v as Record<string,unknown>;
                for(const k of ["item_id","itemId"]){const id=asItemId(r[k]); if(id!==undefined)found.push(id);}
                if(parentKey==="item"||parentKey==="product"){const id=asItemId(r.id); if(id!==undefined)found.push(id);}
                for(const [k,val] of Object.entries(r)) if(val!==null&&typeof val==="object")walkOrder(val,depth+1,k); };
              walkOrder(orderRaw);
              const hit=found.find(id=>protectedIds.has(id));
              if (hit === undefined && orderTruncated) return err(new Error("保護商品の確認ができないため実行しませんでした。注文データが深すぎるか大きすぎるため、保護商品が含まれていないことを確認できませんでした。"));
              if (hit !== undefined) return err(new Error(`商品ID ${hit} は BASE_MCP_PROTECTED_ITEM_IDS で保護されているため実行しませんでした。保護を外す場合は環境変数を変更して再起動してください。`));
            }
          }
          return callContext.run({ client: startClient, profile: startProfile, previewKey, preview: previewBinding, previewExpiresAt, reservedWrites: reservedBulkN, writeBudgetLimit }, () => runWithAbortSignal(signal, () => cb(...args)));
        }; // #410/#501/#589/#662
        let result:unknown;
        // #582 直列化キーは商品/カテゴリ/注文単位へ統一する。confirm_target_id（"商品:種類"等）を
        // キーにすると delete_variation と update_variation/update_stock、delete_item_image と
        // add/reorder、remove_from_category と add_to_category が別キーになり並行してしまう。
        // bulk_update_stock は entries の全商品をロックする。複数キーは全て取得してから実行する。
        const lockKeys=new Set<string>();
        if (executing) {
          if (typeof a.unique_key==="string" && a.unique_key) lockKeys.add(`${startProfile}:order:${a.unique_key}`);
          for (const k of ["item_id","neighbor_item_id"]) if (typeof a[k]==="number") lockKeys.add(`${startProfile}:item:${a[k]}`);
          for (const k of ["category_id","parent_id","neighbor_category_id"]) if (typeof a[k]==="number") lockKeys.add(`${startProfile}:category:${a[k]}`);
          if (Array.isArray(a.entries)) for (const e of a.entries as Array<Record<string,unknown>>) if (typeof e?.item_id==="number") lockKeys.add(`${startProfile}:item:${e.item_id}`);
        }
        try {
          if(lockKeys.size){ const prevs=[...lockKeys].map(k=>itemLocks.get(k)??Promise.resolve()); result=Promise.all(prevs).then(invoke,invoke); const tracked=(result as Promise<unknown>).catch(()=>undefined); for(const k of lockKeys){ itemLocks.set(k,tracked); void tracked.then(()=>{if(itemLocks.get(k)===tracked)itemLocks.delete(k);}); } } // #561/#582 異種操作も同一対象で直列化・完了後削除
          else result=invoke();
        } catch (e) { // 同期ハンドラ例外でも束縛を墓標化して再プレビュー必須にする
          if (executing && previewKey && previewBinding) previewStore.tombstoneIfAbsent(previewKey, previewBinding);
          throw e;
        }
        // プレビュー束縛の精算: ゲートで止まり実行されなかったconfirm
        // （confirm_target_id不一致・confirm_profile不一致・elicitation拒否・
        // 監査破損・書き込み無効等）では束縛を復元し、再confirmでも照合する。
        // ハンドラ例外・実行失敗では墓標化して再プレビューを必須にする。
        // 状態変化等で既に墓標化済みの場合は上書きしない。
        const settlePreview = (r: unknown) => {
          if (!executing || !previewKey || !previewBinding) return r;
          const tr = r as ToolResult | undefined;
          const txt = (tr ? rawJsonByResult.get(tr) : undefined) ?? tr?.content?.[0]?.text ?? "";
          let parsed: any; try { parsed = JSON.parse(txt); } catch { /* 非JSON */ }
          // 判定74: 結果文・外部データの偽装で束縛を復元しない。ゲート文は先頭一致のみ、
          // JSONは自前形状（トップ/ data直下の executed:false・dry_run:true・
          // 「実行しませんでした。」で始まるblocked_reason）だけを認め、
          // parsed.dataの無条件マージや任意位置の語句では復元しない。
          const inner = parsed && typeof parsed === "object" && parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data) ? parsed.data : undefined;
          const ownBlocked = (o: any) => o && typeof o === "object" && (o.executed === false || o.dry_run === true
            || (typeof o.blocked_reason === "string" && o.blocked_reason.startsWith("実行しませんでした。")));
          const succeededCount = [parsed?.succeeded, inner?.succeeded].find((v) => typeof v === "number") as number | undefined;
          const gateBlocked = tr?.isError && !/結果不明/.test(txt)
            && /^(予期しないエラーが発生しました: )?(confirm_profile|書き込み先ショップ|書き込みは無効|Read-Only安全モード|プロファイル定義が不正|defaultプロファイル|実行しませんでした|送信しません|保護商品の確認ができないため実行しませんでした|商品ID \d+ は .*保護されている|カテゴリID \d+ は .*保護されている|セッション書き込み上限|BASE_MCP_MAX_WRITES_PER_SESSION は|キャンセルされたため実行しませんでした)/.test(txt);
          if ((gateBlocked || (!tr?.isError && (ownBlocked(parsed) || ownBlocked(inner)))) && !(succeededCount !== undefined && succeededCount > 0)) {
            previewStore.restoreIfAbsent(previewKey, previewBinding);
          } else if (tr?.isError || succeededCount === 0) {
            previewStore.tombstoneIfAbsent(previewKey, previewBinding);
          } else {
            // 判定74: 実行完了は完了墓標化し、同一confirmの再送で二重実行
            // できないようにする（別内容のconfirmは妨げない）。
            previewStore.completeIfAbsent(previewKey, previewBinding);
          }
          return r;
        };
        const settlePreviewError = (e: unknown) => {
          if (executing && previewKey && previewBinding) previewStore.tombstoneIfAbsent(previewKey, previewBinding);
          throw e;
        };
        // #319: ブロック・dry-run・エラーでは予約を返却する（構造化判定）
        if (reservedBulkN > 0) {
          const settle = (r: unknown) => {
            settlePreview(r);
            const tr = r as ToolResult | undefined; const txt=(tr ? rawJsonByResult.get(tr) : undefined) ?? tr?.content?.[0]?.text ?? ""; // #565/#658
            // #503 notifyは実分割数（成功時chunks／部分送信件数）へ予算を補正する
            if(name.startsWith("notify_")){ let actual:number|undefined;
              try{const j=JSON.parse(txt); if(typeof j?.webhook?.chunks==="number")actual=j.webhook.chunks;}catch{ /* 非JSON */ }
              if(actual===undefined){const m=txt.match(/(\d+)件は送信済み/); if(m){actual=Number(m[1]); if(/届いたかどうかは不明/.test(txt)) actual+=1; }} // #661 送信中キャンセル分は返却しない
              if(actual!==undefined){ writeCount += actual-reservedBulkN; if(actual>0)return r; reservedBulkN=0; return r; } }
            if (writeBudgetRefund(txt, tr?.isError)) writeCount -= reservedBulkN; // #421 結果不明含む全件失敗は返却しない
            return r;
          };
          return result instanceof Promise ? result.then(settle, (e) => { if (!(e as {outcomeUnknown?:boolean})?.outcomeUnknown) writeCount -= reservedBulkN; return settlePreviewError(e); }) : settle(result); // #389 実行前失敗は返却
        }
        return result instanceof Promise ? result.then(settlePreview, settlePreviewError) : settlePreview(result);
      };
      return original(name, config, pinned);
    };
    // Resourcesも同様に固定する（#82、#85）。
    // #545 ツールプロファイルでゲートする（対応ツールを出さないプロファイルではResourceも出さない）。
    const RESOURCE_TOOL: Record<string,string> = { shop:"get_shop", items:"list_items", item:"get_item", categories:"list_categories" };
    const originalResource = server.registerResource.bind(server) as (...args: unknown[]) => unknown;
    (server as unknown as { registerResource: unknown }).registerResource = (...args: unknown[]) => {
      const toolName = RESOURCE_TOOL[String(args[0])];
      if (toolName && !isToolAllowed(toolName, toolProfile, { readOnlyHint: true })) return undefined; // #545
      const cb = args[args.length - 1] as (...a: unknown[]) => unknown;
      const pinned = async (...a: unknown[]) => {
        try {
          if (defaultProfileError && activeProfile === "default") throw new Error(`${defaultProfileError} 読み取りも停止しています。`); // #492
          return await callContext.run({ client, profile: activeProfile }, () => cb(...a));
        } catch (e) {
          // #546 Resourcesエラー経路もツールと同じくPII伏せ・インジェクション防御・サイズ上限を通す
          throw new Error(capResultText(guardErrorText(safeErrorMessage(e)), safeMaxChars())); // 判定74
        }
      };
      return originalResource(...args.slice(0, -1), pinned);
    };
  }

  server.registerTool(
    "get_shop",
    {
      title: "ショップ情報取得",
      description:
        "認証中のアカウントとショップ情報（ショップ名・公開URLなど）を取得します。" +
        "接続確認や、どのショップを操作しているか確かめたいときに最初に使ってください。" +
        "アカウントのメールアドレスは既定で表示しません（include_personal_info=true かつ環境変数 BASE_MCP_UNMASK=1|true のときだけ表示）。" +
        "必要なスコープ: user.read。",
      inputSchema: {
        include_personal_info: z.boolean().optional().describe("trueでも環境変数許可がない限りメール等は表示しません。既定false。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const data = await pinnedClient().get("/api/user");
        const showPersonal = args.include_personal_info && envFlag(process.env.BASE_MCP_UNMASK);
        return ok(showPersonal ? data : hideEmailFields(maskPersonalInfo(data)));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "list_items",
    {
      title: "商品一覧取得",
      description:
        "ショップの商品を一覧で取得します（公開・非公開の両方が対象）。" +
        "商品の棚卸し、在庫や価格の確認、告知文の材料集めに使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {
        visible: z
          .boolean()
          .optional()
          .describe("公開状態での絞り込み。true=公開中のみ、false=非公開のみ。省略時は両方。"),
        category_id: z.number().int().min(0).optional().describe("絞り込み対象のカテゴリID（配下カテゴリも含む）。省略時は全カテゴリ。"),
        order: z
          .enum(["list_order", "created", "modified"])
          .optional()
          .describe("並び替え基準。list_order=表示順（既定）、created=作成日時、modified=最終更新日時。"),
        sort: z.enum(["asc", "desc"]).optional().describe("並び順。asc=昇順（既定）、desc=降順。"),
        limit: z.number().int().min(1).max(100).optional().describe("取得件数（1〜100、既定20）。"),
        offset: z.number().int().min(0).max(1_000_000).optional().describe("取得開始位置（件、既定0件=先頭から）。"),
        compact: z.boolean().optional().describe("trueで説明文・画像等を落とした軽量出力（トークン節約）。既定false（通常出力）。"),
        fields: z.array(z.string().max(64)).max(30).optional().describe("返すフィールド名の選択（トークン最適化）。例: [\"id\",\"title\",\"price\"]。省略時は全フィールド。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(pickFields(maybeCompact(
          await pinnedClient().get("/api/items", {
            visible: args.visible === undefined ? undefined : String(args.visible),
            category_id: args.category_id,
            order: args.order,
            sort: args.sort,
            limit: args.limit,
            offset: args.offset,
          }), args.compact), args.fields));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "get_item",
    {
      title: "商品詳細取得",
      description:
        "商品IDを指定して商品の詳細（価格・在庫・種類・画像・カテゴリ・オプション）を取得します。" +
        "特定商品の在庫確認や説明文の見直しに使ってください。必要なスコープ: items.read。",
      inputSchema: {
        item_id: z.number().int().min(0).describe("商品ID。list_items で確認できます。"),
        compact: z.boolean().optional().describe("trueで軽量出力（トークン節約）。既定false（通常出力）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(maybeCompact(await pinnedClient().get(`/api/items/${args.item_id}`), args.compact));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "list_categories",
    {
      title: "カテゴリ一覧取得",
      description:
        "ショップの商品カテゴリを一覧で取得します。" +
        "カテゴリ構成の確認や、list_items の category_id を調べるときに使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      try {
        return ok(await pinnedClient().get("/api/item_categories"));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "search_orders",
    {
      title: "注文一覧・検索",
      description:
        "注文を検索して一覧で取得します。注文日の範囲・状態・キーワードで絞り込めます（範囲省略時は直近3ヶ月、最長1年）。" +
        "未発送の確認、入金待ちの判別、売上集計の材料集めに使ってください。" +
        "注文者情報（氏名・住所・電話・メール）は既定でマスキングされます。" +
        "必要なスコープ: orders.read。",
      inputSchema: {
        keyword: z.string().max(255).optional().describe("キーワード（注文番号・商品名など）。省略時はキーワード絞り込みなし。"),
        ordered_from_date: dateString()
          .optional()
          .describe("注文日の範囲開始（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: dateString()
          .optional()
          .describe("注文日の範囲終了（YYYY-MM-DD、JST）。省略時は当日。開始日の1年後以降は指定不可。"),
        statuses: z
          .array(z.enum(["ordered", "dispatched", "cancelled"])).max(3)
          .optional()
          .describe("注文状態での絞り込み。ordered=発送待ち、dispatched=発送済み、cancelled=キャンセル済み。省略時は全状態。"),
        limit: z.number().int().min(1).max(200).optional().describe("1ページあたりの取得件数（件、1〜200）。省略時はAPI既定。"),
        page: z.number().int().min(1).max(500).optional().describe("ページ番号（1始まり、最大500）。省略時はAPI既定（先頭ページ）。"),
        include_personal_info: z
          .boolean()
          .optional()
          .describe("true のときだけ注文者情報をマスキングせずに返します。既定は false（マスキングあり）。発送作業など本当に必要なときだけ指定してください。"),
        compact: z.boolean().optional().describe("trueで注文者情報等を落とした軽量出力（トークン節約）。既定false（通常出力）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const { include_personal_info, compact, ...body } = args;
        assertDateRange(body.ordered_from_date, body.ordered_to_date);
        const data = await pinnedClient().post("/api/orders/search", body);
        const unmaskAllowed = envFlag(process.env.BASE_MCP_UNMASK);
        const masked = include_personal_info && unmaskAllowed ? data : maskPersonalInfo(data);
        return ok(maybeCompact(masked, compact));
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "sales_summary",
    {
      title: "売上集計",
      description:
        "指定期間の注文を取得し、売上合計・件数・平均単価・日別売上・決済手段別・未発送一覧をローカル計算で集計します。" +
        "BASE API に分析系エンドポイントがないため、このツールが運営判断用の集計を補います。" +
        "「今月の売上は？」「未発送は残ってる？」といった確認に使ってください。" +
        "注文者情報は返しません。必要なスコープ: orders.read。",
      inputSchema: {
        ordered_from_date: dateString()
          .optional()
          .describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: dateString()
          .optional()
          .describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。範囲は最長1年。"),
        max_pages: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("取得する最大ページ数（1ページ200件、既定5ページ=最大1000件）。件数が多いショップでは増やしてください。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        assertDateRange(args.ordered_from_date, args.ordered_to_date);
        const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
        return ok({
          period: { from: args.ordered_from_date ?? null, to: args.ordered_to_date ?? null },
          fetched_orders: orders.length,
          truncated,
          ...(truncated
            ? { note: "取得上限に達したため集計は途中までです。max_pages を増やすか期間を絞ってください。" }
            : {}),
          summary: summarizeSales(orders),
        });
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "low_stock_items",
    {
      title: "在庫僅少抽出",
      description:
        "在庫がしきい値以下の商品・種類を抽出します（売り切れ=0を含みます）。" +
        "イベント前の在庫チェック、再入荷・補充の判断、売り越し防止に使ってください。" +
        "必要なスコープ: items.read。",
      inputSchema: {
        threshold: z
          .number()
          .int()
          .min(0)
          .max(10000)
          .optional()
          .describe("在庫僅少とみなすしきい値（個、既定5個）。この値以下の在庫を抽出します。"),
        include_hidden: z
          .boolean()
          .optional()
          .describe("非公開商品も対象にするか（既定 true）。公開中だけ見たい場合は false。"),
        max_items: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("走査する商品の最大件数（件、既定200件）。商品数が多いショップでは増やしてください。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const threshold = args.threshold ?? 5;
        const maxItems = args.max_items ?? 200;
const items = await fetchItems(pinnedClient(), maxItems, args.include_hidden === false ? true : undefined); // #287 重複排除+打ち切り開示
        const low = findLowStock(items, threshold);
        return ok({
          threshold,
          scanned_items: items.length,
          items_truncated_possible: items.length >= maxItems,
          low_stock_count: low.length,
          sold_out_count: low.filter((e) => e.stock === 0).length,
          items: low,
        });
      } catch (e) {
        return err(e);
      }
    },
  );

  // #86: 通知送信ゲート。dry_run既定trueで、送信には confirm=true と
  // dry_run=false の両方の明示が必要（誤送信・メンション事故防止）。
  const notifyArgs = {
    confirm: z.boolean().optional().describe("trueのときだけ実際に送信します（dry_run=falseも必要）。省略・false（既定）は送信しません。"), ...confirmProfileArg, // #375
    dry_run: z.boolean().optional().describe("既定true（送信せず本文だけ返します。dry_runではWebhook URLは不要です）。送信するには confirm=true と dry_run=false を指定してください（実送信時のみ環境変数BASE_MCP_WEBHOOK_URLが必須です）。"),
  };
  const shouldSendNotify = (args: { confirm?: boolean; dry_run?: boolean }) =>
    args.confirm === true && args.dry_run === false;
  const notifyDryRunNote = "プレビューです（dry_runではWebhook URLは不要です）。送信するには confirm=true と dry_run=false を指定してください（実送信時のみ環境変数BASE_MCP_WEBHOOK_URLが必須です）。";
  // #661/#662 取得中キャンセルでは送信しない。本文確定後の実チャンク数で予算を
  // 再判定し、概算≤残量<実数なら送らず予算も消費しない（settleで予約返却）。
  const assertNotifySendable = (text: string, signal?: AbortSignal): void => {
    if (signal?.aborted) throw new Error("キャンセルされたため実行しませんでした（0件は送信済み）。");
    const ctx = callContext.getStore();
    const limit = ctx?.writeBudgetLimit;
    if (limit === null || limit === undefined) return;
    const actual = countWebhookChunks(text);
    if (actual === null) return; // URL未設定・不正は送信側エラーに委ねる
    const reserved = ctx?.reservedWrites ?? 0;
    if (writeCount - reserved + actual > limit)
      throw new Error(`セッション書き込み上限（${limit}回）に達するため実行しませんでした（今回${actual}件）。続ける場合は上限を見直して再起動してください。`);
  };

  server.registerTool("notify_low_stock", {
    title: "在庫アラートをSlack/Discordへ通知",
    description: "在庫僅少・売り切れをSlackまたはDiscordのWebhookへ通知します。dry_run既定trueで、dry_run（プレビュー）ではWebhook URLは不要です。実送信時（confirm=trueかつdry_run=false）のみ環境変数BASE_MCP_WEBHOOK_URLが必須です。必要なスコープ: items.read。",
    inputSchema: {
      threshold: z.number().int().min(0).max(1000).optional().describe("在庫僅少とみなすしきい値（個、既定5個）。この値以下の在庫を通知します。"),
      max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（件、既定200件）。商品数が多いショップでは増やしてください。"),
      ...notifyArgs,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, // #372
  }, async (args, extra) => {
    try {
      const maxItems = args.max_items ?? 200;
      const items = await fetchItems(pinnedClient(), maxItems);
      const truncated = items.length >= maxItems; // #287 打ち切りを通知文にも明示
      const low = findLowStock(items, args.threshold ?? 5);
      const text = `[${pinnedProfile()}] ` + (low.length ? `在庫アラート: ${low.length}件\n` + low.map((e)=>`- ${e.item_name} 在庫${e.stock}`).join("\n") : "在庫アラート: 対象なし") + (truncated ? `\n※商品${maxItems}件まで走査（途中集計の可能性あり）` : "");
      if (shouldSendNotify(args)) { const pe = profileGateError((args as any).confirm_profile); if (pe) return err(new Error(pe)); if (mockMode) return err(new Error("モックモードでは実Webhookへ送信しません。")); } // #384
      if (!shouldSendNotify(args)) return ok({ dry_run: true, count: low.length, scanned_items: items.length, items_truncated_possible: truncated, text, note: notifyDryRunNote });
      const sendText = maskPii ? scrubPiiText(text) : text; assertNotifySendable(sendText, extra?.signal); // #661/#662
      const sent = await sendWebhook(sendText, fetch, 10_000, undefined, extra?.signal); // #467/#661
      return ok({ notified: true, count: low.length, scanned_items: items.length, items_truncated_possible: truncated, webhook: sent });
    } catch (e) { return err(e); }
  });

  server.registerTool(
    "shop_insights",
    {
      title: "ショップ分析・改善提案",
      description:
        "商品と直近の注文をローカル計算で分析し、未発送・売り切れ・在庫僅少・説明文なし・画像なし・非公開放置を洗い出して日本語の改善提案を返します。" +
        "「ショップの改善点を教えて」「何から直せばいい？」といった運営判断に使ってください。注文者情報は返しません。" +
        "必要なスコープ: items.read / orders.read。",
      inputSchema: {
        threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（個、既定5個）。"),
        max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（件、既定200件）。商品数が多いショップでは増やしてください。"),
        ordered_from_date: dateString().optional().describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: dateString().optional().describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const maxItems = args.max_items ?? 200;
        const items = await fetchItems(pinnedClient(), maxItems); // #287
        const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date);
        return ok({ ...analyzeShop(items, orders, args.threshold ?? 5), scanned_items: items.length, items_truncated_possible: items.length >= maxItems, orders_scanned: orders.length, orders_truncated: truncated });
      } catch (e) {
        return err(e);
      }
    },
  );

  server.registerTool(
    "create_item_draft",
    {
      title: "商品下書き作成（非公開固定）",
      description:
        "商品を非公開の下書きとして作成します。BASE API仕様上、作成時は常に非公開です。公開はこのツールではできません。" +
        "安全のため、環境変数 BASE_MCP_ENABLE_WRITE=1 が必要で、confirm=true を指定しない限りプレビュー（dry-run）だけを返します。" +
        "必要なスコープ: items.create。",
      inputSchema: {
        name: z.string().min(1).max(255).describe("作成する商品名（最大255文字、非公開の下書きとして作成）。"),
        price: z.number().int().min(0).max(100_000_000).describe("価格（円、0以上）。"),
        stock: z.number().int().min(0).max(1_000_000).optional().describe("在庫数（個、既定0）。"),
        detail: z.string().max(100_000).optional().describe("商品説明文。省略時は未設定。"),
        identifier: z.string().max(50).regex(/^[a-zA-Z0-9_-]+$/).optional().describe("商品コード。省略時は未設定。"),
        confirm: z.boolean().optional().describe("trueのときだけ実際に作成します。省略時はプレビューだけ返します。"), ...confirmProfileArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const payload = {
          name: args.name,
          price: args.price,
          stock: args.stock ?? 0,
          ...(args.detail !== undefined ? { detail: args.detail } : {}),
          ...(args.identifier !== undefined ? { identifier: args.identifier } : {}),
          visible: false,
        };
        if (!args.confirm) {
          return ok({ dry_run: true, will_create_visible: false, payload, note: "プレビューです。作成するには confirm=true を指定してください。作成しても非公開のままです。" });
        }
        const profileError = profileGateError(args.confirm_profile);
        if (profileError) return err(new Error(profileError));
        if (!envFlag(process.env.BASE_MCP_ENABLE_WRITE)) {
          return err(new Error("書き込みは無効です。環境変数 BASE_MCP_ENABLE_WRITE=1 を設定し、items.create スコープのトークンを使ってください。"));
        }
        const created = await createItemViaApi(payload);
        const snapshot = creationSnapshot("create_item_draft", args.name, { existed: false }, "delete_item",
          "作成前は存在しませんでした。戻す（消す）場合は、作成された商品IDを指定して delete_item（危険操作・既定無効）で削除してください。非公開のまま放置してもショップには表示されません。");
        return ok({ dry_run: false, created_visible: false, item: compactValue(created), ...withUndo(snapshot) });
      } catch (e) {
        return err(e);
      }
    },
  );


  server.registerTool("notify_undispatched", {
    title: "未発送アラートをSlack/Discordへ通知",
    description:
      "未発送注文を古い順に抽出し、SlackまたはDiscordのWebhookへ通知します。注文者情報は含めません（注文キー・経過日数・金額のみ）。" +
      "dry_run既定trueで、dry_run（プレビュー）ではWebhook URLは不要です。実送信時（confirm=trueかつdry_run=false）のみ環境変数BASE_MCP_WEBHOOK_URLが必須です。必要なスコープ: orders.read。",
    inputSchema: {
      min_age_days: z.number().int().min(0).max(365).optional().describe("この日数以上滞留した未発送だけ通知（日、既定0日=全件）。日時不明の注文は1日以上指定時は含めません。"),
      ordered_from_date: dateString().optional().describe("検索開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
      ordered_to_date: dateString().optional().describe("検索終了日（YYYY-MM-DD、JST）。省略時は当日。"),
      ...notifyArgs,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, // #372
  }, async (args, extra) => {
    try {
      const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date);
      const list = findUndispatched(orders).filter((e) => (e.age_days ?? ((args.min_age_days ?? 0)===0?0:-1)) >= (args.min_age_days ?? 0)); // #613 日時不明は全件通知時のみ含める
      const text = `[${pinnedProfile()}] ` + (list.length
        ? `未発送アラート: ${list.length}件\n` + list.slice(0, 20).map((e) => `- ${maskPii?"(注文キー伏せ)":e.unique_key} ${e.age_days===null?"経過日数不明":`${e.age_days}日経過`} ${e.total===null?"金額不明":`${e.total.toLocaleString("ja-JP")}円`}`).join("\n") // #599/#613
        : "未発送アラート: 対象なし") + (truncated ? "\n※取得上限のため途中集計です" : "");
      if (!shouldSendNotify(args)) return ok({ dry_run: true, count: list.length, truncated, undispatched: list, text, note: notifyDryRunNote });
      { const pe = profileGateError((args as any).confirm_profile); if (pe) return err(new Error(pe)); if (mockMode) return err(new Error("モックモードでは実Webhookへ送信しません。")); } // #384
      const sendText = maskPii ? scrubPiiText(text) : text; assertNotifySendable(sendText, extra?.signal); // #661/#662
      const sent = await sendWebhook(sendText, fetch, 10_000, undefined, extra?.signal); // #566/#661
      return ok({ notified: true, count: list.length, truncated, webhook: sent });
    } catch (e) { return err(e); }
  });

  server.registerTool("notify_daily_sales", {
    title: "売上レポートをSlack/Discordへ通知",
    description:
      "指定期間（既定は直近7日相当の検索範囲）の売上集計をSlackまたはDiscordのWebhookへ通知します。注文者情報は含めません。" +
      "dry_run既定trueで、dry_run（プレビュー）ではWebhook URLは不要です。実送信時（confirm=trueかつdry_run=false）のみ環境変数BASE_MCP_WEBHOOK_URLが必須です。必要なスコープ: orders.read。",
    inputSchema: {
      ordered_from_date: dateString().optional().describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の6日前（直近7日）。"),
      ordered_to_date: dateString().optional().describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。"),
      ...notifyArgs,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, // #372
  }, async (args, extra) => {
    try {
      const to=args.ordered_to_date??new Date(Date.now()+9*3600e3).toISOString().slice(0,10); const from=args.ordered_from_date??addDaysToDateString(to,-6); const { orders, truncated } = await fetchOrders(pinnedClient(), from, to); // #345
      const s = summarizeSales(orders);
      const text =
        `[${pinnedProfile()}] 売上レポート（${from}〜${to}）: ${s.total_sales.toLocaleString("ja-JP")}円 / ${s.order_count}件（平均${s.average_order_value.toLocaleString("ja-JP")}円）` +
        `\n未発送: ${s.undispatched_count}件` + (s.total_missing_orders ? `\n※合計金額が欠落した注文${s.total_missing_orders}件は売上・平均に含めていません` : "") + (truncated ? "\n※取得上限のため途中集計です" : ""); // #599
      if (!shouldSendNotify(args)) return ok({ dry_run: true, summary: s, truncated, text, note: notifyDryRunNote });
      { const pe = profileGateError((args as any).confirm_profile); if (pe) return err(new Error(pe)); if (mockMode) return err(new Error("モックモードでは実Webhookへ送信しません。")); } // #384
      const sendText = maskPii ? scrubPiiText(text) : text; assertNotifySendable(sendText, extra?.signal); // #661/#662
      const sent = await sendWebhook(sendText, fetch, 10_000, undefined, extra?.signal); // #566/#661
      return ok({ notified: true, summary: s, truncated, webhook: sent });
    } catch (e) { return err(e); }
  });

  server.registerTool(
    "multi_shop_summary",
    {
      title: "多店舗サマリー",
      description:
        "複数ショップの売上・未発送・在庫僅少をまとめて集計します。" +
        "環境変数 BASE_MCP_SHOPS に店舗エイリアスをカンマ区切りで並べ、各トークンを BASE_MCP_TOKEN_<エイリアス大文字> に設定してください。" +
        "未設定時は既定トークンの1店舗だけを集計します。トークンの値は返しません。必要なスコープ: user.read / items.read / orders.read。",
      inputSchema: {
        threshold: z.number().int().min(0).max(10000).optional().describe("在庫僅少のしきい値（個、既定5個）。"),
        ordered_from_date: dateString().optional().describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: dateString().optional().describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        // #583 allShopProfiles を正とする。main=BASE_ACCESS_TOKEN のとき暗黙defaultを
        // 足すと同一ショップを二重計上し、切替後に pinnedClient を "default" と
        // 誤ラベルするため、暗黙defaultは allShopProfiles が含む場合だけ数える。
        // 初期プロファイルは initialClient（トークンファイル解決済み）を使い、
        // それ以外は各envのトークンで作る。同一トークン値の重複（#585）は
        // 二重計上を避けて後続を除外し、除外した名前を開示する。
        const shops: Array<{ alias: string; client: BaseClient }> = [];
        const duplicateSkipped: string[] = [];
        const seenTokenValues = new Set<string>();
        for (const profile of allShopProfiles(process.env)) {
          const token = process.env[profile.tokenEnv]?.trim(); // #352 空白は未設定
          // #666 初期クライアント解決済みトークン（ファイル経由含む）と同値の他店舗は二重計上しない
          if (profile.name !== initialProfileName && token && initialClient.matchesToken(token)) { duplicateSkipped.push(profile.name); continue; }
          if (token && seenTokenValues.has(token)) { duplicateSkipped.push(profile.name); continue; }
          if (token) seenTokenValues.add(token);
          if (profile.name === initialProfileName) { shops.push({ alias: profile.name, client: initialClient }); continue; }
          if (!token) return err(new Error(`店舗「${profile.name}」のトークンが未設定です。環境変数 ${profile.tokenEnv} を設定してください。`));
          shops.push({ alias: profile.name, client: clientFactory(token) });
        }
        const results = [];
        let totalSales = 0;
        let totalMissingOrders = 0;
        let totalOrders = 0;
        let totalUndispatched = 0;
        for (const shop of shops) {
          try {
            const user = await shop.client.get<{ shop?: { name?: string; url?: string } }>("/api/user");
            const { orders, truncated } = await fetchOrders(shop.client, args.ordered_from_date, args.ordered_to_date);
            const items = await fetchItems(shop.client, 200);
            const s = summarizeSales(orders);
            totalSales += s.total_sales;
            totalMissingOrders += s.total_missing_orders;
            totalOrders += s.order_count;
            totalUndispatched += s.undispatched_count;
            results.push({
              alias: shop.alias,
              shop_name: user.shop?.name ?? null,
              shop_url: user.shop?.url ?? null,
              sales: s,
              low_stock_count: findLowStock(items, args.threshold ?? 5).length, orders_truncated: truncated, items_scanned: items.length, items_truncated_possible: items.length >= 200,
            });
          } catch (e) {
            results.push({ alias: shop.alias, error: e instanceof Error ? e.message : String(e) });
          }
        }
        const succeeded = results.filter((r:any)=>!("error" in r)).length; // #365
        return ok({
          active_profile: pinnedProfile(),
          shop_count: shops.length, succeeded_shop_count: succeeded, totals_partial: succeeded<shops.length || results.some((r:any)=>r.orders_truncated||r.items_truncated_possible), // #403 打ち切りも部分集計
          totals: { total_sales: totalSales, total_missing_orders: totalMissingOrders, order_count: totalOrders, undispatched_count: totalUndispatched },
          ...(duplicateSkipped.length ? { duplicate_token_profiles_skipped: duplicateSkipped, warning: `同一トークン値のプロファイル（${duplicateSkipped.join(", ")}）は同一ショップの二重計上を避けるため集計から除外しました。` } : {}), // #585
          shops: results,
        });
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "suggest_item_copy",
    {
      title: "商品説明・タイトル補助",
      description:
        "商品名と特徴から、SEOタイトル候補・説明文下書き・チェックリストをローカル生成します。外部AIは呼ばず、入力された事実だけを使います。" +
        "item_idを指定すると既存商品の説明文・画像の不足も指摘します。必要なスコープ: items.read（item_id指定時）。",
      inputSchema: {
        name: z.string().min(1).max(255).optional().describe("商品名。item_id指定時は省略可（既存商品名を使います）。"),
        item_id: z.number().int().min(0).optional().describe("既存商品ID。指定時は商品情報を読み取って不足を指摘します。省略時は入力値だけで生成します。"),
        features: z.array(z.string().max(255)).max(20).optional().describe("特徴の箇条書き（事実のみ、最大20件）。省略時はなし。"),
        target: z.string().max(100).optional().describe("対象・用途（例: 同人イベント参加者向け）。省略時は未指定。"),
        tone: z.enum(["polite", "casual", "creator"]).optional().describe("文体。polite=丁寧（既定）、casual=くだけた、creator=頒布向け。"),
        price: z.number().int().min(0).optional().describe("価格（円）。item_id指定時は省略可。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        let name = args.name;
        let currentDetail: string | null | undefined;
        let imageCount: number | undefined;
        let price = args.price;
        if (args.item_id !== undefined) {
          const item = await pinnedClient().get<{ name: string; detail?: string | null; images?: unknown[]; price?: number }>(`/api/items/${args.item_id}`);
          name = name ?? item.name;
          currentDetail = item.detail;
          imageCount = imageCountOf(item); // #488 img形状統一
          price = price ?? item.price;
        }
        if (!name) return err(new Error("name か item_id のどちらかが必要です。"));
        return ok(suggestItemCopy({ name, features: args.features, target: args.target, tone: args.tone, price, currentDetail, imageCount }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "suggest_price",
    {
      title: "価格提案",
      description:
        "原価・送料・手数料率・目標利益率から損益分岐と価格候補をローカル計算します。競合価格を渡すと中央値などの参考統計も返します。" +
        "手数料率は公式情報で確認した値を fee_rate_percent に入れてください。必要なスコープ: なし（API呼び出しなし）。",
      inputSchema: {
        cost: z.number().int().min(0).describe("原価（円、1個あたり）。"),
        shipping_cost: z.number().int().min(0).optional().describe("送料負担（円、既定0）。"),
        fee_rate_percent: z.number().min(0).max(99).optional().describe("手数料率（%、既定0）。現行手数料を確認して入れてください。"),
        target_margin_percent: z.number().min(0).max(99).optional().describe("目標利益率（%、既定30）。"),
        competitor_prices: z.array(z.number().int().min(1)).max(100).optional().describe("競合価格の一覧（円、最大100件）。省略時は競合比較なし。"),
        desired_price: z.number().int().min(1).optional().describe("検討中の価格（円）。指定時はその価格の利益率を評価します。省略時は評価なし。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        return ok(suggestPrice({
          cost: args.cost,
          shippingCost: args.shipping_cost,
          feeRatePercent: args.fee_rate_percent,
          targetMarginPercent: args.target_margin_percent,
          competitorPrices: args.competitor_prices,
          desiredPrice: args.desired_price,
        }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "customer_insights",
    {
      title: "リピーター分析（ハッシュ化）",
      description:
        "注文からリピーター率と購入回数上位を集計します。顧客はハッシュ化IDでのみ表示し、氏名・住所・メールアドレスそのものは返しません。" +
        "必要なスコープ: orders.read。",
      inputSchema: {
        ordered_from_date: dateString().optional().describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
        ordered_to_date: dateString().optional().describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。"),
        max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（1ページ200件、既定5ページ）。"),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
        const insights = analyzeCustomers(
          orders as Array<OrderSummaryLike & { customer?: { mail_address?: string | null } }>,
          customerHash,
        );
        return ok({ ...insights, truncated });
      } catch (e) { return err(e); }
    },
  );


  server.registerTool("get_order", {
    title: "注文詳細取得",
    description: "注文キーで注文明細・配送・決済内訳を取得します。注文者情報は既定でマスキングされ、環境変数BASE_MCP_UNMASK=1許可時のみそのまま返します。必要なスコープ: orders.read。",
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("注文キー。search_ordersで確認できます。"),
      include_personal_info: z.boolean().optional().describe("trueでも環境変数許可がない限りマスキングされます。既定false。"),
      compact: z.boolean().optional().describe("trueで軽量出力（トークン節約）。既定false（通常出力）。"),
    }, annotations: readOnly,
  }, async (args) => {
    try {
      const data = await pinnedClient().get(`/api/orders/${encodeURIComponent(args.unique_key)}`);
      const masked = args.include_personal_info && envFlag(process.env.BASE_MCP_UNMASK) ? data : maskPersonalInfo(data);
      return ok(maybeCompact(masked, args.compact));
    } catch (e) { return err(e); }
  });

  server.registerTool("list_item_images", {
    title: "商品画像一覧取得", description: "商品の画像一覧を取得します。画像不足チェックや並び順確認に使ってください。必要なスコープ: items.read。",
    inputSchema: { item_id: z.number().int().min(0).describe("対象商品のID（list_items等で確認）。") }, annotations: readOnly,
  }, async (args) => { try { return ok(await pinnedClient().get(`/api/items/${args.item_id}/images`, {}, { noCache: true })); } catch (e) { return err(e); } });

  server.registerTool("list_item_variations", {
    title: "商品種類一覧取得", description: "商品の種類（バリエーション）一覧と種類別在庫を取得します。必要なスコープ: items.read。",
    inputSchema: { item_id: z.number().int().min(0).describe("対象商品のID（list_items等で確認）。") }, annotations: readOnly,
  }, async (args) => { try { return ok(await pinnedClient().get(`/api/items/${args.item_id}/variations`, {}, { noCache: true })); } catch (e) { return err(e); } });

  server.registerTool("get_category", {
    title: "カテゴリ詳細取得", description: "カテゴリIDでカテゴリ詳細を取得します。必要なスコープ: items.read。",
    inputSchema: { category_id: z.number().int().min(0).describe("対象カテゴリのID（list_categories等で確認）。") }, annotations: readOnly,
  }, async (args) => { try { return ok(await pinnedClient().get(`/api/item_categories/${args.category_id}`, {}, { noCache: true })); } catch (e) { return err(e); } });

  server.registerTool("list_delivery_companies", {
    title: "配送業者一覧取得", description: "発送時に指定できる配送業者一覧を取得します。必要なスコープ: orders.read。",
    inputSchema: {}, annotations: readOnly,
  }, async () => { try { return ok(await pinnedClient().get("/api/delivery_companies")); } catch (e) { return err(e); } });

  server.registerTool("update_stock", {
    title: "在庫設定（要有効化）",
    description: "商品本体または種類の在庫数を絶対値で設定します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueの二段階が必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: {
      item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), count: z.number().int().min(0).max(100000).describe("設定する在庫数（個、絶対値。0で在庫切れ）。"),
      variation_id: z.number().int().min(1).optional().describe("種類（バリエーション）のID。種類を持つ商品では必須、種類なし商品では省略。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg,
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const payload = { count: args.count, ...(args.variation_id !== undefined ? { variation_id: args.variation_id } : {}) };
      if (!args.confirm) {
        let snapPart: Record<string, unknown>;
        try { const item = await fetchItemRec(args.item_id, true); attachPreviewState(stockStateKey(item, args.item_id, args.variation_id)); // #589
          snapPart = { snapshot: stockSnapshot(item, args.item_id, args.variation_id), current_stock: currentStock(item as any, args.variation_id) };
        } catch (e) { snapPart = { snapshot_error: `書き込み前スナップショットを取得できませんでした: ${e instanceof Error ? e.message : String(e)}` }; }
        return ok({ dry_run: true, item_id: args.item_id, payload, ...snapPart, preview_expires_at: previewExpiresAtIso(), note: "プレビューです。実行するにはconfirm=trueを指定してください。プレビュー後に在庫が変化した場合・有効期限（10分）を過ぎた場合は再プレビューが必要です。" });
      }
      const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
      const freshItem = await fetchItemRec(args.item_id, true);
      const bound = boundPreviewState(); // #589 状態変化検知
      if (bound !== undefined && bound !== stockStateKey(freshItem, args.item_id, args.variation_id)) return previewStateChangedError();
      const snapshot = stockSnapshot(freshItem, args.item_id, args.variation_id); // #353
      return ok({ dry_run: false, result: await pinnedClient().put(`/api/items/${args.item_id}/stock`, payload), ...withUndo(snapshot) });
    } catch (e) { return err(e); }
  });

  server.registerTool("update_item", {
    title: "商品編集（要有効化）",
    description: "商品名・説明文・商品コード・価格・同時購入上限を編集します。指定した項目だけ変更します。価格指定時は適用中のセール割引が解除されます。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: {
      item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"),
      name: z.string().min(1).max(255).optional().describe("新しい商品名。省略時は変更しません。"),
      detail: z.string().max(65535).nullable().optional().describe("新しい商品説明文。省略時は変更せず、nullでクリア。"),
      identifier: z.string().max(50).regex(/^[a-zA-Z0-9_-]+$/).nullable().optional().describe("新しい商品コード。省略時は変更せず、nullでクリア。"),
      price: z.number().int().min(50).max(100000000).optional().describe("新しい価格（円、50円以上）。指定時は適用中のセール割引が解除されます。省略時は変更しません。"),
      quantity_limit: z.number().int().min(1).max(100).nullable().optional().describe("同時購入数量の上限（個、1〜100）。省略時は変更せず、nullで上限解除。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg,
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const { item_id, confirm, confirm_profile, ...payload } = args;
      if (Object.keys(payload).length === 0) return err(new Error("変更する項目を1つ以上指定してください。"));
      if (!confirm) return ok({ dry_run: true, item_id, payload, ...(await trySnapshot(async () => { const item = await fetchItemRec(item_id, true); attachPreviewState(itemStateKey(item)); return itemUpdateSnapshot(item, item_id, payload); })), preview_expires_at: previewExpiresAtIso(), warning: payload.price !== undefined ? "価格変更でセール割引が解除されます。" : null }); // #660
      const gate = writeGate(confirm, confirm_profile); if (gate) return gate;
      const freshItem = await fetchItemRec(item_id, true);
      const boundItem = boundPreviewState(); if (boundItem !== undefined && boundItem !== itemStateKey(freshItem)) return previewStateChangedError(); // #660
      const snapshot = itemUpdateSnapshot(freshItem, item_id, payload); // #353
      return ok({ dry_run: false, result: await pinnedClient().post(`/api/items/${item_id}`, payload), ...withUndo(snapshot) });
    } catch (e) { return err(e); }
  });

  server.registerTool("create_category", {
    title: "カテゴリ作成（要有効化）",
    description: "カテゴリを作成します。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: {
      name: z.string().min(1).max(30).describe("作成するカテゴリ名（最大30文字）。"),
      parent_id: z.number().int().min(0).nullable().optional().describe("親カテゴリID。省略・nullで最上位カテゴリとして作成。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg,
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      const payload = { name: args.name, ...(args.parent_id !== undefined ? { parent_id: args.parent_id } : {}) };
      if (!args.confirm) return ok({ dry_run: true, payload });
      const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
      const result = await pinnedClient().post("/api/item_categories", payload);
      const snapshot = creationSnapshot("create_category", args.name, { existed: false }, "delete_category",
        "作成前は存在しませんでした。戻す（消す）場合は、作成されたカテゴリIDを指定して delete_category（危険操作・既定無効）で削除してください。");
      return ok({ dry_run: false, result, ...withUndo(snapshot) });
    } catch (e) { return err(e); }
  });

  server.registerTool("set_shop_memo", {
    title: "注文ショップメモ更新（要有効化）",
    description: "注文のショップ内部メモを設定します。空文字で削除します。購入者へメールは送られません。環境変数BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: orders.read / orders.update。",
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"), text: z.string().max(1000).describe("設定するショップ内部メモ本文（最大1000文字、空文字で削除。購入者には送られません）。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg,
    }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async (args) => {
    try {
      let memoState = "";
      const memoSnapshot = async () => {
        const order = unwrapRec(await pinnedClient().get(`/api/orders/${encodeURIComponent(args.unique_key)}`, {}, { noCache: true }), "order");
        memoState = orderStateKey(order); // #660
        const memo = order.shop_memo;
        const beforeText = typeof memo === "string" ? memo
          : memo !== null && typeof memo === "object" && typeof (memo as Rec).text === "string" ? (memo as Rec).text as string
          : typeof order.memo === "string" ? order.memo : null;
        return shopMemoSnapshot(args.unique_key, beforeText);
      };
      if (!args.confirm) { const snap = await trySnapshot(memoSnapshot); if ("snapshot" in snap) attachPreviewState(memoState); return ok({ dry_run: true, unique_key: args.unique_key, text_length: args.text.length, ...snap, preview_expires_at: previewExpiresAtIso() }); } // #660
      const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
      const snapshot = await memoSnapshot();
      const boundMemo = boundPreviewState(); if (boundMemo !== undefined && boundMemo !== memoState) return previewStateChangedError(); // #660
      const result = await pinnedClient().put(`/api/orders/${encodeURIComponent(args.unique_key)}/shop_memo`, { text: args.text });
      return ok({ dry_run: false, result: { updated: true, text_length: args.text.length }, ...withUndo(snapshot) }); // #527 本文を返さない
    } catch (e) { return err(e); }
  });

  const periodSchema = {
    ordered_from_date: dateString().optional().describe("集計開始日（YYYY-MM-DD、JST）。省略時は終了日の3ヶ月前。"),
    ordered_to_date: dateString().optional().describe("集計終了日（YYYY-MM-DD、JST）。省略時は当日。"),
    max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（1ページ200件、既定5ページ）。"),
  };

  server.registerTool("best_sellers", {
    title: "売れ筋・死に筋分析",
    description: "注文明細を取得して商品別売上ランキングと、期間内に売れなかった公開在庫（死に筋候補）を集計します。明細取得は注文件数分のAPI呼び出しになるためmax_order_detailsで上限を指定してください。必要なスコープ: orders.read / items.read。",
    inputSchema: { ...periodSchema, max_order_details: z.number().int().min(1).max(200).optional().describe("明細取得する注文の上限（件、既定50件）。"), max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（件、既定200件）。商品数が多いショップでは増やしてください。") },
    annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      const det = await fetchOrderDetails(orders, args.max_order_details ?? 50); const details=det.details;
      const items = await fetchItems(pinnedClient(), args.max_items ?? 200);
      return ok({ ...analyzeBestSellers(details, items, det.sampled, det.estimate_scale), fetched_orders: orders.length, truncated, details_eligible: orders.filter((o)=>!isCancelled(o)).length, details_fetched: details.length, details_failed: det.failed, details_truncated: det.eligible > (args.max_order_details ?? 50), details_sampled: det.sampled, details_estimate_scale: det.estimate_scale, details_represented: det.represented, details_missing_unique_key_orders: det.missing_unique_key_orders, items_scanned: items.length, items_truncated_possible: items.length >= (args.max_items ?? 200) });
    } catch (e) { return err(e); }
  });

  server.registerTool("category_insights", {
    title: "カテゴリ別分析",
    description: "カテゴリ別の商品数・在庫金額・説明文/画像不足を集計します。max_order_detailsを指定すると注文明細からカテゴリ別売上も集計します。必要なスコープ: items.read / orders.read。",
    inputSchema: { ...periodSchema, max_items: z.number().int().min(1).max(1000).optional().describe("走査する商品の最大件数（件、既定200件）。商品数が多いショップでは増やしてください。"), max_order_details: z.number().int().min(0).max(200).optional().describe("明細取得する注文の上限（件、既定0件=明細取得なし）。") },
    annotations: readOnly,
  }, async (args) => {
    try {
      const items = await fetchItems(pinnedClient(), args.max_items ?? 200);
      let details: OrderDetailLike[] = []; let ordersTruncated = false; let detailsFailed=0; let detailsEligible=0; let detailsSampled=false; let detailsScale=1; let detailsRepresented=0; let detailsMissingKey=0;
      if ((args.max_order_details ?? 0) > 0) {
        const r = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5); ordersTruncated = r.truncated;
        const det = await fetchOrderDetails(r.orders, args.max_order_details!); details=det.details; detailsFailed=det.failed; detailsEligible=det.eligible; detailsSampled=det.sampled; detailsScale=det.estimate_scale; detailsRepresented=det.represented; detailsMissingKey=det.missing_unique_key_orders;
      }
      return ok({ ...(analyzeCategories(items as never, details, detailsScale) as Record<string, unknown>), items_scanned: items.length, items_truncated_possible: items.length >= (args.max_items ?? 200), orders_truncated: ordersTruncated, details_fetched: details.length, details_failed: detailsFailed, details_truncated: detailsEligible > (args.max_order_details ?? 0), details_sampled: detailsSampled, details_estimate_scale: detailsScale, details_represented: detailsRepresented, details_missing_unique_key_orders: detailsMissingKey });
    } catch (e) { return err(e); }
  });

  server.registerTool("campaign_report", {
    title: "キャンペーン・流入分析",
    description: "クーポン/コイン割引の利用状況、流入元ドメイン、注文経路別売上を集計します。キャンペーン期間を指定して前後比較に使ってください。必要なスコープ: orders.read。",
    inputSchema: periodSchema, annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      return ok({ ...analyzeCampaign(orders as OrderDetailLike[]), truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("seasonal_forecast", {
    title: "月別・曜日別推移と単純見込み",
    description: "月別・曜日別売上推移と直近月平均による翌月見込みを返します。単純平均の目安であり、イベント等の要因は含みません。必要なスコープ: orders.read。",
    inputSchema: periodSchema, annotations: readOnly,
  }, async (args) => {
    try {
      const period=resolveSeasonalPeriod({ from: args.ordered_from_date, to: args.ordered_to_date }); // #479 省略時直近3ヶ月〜当日・片側補完
      const { orders, truncated } = await fetchOrders(pinnedClient(), period.from, period.to, args.max_pages ?? 5);
      return ok({ ...analyzeSeasonality(orders, period), truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("sales_report", {
    title: "売上レポート生成（Markdown/CSV）",
    description: "売上・未発送・クーポン・日別/月別推移をMarkdownまたはCSVレポートとして生成します。個人情報は含みません。定期レポートの材料に使ってください。必要なスコープ: orders.read。",
    inputSchema: { ...periodSchema, format: z.enum(["markdown", "csv"]).optional().describe("出力形式。markdown（既定）またはcsv。") },
    annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      return ok({ format: args.format ?? "markdown", truncated, report: buildSalesReport(orders as OrderDetailLike[], args.format ?? "markdown", { from: args.ordered_from_date, to: args.ordered_to_date }) });
    } catch (e) { return err(e); }
  });

  server.registerTool("competitor_price_check", {
    title: "競合価格ポジション確認",
    description: "自商品価格と、利用者が調べた競合価格一覧を比較し、中央値との差と位置づけを返します。競合サイトの自動取得はしません。必要なスコープ: item_id指定時のみ items.read（own_price指定時はなし）。",
    inputSchema: {
      item_id: z.number().int().min(0).optional().describe("自店商品のID。own_price省略時にこの商品の価格を使います。"),
      own_price: z.number().int().min(1).optional().describe("自店価格（円）。item_id指定時は省略可。"),
      competitor_prices: z.array(z.number().int().min(1)).min(1).max(100).describe("比較する競合価格の一覧（円、1〜100件）。"),
    }, annotations: readOnly,
  }, async (args) => {
    try {
      let own = args.own_price;
      if (own === undefined && args.item_id !== undefined) {
        const item = await pinnedClient().get<{ price?: number }>(`/api/items/${args.item_id}`);
        own = item.price;
      }
      if (!own) return err(new Error("own_price か item_id のどちらかが必要です。"));
      const sorted = [...args.competitor_prices].sort((a, b) => a - b);
      const median = sorted.length%2?sorted[Math.floor(sorted.length/2)]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2; // #303
      const cheaper = sorted.filter((p) => p < own!).length;
      return ok({
        own_price: own, competitor_count: sorted.length,
        competitor_min: sorted[0], competitor_median: median, competitor_max: sorted[sorted.length - 1],
        diff_from_median_yen: own - median,
        diff_from_median_percent: Math.round((own - median) / median * 1000) / 10,
        cheaper_competitors: cheaper,
        position: own < median ? "中央値より安い" : own > median ? "中央値より高い" : "中央値と同額",
        note: "競合価格は利用者入力です。自動取得・価格の断定はしません。",
      });
    } catch (e) { return err(e); }
  });


  const writeAnn = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
  const idPat = /^[a-zA-Z0-9_-]+$/;
  // 種類・画像・カテゴリ編集・並び順・ファイル・一括（v0.0.5、全て要有効化＋confirm、省略時dry-run）
  server.registerTool("add_variation", {
    title: "種類追加（要有効化）",
    description: "商品に種類を追加します。在庫は作成直後0で、update_stockで設定してください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), name: z.string().min(1).max(255).describe("追加する種類名（色・サイズ等、最大255文字）。"),
      identifier: z.string().max(50).regex(idPat).nullable().optional().describe("種類コード（英数字・ハイフン・アンダースコア、最大50文字）。省略時は未設定。"),
      barcode: z.string().max(50).regex(idPat).nullable().optional().describe("種類のバーコード（JAN/GTIN等）。省略・null時は未設定。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const { item_id, confirm, confirm_profile, ...payload } = args;
    if (!confirm) return ok({ dry_run: true, item_id, payload, note: "作成直後の在庫は0です。" });
    const gate = writeGate(confirm, confirm_profile); if (gate) return gate;
    const result = await pinnedClient().post(`/api/items/${item_id}/variations`, payload);
    const snapshot = creationSnapshot("add_variation", String(item_id), { item_id }, "delete_variation", "戻す場合は、作成された種類IDを指定して delete_variation（危険操作・既定無効）で削除してください。");
    return ok({ dry_run: false, result, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("update_variation", {
    title: "種類編集（要有効化）",
    description: "種類名・種類コード・JAN/GTINを変更します。指定項目だけ変更し、identifier/barcodeはnullでクリアできます。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), variation_id: z.number().int().min(1).describe("編集する種類のID（list_item_variationsで確認）。"),
      name: z.string().min(1).max(255).optional().describe("新しい種類名。省略時は変更しません。"),
      identifier: z.string().max(50).regex(idPat).nullable().optional().describe("新しい種類コード。省略時は変更せず、nullでクリア。"),
      barcode: z.string().max(50).regex(idPat).nullable().optional().describe("新しいバーコード（JAN/GTIN等）。省略時は変更せず、nullでクリア。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const { item_id, variation_id, confirm, confirm_profile, ...payload } = args;
    if (Object.keys(payload).length === 0) return err(new Error("変更する項目を1つ以上指定してください。"));
    let varState = "";
    const varSnapshot = async (fresh=false) => {
      const data = await pinnedClient().get(`/api/items/${item_id}/variations`, {}, { noCache: fresh }) as { variations?: Rec[] } | Rec[]; // #500 実行時は最新で照合
      const list = Array.isArray(data) ? data : data.variations ?? [];
      const variation = list.find((v) => Number(v.id) === variation_id);
      if (!variation) throw new Error(`種類が見つかりません: item_id=${item_id}, variation_id=${variation_id}`);
      varState = JSON.stringify(list.map((v) => variationStateKey(v))); // #660 全種類の指紋
      return variationSnapshot(variation, item_id, variation_id, payload);
    };
    if (!confirm) { const snap = await trySnapshot(() => varSnapshot(true)); if ("snapshot" in snap) attachPreviewState(varState); return ok({ dry_run: true, item_id, variation_id, payload, ...snap, preview_expires_at: previewExpiresAtIso() }); } // #660
    const gate = writeGate(confirm, confirm_profile); if (gate) return gate;
    const snapshot = await varSnapshot(true); // #500
    const boundVar = boundPreviewState(); if (boundVar !== undefined && boundVar !== varState) return previewStateChangedError(); // #660
    return ok({ dry_run: false, result: await pinnedClient().post(`/api/items/${item_id}/variations/${variation_id}`, payload), ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_variations", {
    title: "種類の並び替え（要有効化）",
    description: "その商品の全種類IDを表示順に並べて指定します（全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"),
      variation_ids: z.array(z.number().int().min(0)).min(1).max(1000).describe("その商品の全種類IDを表示順に並べた配列（1〜1000件、全置換・部分指定と重複は不可）。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    if (new Set(args.variation_ids).size !== args.variation_ids.length) return err(new Error("variation_idsに重複があります。"));
    const reorderSnap = async () => {
      const data = await pinnedClient().get(`/api/items/${args.item_id}/variations`, {}, { noCache: true }) as { variations?: Rec[] } | Rec[];
      const ids = (Array.isArray(data) ? data : data.variations ?? []).map((v) => Number(v.id));
      return reorderSnapshot("reorder_variations", args.item_id, ids);
    };
    { const cur=await reorderSnap(); const curIds=((cur.before as Record<string,unknown>).variation_ids??(cur.before as Record<string,unknown>).image_ids??[]) as number[]; if(JSON.stringify([...curIds].sort((a,b)=>a-b))!==JSON.stringify([...args.variation_ids].sort((a,b)=>a-b))) return err(new Error("全IDの指定が必要です（部分指定は削除迂回になるため不可）。現在のID: "+curIds.join(", "))); }
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, variation_ids: args.variation_ids, ...(await trySnapshot(reorderSnap)) });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = await reorderSnap();
    { const curIds=(((snapshot.before as Record<string,unknown>).variation_ids??[]) as number[]); if(JSON.stringify([...curIds].sort((a,b)=>a-b))!==JSON.stringify([...args.variation_ids].sort((a,b)=>a-b))) return err(new Error("実行直前に種類が変化したため実行しませんでした。全IDを再確認してください。現在のID: "+curIds.join(", "))); } // #387
    const result = await pinnedClient().put(`/api/items/${args.item_id}/variations`, { variation_ids: args.variation_ids });
    return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("create_upload_url", {
    title: "画像アップロード先発行（要有効化）",
    description: "商品画像用にアップロード先とfile_idを発行します。発行後、upload_urlへupload_fields全項目＋fileをmultipart/form-dataで送信し、add_item_imageへfile_idを渡してください。upload_url/upload_fieldsは期限付きの送信先情報のため共有しないでください。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: files.write。",
    inputSchema: { content_type: z.enum(["image/gif", "image/jpeg", "image/png"]).describe("アップロードする画像の形式。image/gif・image/jpeg・image/pngのいずれか。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const payload = { purpose: "item_image", content_type: args.content_type };
    if (!args.confirm) return ok({ dry_run: true, payload, note: "発行だけではアップロード完了しません。" });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const result = await pinnedClient().post("/api/files", payload);
    const snapshot = creationSnapshot("create_upload_url", args.content_type, { issued: false }, null,
      "発行したアップロード先・file_idには期限があり、取り消しは不要です（使わなければ失効します）。undo不可ではなく、戻す操作自体がありません。");
    return ok({ dry_run: false, result, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("add_item_image", {
    title: "商品画像追加（要有効化）",
    description: "アップロード済みfile_idで商品画像を末尾に追加します（最大20枚）。手順はcreate_upload_url→ファイル送信→本ツールです。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), file_id: z.string().min(1).max(1024).describe("create_upload_urlで発行し、ファイル送信済みのfile_id。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, file_id_length: args.file_id.length });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const result = await pinnedClient().post(`/api/items/${args.item_id}/images`, { file_id: args.file_id });
    const snapshot = creationSnapshot("add_item_image", String(args.item_id), { item_id: args.item_id }, "delete_item_image",
      "戻す場合は、追加された画像IDを指定して delete_item_image（危険操作・既定無効）で削除してください。");
    return ok({ dry_run: false, result, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_item_images", {
    title: "商品画像の並び替え（要有効化）",
    description: "その商品の全画像IDを表示順に並べて指定します（1〜20件、全置換、部分指定・重複不可）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"),
      image_ids: z.array(z.number().int().min(0)).min(1).max(20).describe("その商品の全画像IDを表示順に並べた配列（1〜20件、全置換・部分指定と重複は不可）。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    if (new Set(args.image_ids).size !== args.image_ids.length) return err(new Error("image_idsに重複があります。"));
    const reorderSnap = async () => {
      const data = await pinnedClient().get(`/api/items/${args.item_id}/images`, {}, { noCache: true }) as { images?: Rec[] } | Rec[];
      const ids = (Array.isArray(data) ? data : data.images ?? []).map((i) => Number(i.id));
      return reorderSnapshot("reorder_item_images", args.item_id, ids);
    };
    { const cur=await reorderSnap(); const curIds=((cur.before as Record<string,unknown>).variation_ids??(cur.before as Record<string,unknown>).image_ids??[]) as number[]; if(JSON.stringify([...curIds].sort((a,b)=>a-b))!==JSON.stringify([...args.image_ids].sort((a,b)=>a-b))) return err(new Error("全IDの指定が必要です（部分指定は削除迂回になるため不可）。現在のID: "+curIds.join(", "))); }
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, image_ids: args.image_ids, ...(await trySnapshot(reorderSnap)) });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = await reorderSnap();
    { const curIds=(((snapshot.before as Record<string,unknown>).image_ids??[]) as number[]); if(JSON.stringify([...curIds].sort((a,b)=>a-b))!==JSON.stringify([...args.image_ids].sort((a,b)=>a-b))) return err(new Error("実行直前に画像が変化したため実行しませんでした。全IDを再確認してください。現在のID: "+curIds.join(", "))); } // #387
    const result = await pinnedClient().put(`/api/items/${args.item_id}/images`, { image_ids: args.image_ids });
    return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("update_category", {
    title: "カテゴリ編集（要有効化）",
    description: "カテゴリの表示名を変更します。上位カテゴリ・並び順は変更できません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: { category_id: z.number().int().min(1).describe("対象カテゴリのID（list_categories等で確認）。"), name: z.string().min(1).max(30).describe("新しいカテゴリ名（最大30文字）。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    let catState = "";
    const catSnap = async () => { const cat = unwrapRec(await pinnedClient().get(`/api/item_categories/${args.category_id}`, {}, { noCache: true }), "category"); catState = categoryStateKey(cat); return categorySnapshot(cat, args.category_id); }; // #660
    if (!args.confirm) { const snap = await trySnapshot(catSnap); if ("snapshot" in snap) attachPreviewState(catState); return ok({ dry_run: true, category_id: args.category_id, payload: { name: args.name }, ...snap, preview_expires_at: previewExpiresAtIso() }); }
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = await catSnap();
    const boundCat = boundPreviewState(); if (boundCat !== undefined && boundCat !== catState) return previewStateChangedError(); // #660
    const result = await pinnedClient().post(`/api/item_categories/${args.category_id}`, { name: args.name });
    return ok({ dry_run: false, result: result ?? { updated: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("add_item_to_category", {
    title: "カテゴリに商品を追加（要有効化）",
    description: "カテゴリに商品を1件追加します。既に登録済みでも成功します。外す操作は remove_item_from_category（危険操作・既定無効）です。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { category_id: z.number().int().min(1).describe("対象カテゴリのID（list_categories等で確認）。"), item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const memberSnap = async (fresh=false) => {
      const item = await fetchItemRec(args.item_id, fresh); // #500 実行時は最新で照合
      const cats = (Array.isArray(item.categories) ? item.categories : []) as Rec[];
      return categoryMembershipSnapshot(args.category_id, args.item_id, cats.some((c) => Number(c.id) === args.category_id));
    };
    if (!args.confirm) return ok({ dry_run: true, category_id: args.category_id, item_id: args.item_id, ...(await trySnapshot(memberSnap)) });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = await memberSnap(true); // #500
    const result = await pinnedClient().put(`/api/item_categories/${args.category_id}/items/${args.item_id}`);
    return ok({ dry_run: false, result: result ?? { added: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_item", {
    title: "商品の並び順変更（要有効化）",
    description: "商品を一覧の先頭/末尾、または基準商品の直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { item_id: z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"), move_to: z.enum(["first", "last", "before", "after"]).describe("移動先。first=先頭、last=末尾、before=基準商品の直前、after=基準商品の直後。"),
      neighbor_item_id: z.number().int().min(1).max(2147483647).optional().describe("before/after時の基準商品ID（その商品の直前・直後へ移動）。first/lastでは省略。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const relative = args.move_to === "before" || args.move_to === "after";
    if (relative && args.neighbor_item_id === undefined) return err(new Error("before/afterではneighbor_item_idが必須です。"));
    if (relative && args.neighbor_item_id === args.item_id) return err(new Error("移動する商品自身は基準にできません。"));
    const payload = relative ? { move_to: args.move_to, neighbor_item_id: args.neighbor_item_id } : { move_to: args.move_to };
    if (!args.confirm) return ok({ dry_run: true, item_id: args.item_id, payload });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = creationSnapshot("reorder_item", String(args.item_id), { item_id: args.item_id, move_to: args.move_to }, "reorder_item",
      "変更前の正確な位置はAPIから取得できないため、自動の戻し手順は作れません。戻す場合は list_items で現在の並びを確認し、reorder_item で基準商品を指定して移動し直してください。");
    const result = await pinnedClient().put(`/api/items/${args.item_id}/list_order`, payload);
    return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("reorder_category", {
    title: "カテゴリの並び順変更（要有効化）",
    description: "カテゴリを同じ階層の先頭/末尾、または基準カテゴリの直前/直後へ移動します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / item_categories.write。",
    inputSchema: { category_id: z.number().int().min(1).describe("対象カテゴリのID（list_categories等で確認）。"), move_to: z.enum(["first", "last", "before", "after"]).describe("移動先。first=同じ階層の先頭、last=末尾、before=基準カテゴリの直前、after=基準カテゴリの直後。"),
      neighbor_category_id: z.number().int().min(1).max(2147483647).optional().describe("before/after時の基準カテゴリID（そのカテゴリの直前・直後へ移動）。first/lastでは省略。"), confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const relative = args.move_to === "before" || args.move_to === "after";
    if (relative && args.neighbor_category_id === undefined) return err(new Error("before/afterではneighbor_category_idが必須です。"));
    if (relative && args.neighbor_category_id === args.category_id) return err(new Error("移動するカテゴリ自身は基準にできません。"));
    const payload = relative ? { move_to: args.move_to, neighbor_category_id: args.neighbor_category_id } : { move_to: args.move_to };
    if (!args.confirm) return ok({ dry_run: true, category_id: args.category_id, payload });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const snapshot = creationSnapshot("reorder_category", String(args.category_id), { category_id: args.category_id, move_to: args.move_to }, "reorder_category",
      "変更前の正確な位置はAPIから取得できないため、自動の戻し手順は作れません。戻す場合は list_categories で現在の並びを確認し、reorder_category で基準カテゴリを指定して移動し直してください。");
    const result = await pinnedClient().put(`/api/item_categories/${args.category_id}/list_order`, payload);
    return ok({ dry_run: false, result: result ?? { reordered: true }, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });

  server.registerTool("bulk_update_stock", {
    title: "在庫一括設定（要有効化）",
    description: "複数商品・種類の在庫をまとめて絶対値設定します（最大50件、1件ずつ順に実行し成否を個別に返します）。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",
    inputSchema: { entries: z.array(z.object({
        item_id: z.number().int().min(1).describe("在庫を設定する商品のID。"), count: z.number().int().min(0).max(100000).describe("設定する在庫数（個、絶対値。0で在庫切れ）。"),
        variation_id: z.number().int().min(1).optional().describe("種類（バリエーション）のID。種類を持つ商品では必須、種類なし商品では省略。") })).min(1).max(50).describe("在庫を設定する商品・種類の一覧（1〜50件）。各要素にitem_idとcountを指定します。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const dupKeys=args.entries.map((e:any)=>`${e.item_id}:${e.variation_id??""}`); if(new Set(dupKeys).size!==dupKeys.length) return err(new Error("entriesに同一商品・種類の重複があります。1対象1件にまとめてください。")); // #573
    // #589 プレビュー/confirmとも全件の現在在庫を先に取得する（confirm時は
    // 状態変化があれば1件も書く前に中止する。取得失敗件は従来どおり個別失敗）。
    const fetchStates = async () => {
      const itemCache = new Map<number, Rec>(); const states: Array<{ item_id:number; variation_id?:number; stock:number|null; state?:string; error?:string }> = [];
      for (const e of args.entries) {
        try {
          let item = itemCache.get(e.item_id);
          if (!item) { item = await fetchItemRec(e.item_id, true); itemCache.set(e.item_id, item); }
          states.push({ item_id: e.item_id, ...(e.variation_id!==undefined?{variation_id:e.variation_id}:{}), stock: currentStock(item as any, e.variation_id), state: stockStateKey(item, e.item_id, e.variation_id) });
        } catch (ex) { states.push({ item_id: e.item_id, ...(e.variation_id!==undefined?{variation_id:e.variation_id}:{}), stock: null, error: ex instanceof Error ? ex.message : String(ex) }); }
      }
      return { itemCache, states };
    };
    if (!args.confirm) {
      const { states } = await fetchStates();
      attachPreviewState(JSON.stringify(states.map((x)=>x.state ?? `error:${x.item_id}:${x.variation_id??""}`))); // #589
      return ok({ dry_run: true, count: args.entries.length, entries: args.entries,
        current_stocks: states.map(({state:_s, ...rest})=>rest), preview_expires_at: previewExpiresAtIso(),
        note: "プレビューです。実行するにはconfirm=trueを指定してください。プレビュー後に在庫が変化した場合・有効期限（10分）を過ぎた場合は再プレビューが必要です。" });
    }
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const { itemCache, states } = await fetchStates();
    const bound = boundPreviewState(); // #589
    if (bound !== undefined && bound !== JSON.stringify(states.map((x)=>x.state ?? `error:${x.item_id}:${x.variation_id??""}`))) return previewStateChangedError();
    const results = [];
    for (let i = 0; i < args.entries.length; i++) {
      const e = args.entries[i];
      try {
        if (states[i].error) throw new Error(states[i].error);
        const payload = { count: e.count, ...(e.variation_id !== undefined ? { variation_id: e.variation_id } : {}) };
        const snapshot = stockSnapshot(itemCache.get(e.item_id)!, e.item_id, e.variation_id); // #353
        results.push({ ...e, ok: true, result: await pinnedClient().put(`/api/items/${e.item_id}/stock`, payload), snapshot, undo_instructions: snapshot.undo_instructions });
      } catch (ex) { results.push({ ...e, ok: false, error: ex instanceof Error ? ex.message : String(ex) }); }
    }
    return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results });
  } catch (e) { return err(e); } });

  server.registerTool("bulk_create_item_drafts", {
    title: "商品下書き一括作成（非公開固定・要有効化）",
    description: "複数の商品下書きを非公開固定でまとめて作成します（最大20件、1件ずつ順に実行し成否を個別に返します）。公開はできません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.create。",
    inputSchema: { items: z.array(z.object({
        name: z.string().min(1).max(255).describe("商品名（最大255文字）。"), price: z.number().int().min(0).max(100000000).describe("価格（円、0以上）。"),
        stock: z.number().int().min(0).max(1000000).optional().describe("在庫数（個、既定0）。"),
        detail: z.string().max(100000).optional().describe("商品説明文。省略時は未設定。"), identifier: z.string().max(50).regex(/^[a-zA-Z0-9_-]+$/).optional().describe("商品コード。省略時は未設定。") })).min(1).max(20).describe("作成する商品下書きの一覧（1〜20件、全て非公開で作成）。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"), ...confirmProfileArg },
    annotations: writeAnn,
  }, async (args) => { try {
    const payloads = args.items.map((i) => ({ name: i.name, price: i.price, stock: i.stock ?? 0,
      ...(i.detail !== undefined ? { detail: i.detail } : {}),
      ...(i.identifier !== undefined ? { identifier: i.identifier } : {}), visible: false }));
    const idents=payloads.map((x:any)=>x.identifier).filter(Boolean); if(new Set(idents).size!==idents.length) return err(new Error("itemsに同一identifier（商品コード）の重複があります。")); // #573
    if (!args.confirm) return ok({ dry_run: true, count: payloads.length, payloads, note: "全て非公開で作成されます。" });
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const results = [];
    for (const payload of payloads) {
      try { results.push({ name: payload.name, ok: true, item: compactValue(await createItemViaApi(payload)) }); }
      catch (ex) { results.push({ name: payload.name, ok: false, error: ex instanceof Error ? ex.message : String(ex) }); }
    }
    const snapshot = creationSnapshot("bulk_create_item_drafts", `${payloads.length}件`, { existed: false }, "delete_item",
      "作成前は存在しませんでした。戻す（消す）場合は、作成された各商品IDを指定して delete_item（危険操作・既定無効）で1件ずつ削除してください。全て非公開のため放置しても表示されません。");
    return ok({ dry_run: false, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results, ...withUndo(snapshot) });
  } catch (e) { return err(e); } });


  // ---- 限界ループ候補のツール実装（#1 診断 / #18 休眠顧客 / #34 SNS文案 / #35 画像一括） ----
  server.registerTool("setup_diagnosis", {
    title: "セットアップ診断",
    description:
      "トークンの有無・接続可否・スコープ不足の可能性・各種有効化フラグの状態を診断し、失敗時は理由を分類して次の一手を示します。" +
      "トークンの値やショップ名・メールアドレス等の個人情報は一切返しません。接続確認は読み取りAPI（GET /api/user）を1件だけ呼び、レスポンス本文は破棄します。" +
      "導入直後や、認証・権限エラーで詰まったときに最初に使ってください。手順の全体像は docs/setup-guide.md です。必要なスコープ: user.read（接続確認時）。",
    inputSchema: {
      check_connection: z.boolean().optional().describe("falseで接続確認をせず設定状態だけ診断します（既定true）。"),
      intended_scopes: z.array(z.enum([
        "user.read", "items.read", "items.create", "items.update", "items.delete", "items.publish",
        "item_categories.write", "files.write", "orders.read", "orders.update", "orders.dispatch", "orders.cancel",
      ])).max(12).optional().describe("利用予定のスコープ一覧。user.read以外はこの診断では未確認として切り分け案内を出します。省略時は空。"),
    },
    annotations: readOnly,
  }, async (args) => {
    try {
      const aliases = (process.env.BASE_MCP_SHOPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const missingShopTokens = aliases.filter((alias) => {
        const envKey = `BASE_MCP_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
        return !process.env[envKey]?.trim();
      }).length;
      let dupGroups: string[][] = []; try { dupGroups = duplicateTokenProfiles(process.env, initialTokenRef); } catch { /* 定義不正は別経路 */ } // #666
      let initialTokenEnv = "BASE_ACCESS_TOKEN"; try { initialTokenEnv = initialShopProfile(process.env).tokenEnv; } catch { /* 同上 */ }
      const config = {
        tokenPresentInClient: pinnedClient().hasToken(),
        tokenEnvPresent: Boolean(process.env[initialTokenEnv]?.trim()) || (initialTokenEnv==="BASE_ACCESS_TOKEN" && Boolean(process.env.BASE_ACCESS_TOKEN_FILE)), // #586 default実体env
        duplicateTokenProfileGroups: dupGroups, // #585
        writeEnabled: envFlag(process.env.BASE_MCP_ENABLE_WRITE),
        unmaskEnabled: envFlag(process.env.BASE_MCP_UNMASK),
        dangerGroupsEnabled: (Object.keys(DANGER_GROUP_ENV) as DangerGroup[])
          .filter((g) => envFlag(process.env[DANGER_GROUP_ENV[g]])),
        webhookConfigured: Boolean(process.env.BASE_MCP_WEBHOOK_URL?.trim()),
        multiShopAliasCount: aliases.length,
        multiShopMissingTokenCount: missingShopTokens,
      };
      let probe: SetupProbeResult = { checked: false, ok: null, status: null };
      if (args.check_connection !== false && config.tokenPresentInClient) {
        try {
          await pinnedClient().get("/api/user", {}, { noCache: true }); // #575 本文は破棄する（個人情報を返さない）
          probe = { checked: true, ok: true, status: 200 };
        } catch (e) {
          // エラーメッセージ原文は返さず、ステータスだけを分類に使う。
          probe = { checked: true, ok: false, status: e instanceof BaseApiError ? e.status : 0 };
        }
      }
      return ok({ ...buildSetupDiagnosis(config, probe, args.intended_scopes ?? []), mock_mode: mockMode, active_profile: pinnedProfile() });
    } catch (e) { return err(e); }
  });

  server.registerTool("dormant_customers", {
    title: "休眠顧客抽出（ハッシュ化）",
    description:
      "最終購入からの経過日数が閾値以上の顧客を抽出します。顧客はハッシュ化IDでのみ表示し、氏名・住所・メールアドレスそのものは返しません。" +
      "取得範囲の外の購入は見えないため、閾値より十分に古い ordered_from_date を指定してください（省略時は直近3ヶ月が対象で、それより前の最終購入は抽出できません）。" +
      "再訪促進の対象規模の把握に使ってください。必要なスコープ: orders.read。",
    inputSchema: {
      threshold_days: z.number().int().min(1).max(3650).optional().describe("休眠とみなす最終購入からの経過日数（日、既定90日）。"),
      ordered_from_date: dateString().optional().describe("検索開始日（YYYY-MM-DD、JST）。省略時は直近3ヶ月。閾値より古い日付を推奨。範囲は最長1年。"),
      ordered_to_date: dateString().optional().describe("検索終了日（YYYY-MM-DD、JST）。省略時は当日。"),
      as_of_date: dateString().optional().describe("経過日数の基準日（YYYY-MM-DD、JST）。省略時は当日。"),
      min_orders: z.number().int().min(1).max(1000).optional().describe("対象とする最小購入回数（回、既定1回）。リピーターだけ見たい場合は2以上。"),
      limit: z.number().int().min(1).max(200).optional().describe("返す顧客の最大件数（件、既定50件、経過日数の長い順）。"),
      max_pages: z.number().int().min(1).max(20).optional().describe("取得する最大ページ数（1ページ200件、既定5ページ）。"),
    },
    annotations: readOnly,
  }, async (args) => {
    try {
      const { orders, truncated } = await fetchOrders(pinnedClient(), args.ordered_from_date, args.ordered_to_date, args.max_pages ?? 5);
      const now = args.as_of_date ? new Date(`${args.as_of_date}T12:00:00+09:00`) : new Date();
      const result = findDormantCustomers(
        orders as Array<OrderSummaryLike & { customer?: { mail_address?: string | null } }>,
        customerHash,
        args.threshold_days ?? 90,
        now,
        args.limit ?? 50,
        args.min_orders ?? 1,
      );
      return ok({ ...result, fetched_orders: orders.length, truncated });
    } catch (e) { return err(e); }
  });

  server.registerTool("draft_sns_post", {
    title: "SNS告知文案の材料作成",
    description:
      "商品情報からSNS告知の見出し候補・本文案（標準／短文）・ハッシュタグ候補・注意書きをローカル生成します。投稿自体はしません。" +
      "入力された事実だけを使い、割引率は割引前・割引後の両価格がそろい実際に安い場合のみ計算します。根拠を確認できない誇大表現は入力にあっても採用しません。" +
      "item_idを指定すると商品名・価格・在庫・公開状態を読み取ります。必要なスコープ: items.read（item_id指定時）。",
    inputSchema: {
      name: z.string().min(1).max(255).optional().describe("商品名。item_id指定時は省略可。"),
      item_id: z.number().int().min(0).optional().describe("既存商品ID。指定時は商品情報を読み取ります。省略時は入力値だけで生成します。"),
      announcement_type: z.enum(["new", "restock", "event", "sale", "info"]).optional().describe("告知の種類。new=新作、restock=再入荷、event=イベント、sale=セール、info=お知らせ（既定info）。"),
      features: z.array(z.string().max(255)).max(20).optional().describe("特徴の箇条書き（事実のみ、最大20件）。省略時はなし。"),
      price: z.number().int().min(0).optional().describe("価格（円）。item_id指定時は省略可。"),
      original_price: z.number().int().min(1).optional().describe("割引前の価格（円）。割引率の計算に使います。省略時は割引率を計算しません。"),
      sale_price: z.number().int().min(0).optional().describe("割引後の価格（円）。省略時は割引なしとして生成します。"),
      tax_included: z.boolean().optional().describe("価格が税込かどうか。未指定時は注意書きで確認を促します。"),
      stock: z.number().int().min(0).optional().describe("在庫数（個、入力時点の事実）。省略時はitem_idの在庫、なければ在庫なしで生成。"),
      period_text: z.string().max(100).optional().describe("期間・日時の事実テキスト（例: 12月20日〜12月25日）。省略時はなし。"),
      event_name: z.string().max(100).optional().describe("イベント名（事実）。省略時はなし。"),
      url: z.string().url().max(2048).refine((u) => u.startsWith("https://") || u.startsWith("http://"), "http(s) URLを指定してください")
        .optional().describe("商品ページ等のURL。省略時はなし。"),
      category: z.string().max(100).optional().describe("カテゴリ名（ハッシュタグ候補の材料）。省略時はなし。"),
      keywords: z.array(z.string().max(50)).max(20).optional().describe("ハッシュタグ候補の材料キーワード（最大20件）。省略時はなし。"),
      tone: z.enum(["polite", "casual", "creator"]).optional().describe("文体。polite=丁寧（既定）、casual=くだけた、creator=頒布向け。"),
    },
    annotations: readOnly,
  }, async (args) => {
    try {
      let name = args.name;
      let price = args.price;
      let stock = args.stock;
      let itemHidden: boolean | undefined;
      if (args.item_id !== undefined) {
        const item:any = unwrapRec(await pinnedClient().get(`/api/items/${args.item_id}`),"item");
        name = name ?? item.name;
        price = price ?? item.price;
        stock = stock ?? effectiveStock(item); // #416 種類合計
        itemHidden = item.visible === false;
      }
      if (!name) return err(new Error("name か item_id のどちらかが必要です。"));
      return ok(draftSnsPost({
        name,
        announcementType: args.announcement_type,
        features: args.features,
        price,
        originalPrice: args.original_price,
        salePrice: args.sale_price,
        taxIncluded: args.tax_included,
        stock,
        periodText: args.period_text,
        eventName: args.event_name,
        url: args.url,
        category: args.category,
        keywords: args.keywords,
        tone: args.tone,
        itemHidden,
      }));
    } catch (e) { return err(e); }
  });

  server.registerTool("bulk_add_item_images", {
    title: "商品画像一括追加（要有効化）",
    description:
      "複数画像のアップロード先発行から商品への追加までを1ツールにまとめたワークフローです（最大20件、1件ずつ順に実行し成否を個別に返します）。" +
      "手順: (1) stage=issue_upload_urls で content_types 分のアップロード先と file_id を発行 → (2) ファイル送信自体は利用者側で行います" +
      "（各 upload_url へ upload_fields 全項目＋file を multipart/form-data で送信。このツールはファイル自体を送信しません）→ " +
      "(3) stage=add_uploaded_images で送信済み file_ids を商品へ追加します。upload_url/upload_fields は期限付きの送信先情報のため共有しないでください。" +
      "部分的に失敗した場合は成功分を巻き戻さず、成否を正直に報告します。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビュー（dry-run）だけ返します。" +
      "必要なスコープ: files.write（発行）/ items.read・items.update（追加）。",
    inputSchema: {
      item_id: z.number().int().min(1).describe("画像を追加する商品ID。"),
      stage: z.enum(["issue_upload_urls", "add_uploaded_images"]).optional()
        .describe("issue_upload_urls=アップロード先発行（既定）、add_uploaded_images=送信済みfile_idの商品への追加。"),
      content_types: z.array(z.enum(["image/gif", "image/jpeg", "image/png"])).min(1).max(20).optional()
        .describe("発行する画像の形式一覧（issue_upload_urls時に必須、最大20件）。"),
      file_ids: z.array(z.string().min(1).max(1024)).min(1).max(20).optional()
        .describe("送信済みfile_id一覧（add_uploaded_images時に必須、最大20件、重複不可）。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に発行・追加します。省略・false（既定）はプレビューだけ返します。"), ...confirmProfileArg,
    },
    annotations: writeAnn,
  }, async (args) => { try {
    const stage = args.stage ?? "issue_upload_urls";
    if (stage === "issue_upload_urls" && !args.content_types?.length) {
      return err(new Error("stage=issue_upload_urls では content_types が必須です。"));
    }
    if (stage === "add_uploaded_images" && !args.file_ids?.length) {
      return err(new Error("stage=add_uploaded_images では file_ids が必須です。先に stage=issue_upload_urls で発行し、ファイル送信を済ませてください。"));
    }
    if (args.file_ids && new Set(args.file_ids).size !== args.file_ids.length) {
      return err(new Error("file_idsに重複があります。同じ画像を2回追加しないよう確認してください。"));
    }
    const count = stage === "issue_upload_urls" ? args.content_types!.length : args.file_ids!.length;
    const workflow = [
      "1. stage=issue_upload_urls でアップロード先と file_id を発行する",
      "2. ファイル送信は利用者側で、各 upload_url へ upload_fields 全項目＋file を multipart/form-data で送信する（このツールはファイル自体を送信しません）",
      "3. stage=add_uploaded_images で送信済み file_ids を商品へ追加する",
    ];
    if (!args.confirm) {
      return ok({
        dry_run: true, item_id: args.item_id, stage, count,
        ...(stage === "issue_upload_urls" ? { content_types: args.content_types } : { file_id_lengths: args.file_ids!.map((f) => f.length) }),
        workflow,
        note: "プレビューです。実行するには confirm=true を指定してください。商品画像は最大20枚までです。",
      });
    }
    const gate = writeGate(args.confirm, args.confirm_profile); if (gate) return gate;
    const results: Array<Record<string, unknown>> = [];
    if (stage === "issue_upload_urls") {
      for (const [index, contentType] of args.content_types!.entries()) {
        try {
          const result = await pinnedClient().post("/api/files", { purpose: "item_image", content_type: contentType });
          results.push({ index, content_type: contentType, ok: true, result });
        } catch (ex) {
          results.push({ index, content_type: contentType, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
        }
      }
    } else {
      for (const [index, fileId] of args.file_ids!.entries()) {
        try {
          const result = await pinnedClient().post(`/api/items/${args.item_id}/images`, { file_id: fileId });
          results.push({ index, file_id_length: fileId.length, ok: true, result });
        } catch (ex) {
          results.push({ index, file_id_length: fileId.length, ok: false, error: ex instanceof Error ? ex.message : String(ex) });
        }
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    const failed = results.length - succeeded;
    const snapshot = creationSnapshot("bulk_add_item_images", String(args.item_id), { item_id: args.item_id, stage }, "delete_item_image",
      stage === "issue_upload_urls"
        ? "発行したアップロード先・file_idには期限があり、取り消しは不要です（使わなければ失効します）。"
        : "戻す場合は、追加された各画像IDを指定して delete_item_image（危険操作・既定無効）で1件ずつ削除してください。");
    return ok({
      dry_run: false, item_id: args.item_id, stage, succeeded, failed, ...withUndo(snapshot),
      partial_success: succeeded > 0 && failed > 0,
      results,
      workflow,
      note: failed > 0
        ? "失敗した分だけを再実行してください。成功分は巻き戻していません（発行済みアップロード先には期限があります）。"
        : stage === "issue_upload_urls"
          ? "発行完了です。次にファイル送信（利用者側）を行い、stage=add_uploaded_images で file_ids を追加してください。"
          : "追加完了です。list_item_images で並び順を確認し、必要なら reorder_item_images で並び替えてください。",
    });
  } catch (e) { return err(e); } });

  // ---- 危険操作12件（v0.0.6、docs/design-dangerous-ops.md） ----
  // 共通: 現在状態を取得してプレビューを作り、confirm:true と
  // confirm_target_id の完全一致とグループ別フラグがそろったときだけ実行する。
  // 注文系の入出力は常にマスキングし、監査ログに対象ID以外を残さない。
  const dangerAnn = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

  /**
   * Elicitation による実行直前確認（#47）。
   * SDK（@modelcontextprotocol/sdk 1.32.2）の server.elicitInput（formモード）を使う。
   * クライアントが elicitation capability を宣言していない場合は null（従来の
   * confirm_target_id 一致のみで実行）。宣言している場合は、利用者が対象IDを
   * 再入力し「取り消し可否を理解した」にチェックするまで実行しない（fail-closed）。
   * 誤動作するクライアント向けに BASE_MCP_DISABLE_ELICITATION=1 で無効化できる。
   */
  const elicitDangerConfirmation = async (tool: string, targetId: string, undoable: boolean): Promise<string | null> => {
    if (envFlag(process.env.BASE_MCP_DISABLE_ELICITATION)) return null;
    const capabilities = server.server.getClientCapabilities();
    if (!capabilities?.elicitation) return null;
    let result;
    try {
      result = await server.server.elicitInput({
        mode: "form",
        message:
          `危険操作 ${tool}（対象ID: ${escapeHiddenChars(JSON.stringify(targetId))}、プロファイル: ${pinnedProfile()}）を実行します。` + // 判定66
          (undoable ? "この操作は後から戻せます。" : "この操作は取り消せません（undo不可）。") +
          "対象IDを再入力して確認してください。",
        requestedSchema: {
          type: "object",
          properties: {
            confirm_target_id: {
              type: "string",
              title: "対象IDの再入力",
              description: `${escapeHiddenChars(JSON.stringify(targetId))} と正確に入力してください`, // 判定66
            },
            acknowledged: {
              type: "boolean",
              title: undoable ? "内容を確認した" : "取り消せないことを理解した",
              default: false,
            },
          },
          required: ["confirm_target_id", "acknowledged"],
        },
      });
    } catch (e) {
      return (
        `実行しませんでした。Elicitation確認でエラーが発生しました: ${e instanceof Error ? e.message : String(e)}。` +
        "クライアント側のElicitation実装に問題がある場合は、環境変数 BASE_MCP_DISABLE_ELICITATION=1 で無効化できます" +
        "（その場合も confirm_target_id の一致確認は必須のままです）。"
      );
    }
    if (result.action !== "accept") {
      return "実行しませんでした。Elicitation確認で承認されませんでした（キャンセル／拒否）。";
    }
    const content = result.content ?? {};
    if (content.confirm_target_id !== targetId || content.acknowledged !== true) {
      return (
        `実行しませんでした。Elicitation確認の入力が一致しません。` +
        `対象ID ${escapeHiddenChars(JSON.stringify(targetId))} の正確な再入力と確認チェックの両方が必要です。` // 判定66
      );
    }
    return null;
  };
  const runDangerous = async (opts: {
    group: DangerGroup;
    tool: string;
    targetId: string;
    confirm?: boolean;
    confirmTargetId?: string;
    confirmProfile?: string;
    preview: Record<string, unknown>;
    execute: () => Promise<unknown>;
    reverify?: () => Promise<string | null>; // #309 実行直前再照合。理由文で中止
    stateKey?: string; // #660 プレビュー時点の対象状態指紋（confirm時に比較）
    noBodyNote?: string;
  }) => {
    // 書き込み前スナップショット（#48）: 現在状態（マスキング済み）と undo 可否を常時添える。
    const snapshot = dangerousSnapshot(
      opts.tool, opts.targetId, opts.preview.current, String(opts.preview.reversibility ?? "不可"),
    );
    const preview = {
      tool: opts.tool,
      group: DANGER_GROUP_LABEL[opts.group],
      target_id: opts.targetId,
      active_profile: pinnedProfile(),
      required_env: ["BASE_MCP_ENABLE_WRITE=1", `${DANGER_GROUP_ENV[opts.group]}=1`],
      required_confirm_target_id: opts.targetId,
      ...(profilesConfigured(process.env) ? { required_confirm_profile: pinnedProfile() } : {}),
      ...opts.preview,
      snapshot,
      undo_instructions: snapshot.undo_instructions,
    };
    // #82/#786 呼び出し開始後にプロファイルが切り替わっていたら中止する。
    // elicitation直後だけでなく、reverify・intent監査のawait後（実行直前）にも再判定する。
    const profileSwitchBlocked = () =>
      client !== pinnedClient() || activeProfile !== pinnedProfile()
        ? ok({
            dry_run: false, executed: false,
            blocked_reason:
              `実行しませんでした。呼び出し開始時（プロファイル: ${pinnedProfile()}）から` +
              `現在のプロファイル（${activeProfile}）へ切り替わっています。` +
              "意図したショップか list_shop_profiles で確認し、プレビューからやり直してください。",
            ...preview,
          })
        : null;
    if (!opts.confirm) {
      if (opts.stateKey !== undefined) attachPreviewState(opts.stateKey); // #660
      return ok({ dry_run: true, executed: false, preview_expires_at: previewExpiresAtIso(), ...preview });
    }
    { const bound = boundPreviewState(); // #660 プレビュー後に状態が変わっていたら実行しない
      if (bound !== undefined && opts.stateKey !== undefined && bound !== opts.stateKey) {
        const k = callContext.getStore()?.previewKey; if (k) previewStore.tombstone(k, callContext.getStore()?.preview); // #659
        return ok({ dry_run: false, executed: false, blocked_reason: "プレビュー後に商品状態・注文状態等が変化しています。安全のため実行しませんでした。もう一度プレビュー（confirm省略）で現在状態を確認してから実行してください。", ...preview });
      } }
    const blocked = dangerGate(opts.group, envFlag(process.env.BASE_MCP_ENABLE_WRITE), process.env, opts.targetId, opts.confirmTargetId)
      ?? profileGateError(opts.confirmProfile);
    if (blocked) {
      return ok({ dry_run: false, executed: false, blocked_reason: blocked, ...preview });
    }
    // Elicitation（#47）: クライアントが対応していれば、実行直前に利用者本人へ
    // 対象IDの再入力を求める。非対応クライアントでは従来の confirm_target_id のみで進む。
    const elicitationBlocked = await elicitDangerConfirmation(opts.tool, opts.targetId, snapshot.undoable);
    if (elicitationBlocked) {
      return ok({ dry_run: false, executed: false, blocked_reason: elicitationBlocked, ...preview });
    }
    // #82: elicitation確認中の切替を再照合する。
    { const switched = profileSwitchBlocked(); if (switched) return switched; }
    // #315: 監査ファイル破損時は実行しない（fail-closed）
    if (!mockMode && !auditFileHealthy(process.env.BASE_MCP_AUDIT_LOG)) { // #469
      return ok({ dry_run: false, executed: false, blocked_reason: "監査ログファイルが破損しているため実行しませんでした。--verify-auditで確認し、新しいファイルへ切り替えてください。", ...preview });
    }
    // #309: elicitation確認中の状態変化を再照合する
    if (opts.reverify) {
      const changed = await opts.reverify();
      if (changed) return ok({ dry_run: false, executed: false, blocked_reason: changed, ...preview });
    }
    // #786 reverifyのawait中に切り替わっていたら、intent記録前に中止する。
    { const switched = profileSwitchBlocked(); if (switched) return switched; }
    // #316: 実行前intent記録
    await auditLog({ ts: new Date().toISOString(), tool: opts.tool, group: opts.group, target_id: opts.targetId, result: "intent", profile: pinnedProfile() }); // #322/#663
    // #786 intent監査のawait中に切り替わっていたら、実行直前に中止する（intentはfailedで閉じる）。
    { const switched = profileSwitchBlocked();
      if (switched) {
        try { await auditLog({ ts: new Date().toISOString(), tool: opts.tool, group: opts.group, target_id: opts.targetId, result: "failed", profile: pinnedProfile() }); } catch { /* 中止自体は維持 */ }
        return switched;
      } }
    let result: unknown;
    try { result = await opts.execute(); } catch (e) {
      try { await auditLog({ ts: new Date().toISOString(), tool: opts.tool, group: opts.group, target_id: opts.targetId,
        result: (e as { outcomeUnknown?: boolean })?.outcomeUnknown ? "unknown" : "failed", profile: pinnedProfile() }); } catch { /* #376 */ }
      throw e;
    }
    { const noBody = result === undefined || result === null; let auditFailed = false;
      try { await auditLog({ ts: new Date().toISOString(), tool: opts.tool, group: opts.group, target_id: opts.targetId,
        result: noBody ? "executed_no_body" : "executed", profile: pinnedProfile() }); }
      catch { auditFailed = true; try { await auditLog({ ts: new Date().toISOString(), tool: opts.tool, group: opts.group, target_id: opts.targetId, result: "unknown", profile: pinnedProfile() }); } catch { /* #376 成功をエラー化しない */ } }
      return ok({
        executed: true, ...(auditFailed ? { audit_log_failed: true, note: "実行は成功しましたが監査ログ追記に失敗しました。再送せず対象状態を確認してください。" } : {}),
        tool: opts.tool,
        target_id: opts.targetId,
        active_profile: pinnedProfile(),
        snapshot,
        undo_instructions: snapshot.undo_instructions,
        ...(noBody
          ? { note: opts.noBodyNote ?? "成功しました（レスポンス本文なし）。同じリクエストを再送せず、対象を取得して状態を確認してください。" }
          : { result }),
      });
    }
  };

  const dangerDesc = (group: DangerGroup, body: string, reversibility: string, scopes: string) =>
    `【危険】${DANGER_GROUP_LABEL[group]}。${body} 取り消し: ${reversibility} ` +
    `実行には BASE_MCP_ENABLE_WRITE=1 と ${DANGER_GROUP_ENV[group]}=1、confirm:true、` +
    `confirm_target_id への対象IDの正確な再入力が必要です（省略時は現在状態と影響のプレビューだけ返します）。` +
    `必要なスコープ: ${scopes}。`;

  const confirmArgs = {
    confirm: z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）は現在状態と影響のプレビュー（dry-run）のみ。"),
    confirm_target_id: z.string().max(128).optional().describe("対象IDの明示一致確認。プレビューのrequired_confirm_target_idを正確に再入力してください。省略時は実行しません。"),
    ...confirmProfileArg,
  };

  const unwrap = (data: unknown, key: string): Record<string, unknown> | undefined => {
    if (data === null || typeof data !== "object") return undefined;
    const obj = data as Record<string, unknown>;
    const inner = obj[key];
    return (inner !== null && typeof inner === "object" ? inner : obj) as Record<string, unknown>;
  };
  const fetchItemRaw = async (itemId: number) => ({ item: unwrap(await pinnedClient().get(`/api/items/${itemId}`, {}, { noCache: true }), "item") });
  const fetchCategoryRaw = async (categoryId: number) => ({ category: unwrap(await pinnedClient().get(`/api/item_categories/${categoryId}`, {}, { noCache: true }), "category") });
  const fetchOrderRaw = async (uniqueKey: string) => ({ order: unwrap(await pinnedClient().get(`/api/orders/${encodeURIComponent(uniqueKey)}`, {}, { noCache: true }), "order") });
  const orderLines = (order: Record<string, unknown>) =>
    (Array.isArray(order.lines) ? order.lines : []) as Array<Record<string, unknown>>;
  // #491 キャンセル済み・発送済み注文への個人情報/金額更新はプレビュー段階で止める
  const requireOrderUpdatable = (order: Record<string, unknown>, action: string) => {
    const status = String(order.status ?? "");
    if (isCancelled(order)) throw new Error(`キャンセル済み注文のため${action}できません。`);
    const delivery = (order.delivery ?? {}) as Record<string, unknown>;
    if (status === "dispatched" || order.dispatched_at || order.dispatched || delivery.dispatched_at)
      throw new Error(`発送済み注文のため${action}できません（配送・決済へ反映されず、通知だけが送られる恐れがあります）。`);
  };
  const orderPreview = (order: Record<string, unknown>, lineIds?: number[]) => ({
    unique_key: order.unique_key,
    status: order.status,
    total: (order.amounts as Record<string, unknown> | undefined)?.total ?? order.total,
    payment_method: (order.payment as Record<string, unknown> | undefined)?.method ?? order.payment_method,
    ordered_at: order.ordered_at,
    lines: orderLines(order).map((l) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      price: l.price,
      amount: l.amount,
      ...(lineIds ? { targeted: lineIds.includes(Number(l.id)) } : {}),
    })),
    customer_masked: maskPersonalInfo(order.customer ?? null),
  });
  const requireOrderLines = (order: Record<string, unknown>, lineIds: number[]) => {
    if (new Set(lineIds).size !== lineIds.length) throw new Error("注文明細IDが重複しています。"); // #273
    const ids = orderLines(order).map((l) => Number(l.id));
    const missing = lineIds.filter((id) => !ids.includes(id));
    if (missing.length > 0) {
      throw new Error(`注文に存在しない明細IDがあります: ${missing.join(", ")}（注文の明細ID: ${ids.join(", ")}）`);
    }
  };

  // #309/#310: 注文系危険操作の前提状態と実行直前再照合
  // #422 再照合キーは order-state.ts（customer/配送先/日時/amounts/明細price等を含む）
  const requireLinesActionable = (order: Record<string, unknown>, lineIds: number[], action: string) => {
    const bad = orderLines(order).filter((l) => lineIds.includes(Number(l.id)) &&
      (String(l.status)==="dispatched"||isCancelled(l)));
    if (bad.length > 0) throw new Error(`対象明細は既に${bad.map((l) => String(l.status)).join(",")}のため${action}できません（明細ID: ${bad.map((l) => String(l.id)).join(", ")}）。`);
    if (isCancelled(order)) throw new Error("キャンセル済み注文のため操作できません。");
  };
  const orderReverify = (uniqueKey: string, before: Record<string, unknown>) => async () => {
    const { order } = await fetchOrderRaw(uniqueKey);
    if (!order) return "実行しませんでした。確認中に対象注文が見つからなくなりました。プレビューからやり直してください。";
    return orderStateKey(order) === orderStateKey(before) ? null
      : "実行しませんでした。確認中に注文状態（status・明細・金額・配送先等）が変化しました。プレビューからやり直してください。";
  };
  // #478/#594/#660 状態指紋は前方定義（itemStateKey等）を共用する
  const itemReverify = (itemId: number, before: Record<string, unknown>) => async () => {
    const { item } = await fetchItemRaw(itemId);
    if (!item) return "実行しませんでした。確認中に対象商品が見つからなくなりました。プレビューからやり直してください。";
    return itemStateKey(item) === itemStateKey(before) ? null
      : "実行しませんでした。確認中に商品状態（公開状態・価格・在庫・種類・画像・カテゴリ等）が変化しました。プレビューからやり直してください。";
  };
  const categoryReverify = (categoryId: number, before: Record<string, unknown>) => async () => {
    const { category } = await fetchCategoryRaw(categoryId);
    if (!category) return "実行しませんでした。確認中に対象カテゴリが見つからなくなりました。プレビューからやり直してください。";
    return categoryStateKey(category) === categoryStateKey(before) ? null // #594
      : "実行しませんでした。確認中にカテゴリ状態が変化しました。プレビューからやり直してください。";
  };
  const noBodyOrderNote =
    "成功しましたが注文本体は返りませんでした（204）。同じリクエストを再送せず、get_order で注文状態を確認してください。";

  server.registerTool("delete_item", {
    title: "商品削除",
    description: dangerDesc("delete", "商品を削除します。種類・画像・カテゴリ付けも失われます。", "不可（復元できません）", "items.read / items.delete"),
    annotations: dangerAnn,
    inputSchema: { item_id: z.number().int().positive().describe("削除する商品のID（list_items等で確認）。"), ...confirmArgs },
  }, async ({ item_id, confirm, confirm_target_id, confirm_profile }) => {
    const { item } = await fetchItemRaw(item_id);
    if (!item) throw new Error(`商品が見つかりません: item_id=${item_id}`);
    return runDangerous({
      reverify: itemReverify(item_id, item), // #478
      group: "delete", stateKey: itemStateKey(item), tool: "delete_item", targetId: String(item_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { id: item.id, title: item.title ?? item.name, visible: item.visible, price: item.price, stock: item.stock,
          variations: Array.isArray(item.variations) ? item.variations.length : undefined,
          images: Array.isArray(item.images) ? item.images.length : undefined,
          categories: Array.isArray(item.categories) ? item.categories.length : undefined },
        impact: ["商品・種類・画像・カテゴリ付けが削除され、復元できません"],
        reversibility: "不可",
      },
      execute: () => pinnedClient().delete(`/api/items/${item_id}`),
    });
  });

  server.registerTool("set_item_visibility", {
    title: "商品の公開・非公開切替",
    description: dangerDesc("publish", "商品の公開状態を切り替えます。公開するとショップに表示され購入可能になります。", "可（再切替で戻せます）", "items.read / items.publish"),
    annotations: dangerAnn,
    inputSchema: { item_id: z.number().int().positive().describe("対象商品のID（list_items等で確認）。"), visible: z.boolean().describe("trueで公開、falseで非公開に切り替えます。"), ...confirmArgs },
  }, async ({ item_id, visible, confirm, confirm_target_id, confirm_profile }) => {
    const { item } = await fetchItemRaw(item_id);
    if (!item) throw new Error(`商品が見つかりません: item_id=${item_id}`);
    return runDangerous({
      reverify: itemReverify(item_id, item), // #478
      group: "publish", stateKey: itemStateKey(item), tool: "set_item_visibility", targetId: String(item_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { id: item.id, title: item.title ?? item.name, visible: item.visible },
        proposed: { visible },
        impact: [visible ? "ショップに公開され、購入可能になります" : "非公開になり、購入できなくなります",
          ...(item.visible === visible ? ["既に同じ状態です（実行しても変化しません）"] : [])],
        reversibility: "可",
      },
      execute: () => pinnedClient().put(`/api/items/${item_id}/visibility`, { visible }),
    });
  });

  server.registerTool("delete_category", {
    title: "カテゴリ削除",
    description: dangerDesc("delete", "カテゴリを削除します。付けられていた商品との関連も外れます。", "不可（カテゴリ自体は復元できません）", "items.read / item_categories.write"),
    annotations: dangerAnn,
    inputSchema: { category_id: z.number().int().positive().describe("削除するカテゴリのID（list_categories等で確認）。"), ...confirmArgs },
  }, async ({ category_id, confirm, confirm_target_id, confirm_profile }) => {
    const { category } = await fetchCategoryRaw(category_id);
    if (!category) throw new Error(`カテゴリが見つかりません: category_id=${category_id}`);
    return runDangerous({
      reverify: categoryReverify(category_id, category), // #478
      group: "delete", stateKey: categoryStateKey(category), tool: "delete_category", targetId: String(category_id), confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { id: category.id, name: category.name },
        impact: ["カテゴリが削除され、商品との関連も外れます。商品自体は削除されません"],
        reversibility: "不可",
      },
      execute: () => pinnedClient().delete(`/api/item_categories/${category_id}`),
    });
  });

  server.registerTool("delete_variation", {
    title: "種類削除",
    description: dangerDesc("delete", "商品の種類（色・サイズ等）を削除します。その種類の在庫も失われます。", "不可", "items.read / items.update"),
    annotations: dangerAnn,
    inputSchema: { item_id: z.number().int().positive().describe("対象商品のID（list_items等で確認）。"), variation_id: z.number().int().positive().describe("削除する種類のID（list_item_variationsで確認）。"), ...confirmArgs },
  }, async ({ item_id, variation_id, confirm, confirm_target_id, confirm_profile }) => {
    const data = (await pinnedClient().get(`/api/items/${item_id}/variations`, {}, { noCache: true })) as { variations?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>; // #478
    const variation = (Array.isArray(data) ? data : data.variations ?? []).find((v) => Number(v.id) === variation_id);
    if (!variation) throw new Error(`種類が見つかりません: item_id=${item_id}, variation_id=${variation_id}`);
    return runDangerous({
      reverify: async () => { const d2=(await pinnedClient().get(`/api/items/${item_id}/variations`,{},{noCache:true})) as any; const list2=(Array.isArray(d2)?d2:d2.variations??[]) as Array<Record<string,unknown>>; const v2=list2.find((v:any)=>Number(v.id)===variation_id); const beforeList=(Array.isArray(data)?data:data.variations??[]) as Array<Record<string,unknown>>;
        return !v2 ? "実行しませんでした。確認中に対象種類が見つからなくなりました。プレビューからやり直してください。"
        : (variationStateKey(v2)===variationStateKey(variation) && JSON.stringify(list2.map(variationStateKey))===JSON.stringify(beforeList.map(variationStateKey)) ? null : "実行しませんでした。確認中に種類状態が変化しました。プレビューからやり直してください。"); }, // #478/#594 コード/JAN・他種類の変化も検知
      group: "delete", stateKey: JSON.stringify((Array.isArray(data)?data:data.variations??[]).map((v)=>variationStateKey(v))), tool: "delete_variation", targetId: `${item_id}:${variation_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { item_id, variation_id, name: variation.name, stock: variation.stock },
        impact: ["種類とその在庫が削除され、復元できません"],
        reversibility: "不可",
      },
      execute: () => pinnedClient().delete(`/api/items/${item_id}/variations/${variation_id}`),
    });
  });

  server.registerTool("delete_item_image", {
    title: "商品画像削除",
    description: dangerDesc("delete", "商品画像を削除します。", "不可（再アップロードが必要です）", "items.read / items.update"),
    annotations: dangerAnn,
    inputSchema: { item_id: z.number().int().positive().describe("対象商品のID（list_items等で確認）。"), image_id: z.number().int().positive().describe("削除する画像のID（list_item_imagesで確認）。"), ...confirmArgs },
  }, async ({ item_id, image_id, confirm, confirm_target_id, confirm_profile }) => {
    const data = (await pinnedClient().get(`/api/items/${item_id}/images`, {}, { noCache: true })) as { images?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>; // #478
    const image = (Array.isArray(data) ? data : data.images ?? []).find((i) => Number(i.id) === image_id);
    if (!image) throw new Error(`画像が見つかりません: item_id=${item_id}, image_id=${image_id}`);
    return runDangerous({
      reverify: async () => { const d2=(await pinnedClient().get(`/api/items/${item_id}/images`,{},{noCache:true})) as any; const list2=(Array.isArray(d2)?d2:d2.images??[]) as Array<Record<string,unknown>>; const i2=list2.find((i:any)=>Number(i.id)===image_id); const beforeList=(Array.isArray(data)?data:data.images??[]) as Array<Record<string,unknown>>;
        return !i2 ? "実行しませんでした。確認中に対象画像が見つからなくなりました。プレビューからやり直してください。"
        : (imageStateKey(i2)===imageStateKey(image) && JSON.stringify(list2.map(imageStateKey))===JSON.stringify(beforeList.map(imageStateKey)) ? null : "実行しませんでした。確認中に画像状態が変化しました。プレビューからやり直してください。"); }, // #478/#594 順序・他画像の変化も検知
      group: "delete", stateKey: JSON.stringify((Array.isArray(data)?data:data.images??[]).map((i)=>imageStateKey(i))), tool: "delete_item_image", targetId: `${item_id}:${image_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { item_id, image_id, url: image.url },
        impact: ["画像が削除されます。戻すには再アップロードが必要です"],
        reversibility: "不可",
      },
      execute: () => pinnedClient().delete(`/api/items/${item_id}/images/${image_id}`),
    });
  });

  server.registerTool("remove_item_from_category", {
    title: "カテゴリから商品を外す",
    description: dangerDesc("delete", "カテゴリから商品を外します。商品自体は削除されません。", "可（add_item_to_category で戻せます）", "items.read / items.update"),
    annotations: dangerAnn,
    inputSchema: { category_id: z.number().int().positive().describe("対象カテゴリのID（list_categories等で確認）。"), item_id: z.number().int().positive().describe("対象商品のID（list_items等で確認）。"), ...confirmArgs },
  }, async ({ category_id, item_id, confirm, confirm_target_id, confirm_profile }) => {
    const { category } = await fetchCategoryRaw(category_id);
    if (!category) throw new Error(`カテゴリが見つかりません: category_id=${category_id}`);
    const { item } = await fetchItemRaw(item_id);
    if (!item) throw new Error(`商品が見つかりません: item_id=${item_id}`);
    const cats = (Array.isArray(item.categories) ? item.categories : []) as Array<Record<string, unknown>>;
    const member = cats.some((c) => Number(c.id) === category_id);
    return runDangerous({
      reverify: async () => { const c2=await categoryReverify(category_id, category)(); if(c2) return c2; const {item:item2}=await fetchItemRaw(item_id); if(!item2) return "実行しませんでした。確認中に対象商品が見つからなくなりました。プレビューからやり直してください。"; const member2=(Array.isArray(item2.categories)?item2.categories:[]).some((c:any)=>Number(c.id)===category_id);
        const catsKey=(it:Record<string,unknown>)=>JSON.stringify((Array.isArray(it.categories)?it.categories:[]).map((c:any)=>[c.id,c.name??null,c.parent_id??c.parent?.id??null]));
        return member2===member && catsKey(item2)===catsKey(item) && (item2.title??item2.name)===(item.title??item.name) && item2.visible===item.visible ? null : "実行しませんでした。確認中にカテゴリ付けが変化しました。プレビューからやり直してください。"; }, // #478/#594
      group: "delete", stateKey: JSON.stringify([categoryStateKey(category), itemStateKey(item), member]), tool: "remove_item_from_category", targetId: `${category_id}:${item_id}`, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { category_id, category_name: category.name, item_id, item_title: item.title ?? item.name, member },
        impact: [member ? "商品がこのカテゴリから外れます（商品自体は残ります）" : "商品はこのカテゴリに付いていません（実行しても変化しない可能性があります）"],
        reversibility: "可",
      },
      execute: () => pinnedClient().delete(`/api/item_categories/${category_id}/items/${item_id}`),
    });
  });

  server.registerTool("dispatch_order", {
    title: "注文発送",
    description: dangerDesc("dispatch_cancel", "注文明細を発送済みにします。購入者へ発送通知メールが送られ、後払い等の決済が確定します。部分発送が可能です。伝票番号・コメントは監査ログに残しません。", "不可（発送通知と決済確定は取り消せません）", "orders.read / orders.dispatch"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      order_line_ids: z.array(z.number().int().positive()).min(1).max(100).describe("発送する注文明細IDの一覧（1〜100件、部分発送可）。"),
      delivery_company_id: z.number().int().positive().optional().describe("配送業者ID（list_delivery_companiesで確認）。省略時は未指定。"),
      tracking_number: z.string().max(255).optional().describe("伝票番号。省略時は未指定。"),
      comment: z.string().max(1000).optional().describe("発送時に付けるコメント。省略時は未指定。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, order_line_ids, delivery_company_id, tracking_number, comment, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    requireOrderLines(order, order_line_ids);
    requireLinesActionable(order, order_line_ids, "発送");
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "dispatch_cancel", stateKey: orderStateKey(order), tool: "dispatch_order", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: orderPreview(order, order_line_ids),
        proposed: { order_line_ids, delivery_company_id: delivery_company_id ?? null,
          has_tracking_number: Boolean(tracking_number), has_comment: Boolean(comment) },
        impact: ["購入者へ発送通知メールが送信されます", "後払い等の決済が確定します", "対象明細が発送済みになります"],
        reversibility: "不可",
      },
      execute: async () => {
        const res = await pinnedClient().post(`/api/orders/${encodeURIComponent(unique_key)}/dispatch`, {
          order_line_ids,
          ...(delivery_company_id !== undefined ? { delivery_company_id } : {}),
          ...(tracking_number !== undefined ? { tracking_number } : {}),
          ...(comment !== undefined ? { comment } : {}),
        });
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  server.registerTool("cancel_order", {
    title: "注文キャンセル",
    description: dangerDesc("dispatch_cancel", "注文明細をキャンセルします。決済がキャンセルされ、購入者へキャンセル通知メールが送られます。部分キャンセルは代引き等一部の決済手段に限られ、それ以外は未発送明細を全て指定する必要があります。", "不可", "orders.read / orders.cancel"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      order_line_ids: z.array(z.number().int().positive()).min(1).max(100).describe("キャンセルする注文明細IDの一覧（1〜100件）。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, order_line_ids, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    requireOrderLines(order, order_line_ids);
    requireLinesActionable(order, order_line_ids, "キャンセル");
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "dispatch_cancel", stateKey: orderStateKey(order), tool: "cancel_order", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: orderPreview(order, order_line_ids),
        proposed: { order_line_ids },
        impact: ["決済がキャンセルされます", "購入者へキャンセル通知メールが送信されます",
          "部分キャンセルは決済手段により制限されます（代引き等以外は未発送明細を全て指定）"],
        reversibility: "不可",
      },
      execute: async () => {
        const res = await pinnedClient().post(`/api/orders/${encodeURIComponent(unique_key)}/cancel`, { order_line_ids });
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  server.registerTool("update_order_amounts", {
    title: "注文内容（明細・金額）更新",
    description: dangerDesc("order_personal_update", "注文の明細・送料・金額調整を全置換で更新します。全明細の指定が必須で、数量0の明細はキャンセルされます。金額が同じでもショップと購入者へ変更メールが送られ、決済金額も変更される場合があります。", "一部可（変更メールと決済金額変更は取り消せません）", "orders.read / orders.update"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      lines: z.array(z.object({
        id: z.number().int().positive().describe("注文明細ID（get_orderの明細id）。"),
        price: z.number().int().min(0).max(100_000_000).describe("明細の単価（円、0以上）。"),
        amount: z.number().int().min(0).max(100000).describe("数量（個）。0でその明細をキャンセル。"),
        shipping_fee: z.number().int().min(0).max(100_000_000).describe("明細ごとの送料（円、0以上）。"),
        options: z.array(z.object({ option_id: z.number().int().positive().describe("オプションID。"), price: z.number().int().min(0).max(100_000_000).describe("オプション単価（円、0以上）。") })).max(50).describe("明細オプションの一覧（最大50件、なければ空配列）。"),
      })).min(1).max(100).describe("更新後の全注文明細の一覧（全置換、1〜100件）。現在の全明細IDの指定が必須です。"),
      shipping_lines: z.array(z.object({
        order_line_ids: z.array(z.number().int().positive()).max(100).describe("この送料グループに含める注文明細IDの一覧。"),
        shipping_fee: z.number().int().min(0).max(100_000_000).describe("この明細グループの送料（円、0以上）。"),
      })).max(100).describe("明細グループごとの送料一覧（最大100件）。使わない注文は空配列。"), // #323 上限
      amounts: z.object({
        shipping_fee: z.number().int().min(0).max(100_000_000).describe("注文全体の送料（円、0以上）。"),
        coupon_discount: z.object({ amount: z.number().int().min(0).max(100_000_000).describe("クーポン割引額（円、0以上。合計から差し引かれます）。") }).describe("クーポン割引額の指定（amountに割引額）。"), // #323 上限
        adjustment: z.object({ amount: z.number().int().min(-100_000_000).max(0).describe("金額調整額（円、0以下。合計に加算されます）。") }).describe("金額調整の指定（amountに調整額）。"),
      }).describe("注文全体の金額内訳（送料・クーポン割引・金額調整）。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, lines, shipping_lines, amounts, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    const currentIds = orderLines(order).map((l) => Number(l.id)).sort((a, b) => a - b);
    const proposedIds = lines.map((l) => l.id).sort((a, b) => a - b);
    if (JSON.stringify(currentIds) !== JSON.stringify(proposedIds)) {
      throw new Error(`全明細の指定が必要です。現在の明細ID: ${currentIds.join(", ")} / 指定: ${proposedIds.join(", ")}`);
    }
    requireOrderUpdatable(order, "金額更新"); // #491
    if (confirm && lines.some((l) => l.amount === 0) && !envFlag(process.env.BASE_MCP_ENABLE_DISPATCH_CANCEL))
      throw new Error("数量0（明細キャンセル）を含むため BASE_MCP_ENABLE_DISPATCH_CANCEL=1 も必要です。");
    { const seenShip=new Set<number>(); for(const g of shipping_lines) for(const id of g.order_line_ids){ if(!currentIds.includes(id)) throw new Error(`shipping_linesの明細ID ${id} はこの注文に存在しません。`); if(seenShip.has(id)) throw new Error(`shipping_linesの明細ID ${id} が重複しています。`); seenShip.add(id);} } // #323 参照整合
    // #538 amounts.shipping_feeが注文全体の送料。明細送料・shipping_lines送料はその内訳であり
    // 合計へ二重加算しない。shipping_lines指定時はその合計を全体送料として反映する。
    const shippingLinesTotal = shipping_lines.reduce((sum, g) => sum + g.shipping_fee, 0);
    const effectiveShippingFee = shipping_lines.length ? shippingLinesTotal : amounts.shipping_fee;
    const proposedSubtotal = lines.reduce((sum, l) => sum + l.price * l.amount +
      l.options.reduce((s2, o) => s2 + o.price * l.amount, 0), 0);
    { // #700 負の最終合計・オプションID重複・空送料グループをプレビュー前に止める
      for (const l of lines) { const ids=l.options.map(o=>o.option_id); if (new Set(ids).size!==ids.length) throw new Error(`明細ID ${l.id} のオプションIDが重複しています。`); }
      if (shipping_lines.some(g=>g.order_line_ids.length===0)) throw new Error("shipping_linesに空のorder_line_idsを持つ送料グループがあります。");
      const est = proposedSubtotal + effectiveShippingFee - amounts.coupon_discount.amount + amounts.adjustment.amount;
      if (est < 0) throw new Error(`推定最終合計が負（${est}円）になるため実行しませんでした。割引・調整額を見直してください。`);
    }
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "order_personal_update", stateKey: orderStateKey(order), tool: "update_order_amounts", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: orderPreview(order),
        proposed: { lines, shipping_lines, amounts, proposed_lines_subtotal: proposedSubtotal, proposed_shipping_fee: effectiveShippingFee, shipping_lines_total: shippingLinesTotal, proposed_total_estimate: proposedSubtotal + effectiveShippingFee - amounts.coupon_discount.amount + amounts.adjustment.amount }, // #323 最終合計目安
        impact: ["ショップと購入者へ注文金額変更メールが送信されます（金額が同じでも送信）",
          "決済手段・注文状態により決済金額が変更されます", "数量0の明細はキャンセルされます"],
        reversibility: "一部可",
      },
      execute: async () => {
        const res = await pinnedClient().put(`/api/orders/${encodeURIComponent(unique_key)}`, { lines, shipping_lines, amounts: { ...amounts, shipping_fee: effectiveShippingFee } }); // #538 shipping_lines合計を全体送料へ反映
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  server.registerTool("update_order_customer_email", {
    title: "注文メールアドレス更新",
    description: dangerDesc("order_personal_update", "注文の購入者メールアドレスを変更します。氏名・住所は変更しません。ショップと購入者へ変更通知メールが送られます。新しいメールアドレスは表示・監査ログではマスキングされます。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      mail_address: z.string().email().max(255).describe("変更後の購入者メールアドレス。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, mail_address, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    requireOrderUpdatable(order, "メールアドレス更新"); // #491
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "order_personal_update", stateKey: orderStateKey(order), tool: "update_order_customer_email", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: orderPreview(order),
        proposed: maskPersonalInfo({ mail_address }),
        impact: ["ショップと購入者へメールアドレス変更通知が送信されます", "以後の注文連絡は新しいアドレスへ送られます"],
        reversibility: "一部可",
      },
      execute: async () => {
        const res = await pinnedClient().put(`/api/orders/${encodeURIComponent(unique_key)}/customer`, { mail_address });
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  server.registerTool("update_order_shipping_address", {
    title: "注文配送先更新",
    description: dangerDesc("order_personal_update", "注文の配送先（氏名・住所・電話）を変更します。配送先の国は変更できません。ショップと購入者へお届け先変更メールが送られます。入力値は表示・監査ログではマスキングされます。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      name_first: z.string().min(1).max(100).describe("配送先の名。"),
      name_last: z.string().min(1).max(100).describe("配送先の姓。"),
      zip_code: z.string().min(1).max(20).describe("配送先の郵便番号。"),
      prefecture: z.string().min(1).max(50).describe("配送先の都道府県名。"),
      address: z.string().min(1).max(500).describe("配送先の住所（市区町村・番地等）。"),
      address2: z.string().max(500).describe("配送先の建物名等。無ければ空文字。"),
      tel: z.string().min(1).max(30).describe("配送先の電話番号。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, name_first, name_last, zip_code, prefecture, address, address2, tel, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    requireOrderUpdatable(order, "配送先更新"); // #491
    const body = {
      name: { first: name_first, last: name_last },
      address: { zip_code, prefecture, address, address2, tel },
    };
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "order_personal_update", stateKey: orderStateKey(order), tool: "update_order_shipping_address", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: orderPreview(order),
        proposed: maskPersonalInfo(body),
        impact: ["ショップと購入者へお届け先変更メールが送信されます", "配送先の国は変更できません"],
        reversibility: "一部可",
      },
      execute: async () => {
        const res = await pinnedClient().put(`/api/orders/${encodeURIComponent(unique_key)}/shipping`, body);
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  server.registerTool("update_order_delivery_datetime", {
    title: "配送希望日時更新",
    description: dangerDesc("order_personal_update", "注文の配送希望日・時間帯を変更します。両方nullで希望を解除できます。ショップと購入者へ変更通知メールが送られます。時間帯は開始・終了時刻を連結した4桁（例: 1214）です。", "一部可（通知メールは取り消せません）", "orders.read / orders.update"),
    annotations: dangerAnn,
    inputSchema: {
      unique_key: z.string().min(1).max(64).describe("対象注文の注文キー（unique_key、search_ordersで確認）。"),
      delivery_date: dateString().nullable().optional().describe("配送希望日（YYYY-MM-DD、JST）。省略・nullで希望なし（解除）。"),
      delivery_time_zone: z.string().regex(/^\d{4}$/).nullable().optional().describe("配送希望時間帯（開始・終了時刻を連結した4桁、例: 1214=12時〜14時）。省略・nullで希望なし（解除）。"),
      ...confirmArgs,
    },
  }, async ({ unique_key, delivery_date, delivery_time_zone, confirm, confirm_target_id, confirm_profile }) => {
    const { order } = await fetchOrderRaw(unique_key);
    if (!order) throw new Error(`注文が見つかりません: unique_key=${unique_key}`);
    requireOrderUpdatable(order, "配送希望日時更新"); // #491
    if (delivery_time_zone) { const h1 = Number(delivery_time_zone.slice(0, 2)), h2 = Number(delivery_time_zone.slice(2));
      if (h1 > 23 || h2 > 24 || h1 >= h2) throw new Error("delivery_time_zone は開始<終了・24時以内の4桁（例: 1214）で指定してください。"); } // #317
    const body = { delivery_date: delivery_date ?? null, delivery_time_zone: delivery_time_zone ?? null };
    return runDangerous({
      reverify: orderReverify(unique_key, order),
      group: "order_personal_update", stateKey: orderStateKey(order), tool: "update_order_delivery_datetime", targetId: unique_key, confirm, confirmTargetId: confirm_target_id, confirmProfile: confirm_profile,
      preview: {
        current: { ...orderPreview(order), delivery_date: order.delivery_date ?? null, delivery_time_zone: order.delivery_time_zone ?? null },
        proposed: body,
        impact: ["ショップと購入者へ配送希望日時変更メールが送信されます"],
        reversibility: "一部可",
      },
      execute: async () => {
        const res = await pinnedClient().put(`/api/orders/${encodeURIComponent(unique_key)}/delivery`, body);
        return res === undefined || res === null ? res : maskPersonalInfo(res);
      },
      noBodyNote: noBodyOrderNote,
    });
  });

  // ---- マルチショッププロファイル（#50） ----
  server.registerTool("list_shop_profiles", {
    title: "ショッププロファイル一覧",
    description:
      "定義済みショッププロファイル（名前→トークンの環境変数名）と現在の操作対象を一覧します。トークンの値は返しません（有無のみ）。" +
      "定義は環境変数 BASE_MCP_PROFILES=\"main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB\" 形式、または既存の BASE_MCP_SHOPS（トークンは BASE_MCP_TOKEN_<名前大文字>）です。" +
      "未定義時は既定トークンの default のみです。書き込み前に、意図したショップが active か必ず確認してください。必要なスコープ: なし（API呼び出しなし）。",
    inputSchema: {},
    annotations: readOnly,
  }, async () => {
    try {
      const dupGroups = duplicateTokenProfiles(process.env, initialTokenRef); // #585/#666
      return ok({
        active_profile: pinnedProfile(),
        mock_mode: mockMode,
        profiles: describeShopProfiles(process.env, pinnedProfile(), initialTokenRef), // #666
        ...(dupGroups.length ? { duplicate_token_profiles: dupGroups, warning: `プロファイル ${dupGroups.map((g)=>g.join(" / ")).join("、")} が同一のトークン値を共有しています（同じショップとして二重計上・誤ラベルの原因になります。値は表示しません）。店舗ごとに別のトークンを設定するか、不要な定義を外してください。` } : {}),
        note: "プロファイル切替は switch_shop_profile（confirm必須）で行います。プロファイル定義時は、書き込み実行に confirm_profile への現在プロファイル名の明示一致が必須です（誤爆防止）。",
      });
    } catch (e) { return err(e); }
  });

  server.registerTool("switch_shop_profile", {
    title: "ショッププロファイル切替",
    description:
      "操作対象ショップ（プロファイル）を切り替えます。以後の全ツール（読み取り・書き込み・Resources）が切替先ショップに対して実行されます。" +
      "【注意】切替を忘れると、意図しないショップへ書き込む事故につながります。confirm=true を指定しない限りプレビューだけ返し、切り替えません。" +
      "プロファイル定義時は書き込み実行に confirm_profile の明示一致も必須です。トークンの値は返しません。必要なスコープ: なし（切替自体はAPI呼び出しなし。以後のツールには各スコープが必要です）。",
    inputSchema: {
      profile: z.string().min(1).max(64).describe("切替先プロファイル名。list_shop_profiles で確認できます。default で既定トークンへ戻ります。"),
      confirm: z.boolean().optional().describe("trueのときだけ実際に切り替えます。省略時はプレビューだけ返します。"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, async (args) => {
    try {
      const target = findShopProfile(process.env, args.profile);
      if (!target) {
        const names = allShopProfiles(process.env).map((p) => p.name).join(", ");
        return err(new Error(`プロファイル "${args.profile}" は定義されていません。定義済み: ${names}。BASE_MCP_PROFILES か BASE_MCP_SHOPS で定義してください。`));
      }
      const tokenPresent = Boolean(effectiveTokenValue(process.env, target.tokenEnv)); // #704 トークンファイル経由も有り
      if (!args.confirm) {
        return ok({
          dry_run: true,
          current_profile: pinnedProfile(),
          target_profile: target.name,
          token_env: target.tokenEnv,
          token_present: tokenPresent,
          warning: "切り替えると以後の全ツールが切替先ショップを対象にします。実行するには confirm=true を指定してください。",
        });
      }
      if (target.name === initialProfileName) {
        client = initialClient; // #584 default実体（main等）・トークンファイル解決済みクライアントへ戻す
      } else {
        const token = effectiveTokenValue(process.env, target.tokenEnv); // #704
        if (!token?.trim()) { // #350
          return err(new Error(`プロファイル "${target.name}" のトークンが未設定です。環境変数 ${target.tokenEnv} を設定してください。切替は行っていません。`));
        }
        client = clientFactory(token);
      }
      const previous = activeProfile;
      activeProfile = target.name;
      return ok({
        dry_run: false,
        previous_profile: previous,
        active_profile: target.name,
        warning: `操作対象を "${target.name}" に切り替えました。以後の書き込みはこのショップへ実行されます。書き込み時は confirm_profile="${target.name}" の明示が必要です。`,
      });
    } catch (e) { return err(e); }
  });


  // ---- 外部評価対応 #71-81（品質・効率・信頼性） ----
  server.registerTool("recommend_tools", {
    title: "ツール自動選択補助",
    description: "やりたいことを日本語で渡すと、使うべきツールの候補を順に返します。ツール選択に迷ったら最初に使ってください。API呼び出しはしません。必要なスコープ: なし。",
    inputSchema: { query: z.string().min(1).max(500).describe("やりたいこと。例: 今月の売上と在庫状況を分析して") },
    annotations: readOnly,
  }, async (args) => {
    // #587 readonly時は未登録の書き込み系を推奨しない（profile=allでも同じ）。
    const WRITE_TOOLS = new Set(["bulk_update_stock","adjust_stock","update_stock","clone_item_draft","create_item_draft","notify_low_stock","notify_undispatched","notify_daily_sales","clear_cache","switch_shop_profile","update_item","create_category","set_shop_memo","add_variation","update_variation","reorder_variations","create_upload_url","add_item_image","reorder_item_images","update_category","add_item_to_category","reorder_item","reorder_category","bulk_create_item_drafts","bulk_add_item_images","import_item_csv_drafts","delete_item","set_item_visibility","delete_category","delete_variation","delete_item_image","remove_item_from_category","dispatch_order","cancel_order","update_order_amounts","update_order_customer_email","update_order_shipping_address","update_order_delivery_datetime"]);
    const recommended = recommendTools(args.query).filter((n)=>isToolAllowed(n,toolProfile,{readOnlyHint:!WRITE_TOOLS.has(n)}));
    return ok(envelope({ query: args.query, recommended_tools: recommended, ...(toolProfile.readonly ? { note: "Read-Only安全モードのため、書き込み系ツールは推奨から除外しています。" } : {}) }));
  });

  server.registerTool("server_metrics", {
    title: "可観測性メトリクス",
    description: "このプロセスのAPI呼び出し数・エラー率・平均応答時間・再試行数・キャッシュ命中率を返します。トークンや個人情報は含みません。必要なスコープ: なし（API呼び出しなし）。",
    inputSchema: {}, annotations: readOnly,
  }, async () => ok(envelope(pinnedClient().metricsSummary(), { active_profile: pinnedProfile() })));

  server.registerTool("shop_overview", {
    title: "ショップ総合概要（統合実行）",
    description: "ショップ情報・商品数・在庫僅少・未発送・直近売上を1回の呼び出しでまとめて返します。複数ツールの往復を削減します。読み取りのみ。必要なスコープ: user.read / items.read / orders.read。",
    inputSchema: { days: z.number().int().min(1).max(90).optional().describe("売上集計の対象期間（日数、今日を含む直近30日が既定）。") },
    annotations: readOnly,
  }, async (args) => {
    try {
      const days = args.days ?? 30;
      const to = jstToday();
      const from = addDaysToDateString(to, -(days - 1));
      // #84: 注文は POST /api/orders/search で取得し、失敗は握り潰さない。
      const [shop, items, orderResult] = await Promise.all([
        pinnedClient().get<{ shop?: { name?: string; url?: string } }>("/api/user"),
        fetchItems(pinnedClient(), 500),
        fetchOrders(pinnedClient(), from, to),
      ]);
      const orders = orderResult.orders;
      return ok(envelope({
        shop: { name: shop.shop?.name ?? null, url: shop.shop?.url ?? null },
        item_count: items.length,
        low_stock: findLowStock(items, 5).slice(0, 20), low_stock_count: findLowStock(items, 5).length,
        undispatched: findUndispatched(orders).slice(0, 20), undispatched_count: findUndispatched(orders).length,
        sales: summarizeSales(orders),
        period: { from, to },
        fetched_orders: orders.length,
        truncated: orderResult.truncated,
        limits: {
          items_scanned_max: 500,
          orders_fetched_max: 1000,
          note: "商品は最大500件、注文は期間内最大1000件（200件×5ページ）まで取得します。" +
            (orderResult.truncated ? "注文が上限に達したため集計は途中までです。daysを短くしてください。" : "") +
            (items.length >= 500 ? "商品が500件に達しているため、在庫僅少は先頭500件の範囲です。" : ""),
        },
      }, { days, active_profile: pinnedProfile() }));
    } catch (e) { return err(e); }
  });


  // ---- v0.0.13 候補101〜110 読み取り専用分析 ----
  const itemTool=(name:string,title:string,desc:string,fn:(items:any[])=>unknown)=>server.registerTool(name,{title,description:desc+" 読み取りのみ。必要なスコープ: items.read。",inputSchema:{},annotations:readOnly},async()=>{try{const items=await fetchItems(pinnedClient(),500);return ok(envelope(fn(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:500,items_truncated_possible:items.length>=500}));}catch(e){return err(e);}});
  itemTool("item_data_quality","商品データ品質点検","商品名・価格・説明・画像の欠落と公開中在庫切れを点検します。",itemDataQuality);
  itemTool("inventory_valuation","在庫評価額","在庫数×販売価格の評価額と上位商品を返します（原価ではありません）。",inventoryValuation);
  itemTool("duplicate_items","重複商品検出","商品名の表記ゆれを正規化して重複候補を検出します。",duplicateItems);
  itemTool("price_distribution","価格分布","価格の中央値・四分位・価格帯ヒストグラムを返します。",priceDistribution);
  server.registerTool("fulfillment_aging",{title:"未発送滞留分析",description:"未発送注文の滞留日数を区分集計し古い順に返します。個人情報なし。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(180).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{const to=jstToday();const from=addDaysToDateString(to,-((args.days??90)-1));const r=await fetchOrders(pinnedClient(),from,to);return ok(envelope({...fulfillmentAging(r.orders),period:{from,to},truncated:r.truncated},{active_profile:pinnedProfile()}));}catch(e){return err(e);}});
  server.registerTool("search_items_local",{title:"商品キーワード検索",description:"商品名・説明をキーワードでローカル検索します。読み取りのみ。必要なスコープ: items.read。",inputSchema:{query:z.string().min(1).max(100).describe("商品名・説明文に対する検索キーワード（最大100文字）。")},annotations:readOnly},async(args)=>{try{const items=await fetchItems(pinnedClient(),500);return ok(envelope(searchItemsLocal(items as any[],args.query),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:500,items_truncated_possible:items.length>=500}));}catch(e){return err(e);}});
  itemTool("variation_imbalance","種類在庫偏り分析","種類ごとの在庫切れと偏りを分析します。",variationImbalance);
  itemTool("stock_concentration","在庫評価集中度","在庫評価額の上位集中度を返します（販売価格ベース）。",stockConcentration);
  itemTool("description_length_distribution","説明文長さ分布","商品説明文の文字数分布と短い商品を返します。",descriptionLengthDistribution);
  const orderTool=(name:string,title:string,desc:string,fn:(orders:any[])=>unknown)=>server.registerTool(name,{title,description:desc+" 読み取りのみ。個人情報なし。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{const to=jstToday();const from=addDaysToDateString(to,-((args.days??90)-1));const r=await fetchOrders(pinnedClient(),from,to);return ok(envelope({...(fn(r.orders) as Record<string,unknown>),period:{from,to},truncated:r.truncated},{active_profile:pinnedProfile()}));}catch(e){return err(e);}});
  orderTool("order_value_distribution","注文金額分布","注文金額の中央値・四分位・金額帯を返します（キャンセル除外）。",orderValueDistribution);
  orderTool("shipping_fee_analysis","送料分析","送料無料率・平均送料・売上に対する送料比率を返します（キャンセル除外）。",shippingFeeAnalysis);
  orderTool("order_item_count_distribution","注文点数分布","1注文あたり点数の分布とまとめ買い率を返します（キャンセル除外）。",orderItemCountDistribution);
  // ---- v0.0.15 候補121〜130 ----
  orderTool("order_status_breakdown","注文ステータス内訳","注文ステータス別の件数と構成比を返します。",orderStatusBreakdown);
  orderTool("cancellation_analysis","キャンセル分析","キャンセル率とキャンセル金額を返します。",cancellationAnalysis);
  itemTool("item_visibility_summary","公開状態サマリー","公開・非公開の件数と在庫との不整合を返します。",itemVisibilitySummary);
  itemTool("image_coverage","画像カバレッジ","画像なし商品と平均画像数を返します。",imageCoverage);
  itemTool("title_length_distribution","商品名長さ分布","商品名の文字数分布と短い商品名を返します。",titleLengthDistribution);
  itemTool("variation_coverage","種類カバレッジ","種類を持つ商品の割合と平均種類数を返します。",variationCoverage);
  // ---- v0.0.16 候補131〜140 ----
  itemTool("stock_level_distribution","在庫水準分布","商品ごとの在庫数を水準別に集計します。",stockLevelDistribution);
  itemTool("price_ending_analysis","価格末尾分析","価格の下2桁（00・99等）の分布を返します。",priceEndingAnalysis);
  orderTool("shipping_by_subtotal_band","小計帯別送料分析","商品小計の金額帯ごとに送料無料率と平均送料を返します（キャンセル除外）。",shippingBySubtotalBand);
  itemTool("inventory_by_visibility","公開状態別在庫評価","公開・非公開別に在庫数と販売価格ベース評価額を返します。",inventoryByVisibility);
  itemTool("variation_stock_distribution","種類単位在庫分布","種類（バリエーション）単位の在庫水準と売り切れ率を返します。",variationStockDistribution);
  itemTool("title_keyword_frequency","商品名キーワード頻度","商品名に含まれる語の頻度上位を返します。",titleKeywordFrequency);


  // ---- v0.0.17 候補141〜148 実用・安全・導入 ----
  server.registerTool("export_catalog",{title:"商品カタログ書き出し",description:"商品とカテゴリをバックアップ・移行・棚卸し用に書き出します。注文・個人情報は含みません。format=csvは表計算向け（数式インジェクション対策済み）。読み取りのみ。必要なスコープ: items.read。",inputSchema:{format:z.enum(["json","csv"]).optional().describe("出力形式。json（既定、商品とカテゴリ）またはcsv（表計算向け）。"),max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const max=args.max_items??500; const [fetched,categories]=await Promise.all([fetchItems(pinnedClient(),max+1),pinnedClient().get("/api/item_categories")]);
    const truncated=fetched.length>max; const items=fetched.slice(0,max); // #542 ちょうどmax件を打ち切りと誤検知しない
    if((args.format??"json")==="csv") return ok(envelope({format:"csv",item_count:items.length,truncated,csv:catalogToCsv(items as any[]),note:"カテゴリ詳細はformat=jsonで取得してください。"},{active_profile:pinnedProfile()}));
    return ok(envelope({format:"json",item_count:items.length,truncated,items,categories},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  server.registerTool("validate_item_csv",{title:"商品CSV検証",description:"商品一括登録用CSV（name,price,stock,detail,identifier／日本語ヘッダー可）を登録前に検証し、行ごとのエラーと下書きデータを返します。作成はしません。API呼び出しなし。必要なスコープ: なし。",inputSchema:{csv:z.string().min(1).max(200000).describe("検証する商品CSV本文（name,price,stock,detail,identifier／日本語ヘッダー可、最大20万文字）。作成はしません。")},annotations:readOnly},async(args)=>ok(envelope(validateItemCsv(args.csv))));

  server.registerTool("clear_cache",{title:"キャッシュ消去",description:"このプロセスの応答キャッシュを消去し、次回取得で最新状態を取り直します。BASE側のデータは変更しません。管理画面で直接編集した直後などに使ってください。必要なスコープ: なし（API呼び出しなし）。",inputSchema:{},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},async()=>{const before=pinnedClient().metricsSummary().cache; pinnedClient().clearCache(); return ok(envelope({cleared:true,before,after:pinnedClient().metricsSummary().cache},{active_profile:pinnedProfile()}));});

  server.registerTool("clone_item_draft",{title:"商品を下書き複製",description:"既存商品の名前・価格・説明をコピーして非公開の下書きを作成します。在庫は既定0、商品コードは重複防止のためコピーしません。種類・画像・カテゴリはコピーされません。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.create。",inputSchema:{item_id:z.number().int().min(1).describe("複製元の商品ID（list_items等で確認）。"),new_name:z.string().min(1).max(255).optional().describe("複製後の商品名。省略時は複製元名＋「（コピー）」。"),copy_stock:z.boolean().optional().describe("trueで複製元の在庫数を引き継ぎます。省略・false（既定）は在庫0。"),new_identifier:z.string().max(50).regex(/^[a-zA-Z0-9_-]+$/).optional().describe("複製後の商品コード。省略時は未設定（重複防止のため複製元のコードはコピーしません）。"),confirm:z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"),...confirmProfileArg},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},async(args)=>{try{
    const source=await fetchItemRec(args.item_id, true); const payload=cloneDraftPayload(source,args); // #500/#589 プレビューも最新状態で束縛
    if(!args.confirm) { attachPreviewState(cloneStateKey(source)); return ok({dry_run:true,source_item_id:args.item_id,payload,preview_expires_at:previewExpiresAtIso(),not_copied:["variations","images","categories","identifier（new_identifier指定時を除く）"],note:"プレビューです。作成するにはconfirm=trueを指定してください。作成しても非公開です。プレビュー後に複製元が変化した場合・有効期限（10分）を過ぎた場合は再プレビューが必要です。"}); }
    const gate=writeGate(args.confirm,args.confirm_profile); if(gate) return gate;
    const boundClone=boundPreviewState(); if(boundClone!==undefined && boundClone!==cloneStateKey(source)) return previewStateChangedError(); // #589
    const created=await createItemViaApi(payload);
    const snapshot=creationSnapshot("clone_item_draft",payload.name,{existed:false,source_item_id:args.item_id},"delete_item","複製で作成した下書きです。戻す場合は作成された商品IDを指定して delete_item（危険操作・既定無効）で削除してください。");
    return ok({dry_run:false,source_item_id:args.item_id,created_visible:false,item:compactValue(created),...withUndo(snapshot)});
  }catch(e){return err(e);}});

  server.registerTool("adjust_stock",{title:"在庫増減（想定値照合付き）",description:"在庫を増減（入荷・棚卸し差異など）します。expected_stockに現在の想定在庫を必須とし、実在庫と違う場合は注文等で動いた可能性があるため実行しません。マイナス在庫も防ぎます。BASE_MCP_ENABLE_WRITE=1とconfirm=trueが必要で、省略時はプレビューだけ返します。必要なスコープ: items.read / items.update。",inputSchema:{item_id:z.number().int().min(1).describe("対象商品のID（list_items等で確認）。"),delta:z.number().int().min(-100000).max(100000).refine(v=>v!==0,"deltaは0以外で指定してください").describe("在庫の増減量（個、正=入荷等の増加、負=減少。0は不可）。"),expected_stock:z.number().int().min(0).max(100000).describe("現在の想定在庫数（個）。実在庫と違う場合は実行しません。"),variation_id:z.number().int().min(0).optional().describe("種類（バリエーション）のID。種類を持つ商品では必須、種類なし商品では省略。"),confirm:z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"),...confirmProfileArg},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},async(args)=>{try{
    const item=await fetchItemRec(args.item_id); const current=currentStock(item,args.variation_id);
    if(current===null) return err(new Error("現在の在庫数を取得できませんでした。対象（種類ID含む）を確認してください。"));
    const next=adjustedStock(current,args.expected_stock,args.delta);
    const payload={count:next,...(args.variation_id!==undefined?{variation_id:args.variation_id}:{})};
    if(!args.confirm) return ok({dry_run:true,item_id:args.item_id,current_stock:current,delta:args.delta,next_stock:next,payload,note:"プレビューです。実行するにはconfirm=trueを指定してください。"});
    const gate=writeGate(args.confirm,args.confirm_profile); if(gate) return gate;
    // 実行直前に再取得して競合を再照合する。
    const fresh=currentStock(await fetchItemRec(args.item_id,true),args.variation_id); // #320 キャッシュで再照合を無効化しない
    if(fresh===null) return err(new Error("実行直前に在庫を再確認できませんでした。実行しませんでした。"));
    adjustedStock(fresh,args.expected_stock,args.delta);
    const snapshot=stockSnapshot(item,args.item_id,args.variation_id);
    return ok({dry_run:false,item_id:args.item_id,before_stock:current,after_stock:next,result:await pinnedClient().put(`/api/items/${args.item_id}/stock`,payload),...withUndo(snapshot)});
  }catch(e){return err(e);}});


  // ---- v0.0.18 候補156〜158 ----
  server.registerTool("import_item_csv_drafts",{title:"商品CSVを下書き一括作成",description:"商品CSVを検証し、エラーがなければ最大20件を非公開の下書きとして作成します。検証エラーが1件でもあれば作成しません。confirm省略時は検証とプレビューだけ返します。BASE_MCP_ENABLE_WRITE=1が必要。必要なスコープ: items.create。",inputSchema:{csv:z.string().min(1).max(200000).describe("取り込む商品CSV本文（name,price,stock,detail,identifier／日本語ヘッダー可、最大20万文字・最大20件）。"),confirm:z.boolean().optional().describe("trueのときだけ実際に実行します。省略・false（既定）はプレビュー（dry-run）のみ。"),...confirmProfileArg},annotations:writeAnn},async(args)=>{try{
    const v=validateItemCsv(args.csv);
    if(!v.ok) return ok({dry_run:true,created:0,validation:v,note:"検証エラーのため作成しませんでした。CSVを直してください。"});
    if(v.drafts.length>20) return ok({dry_run:true,created:0,validation:{...v,drafts:undefined},note:"一度に作成できるのは20件までです。CSVを分割してください。"});
    const payloads=v.drafts.map((d:any)=>({...d,visible:false}));
    if(!args.confirm) return ok({dry_run:true,count:payloads.length,payloads,note:"全て非公開で作成されます。実行するにはconfirm=trueを指定してください。"});
    const gate=writeGate(args.confirm,args.confirm_profile); if(gate) return gate;
    const results=[]; for(const payload of payloads){ try{results.push({name:payload.name,ok:true,item:compactValue(await createItemViaApi(payload))});}catch(ex){results.push({name:payload.name,ok:false,error:ex instanceof Error?ex.message:String(ex)});} }
    return ok({dry_run:false,succeeded:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length,results});
  }catch(e){return err(e);}});

  server.registerTool("diff_catalog_preview",{title:"カタログ差分プレビュー",description:"過去にexport_catalogで書き出した商品配列と現在の商品を比べ、追加・消滅・変更（名前・価格・在庫・公開状態）を返します。復元や更新はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{previous_items:z.array(z.record(z.string(),z.unknown())).max(500).describe("過去にexport_catalogで書き出した商品配列（最大500件）。現在の商品と比較します。")},annotations:readOnly},async(args)=>{try{
    if (args.previous_items.some((r:any)=>{try{return JSON.stringify(r).length>10000;}catch{return true;}})) return err(new Error("previous_itemsの各レコードは10,000文字以内にしてください。")); // #702
    const fetched=await fetchItems(pinnedClient(),501);
    const current=fetched.slice(0,500);
    return ok(envelope({...diffCatalog(current as any[],args.previous_items as any[]),current_truncated:fetched.length>500},{active_profile:pinnedProfile()})); // #542 ちょうど500件を誤検知しない
  }catch(e){return err(e);}});

  server.registerTool("picking_list",{title:"未発送ピッキングリスト",description:"未発送注文を古い順に、商品名・数量の明細と商品別合計で返します。氏名・住所・メール等の個人情報は含みません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(180).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),max_details:z.number().int().min(1).max(50).optional().describe("明細を取得する未発送注文の上限（件、既定20件、古い順）。")},annotations:readOnly},async(args)=>{try{
    const to=jstToday(); const from=addDaysToDateString(to,-((args.days??90)-1));
    const r=await fetchOrders(pinnedClient(),from,to);
    const undispatched=r.orders.filter((o:any)=>undispatchedOrderState(o)==="pending").sort((a:any,b:any)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)); // #355 古い順・pickingListと同判定（status空白/大小ゆれ・日時でないdispatched_atも統一）でundispatched_totalと整合
    const details:Record<string,any>=Object.create(null); // 判定71 "__proto__" キーの詳細を保持する
    let detailsFailed=0,detailsMissingKey=0; for(const o of undispatched.slice(0,args.max_details??20)){ if(!hasUniqueKey(o)){detailsMissingKey++;continue;} try{ const d:any=await pinnedClient().get(`/api/orders/${encodeURIComponent(o.unique_key)}`); details[o.unique_key]=normalizeOrder(d) /* 判定72 wrapper外側（cancelled:true等）も拾う */; }catch{ detailsFailed++; } } // #602
    return ok(envelope({...pickingList(r.orders as any[],details),period:{from,to},truncated:r.truncated,details_fetched:Object.keys(details).length,details_failed:detailsFailed,details_missing_unique_key_orders:detailsMissingKey,undispatched_total:undispatched.length,details_truncated:undispatched.length>(args.max_details??20)},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});


  // ---- v0.0.19 候補165〜170 実用・安全・導入 ----
  const sampleEvenly=(arr:any[],max:number)=>arr.length<=max?arr:Array.from({length:max},(_,i)=>arr[Math.floor(i*arr.length/max)]); // #398 期間全体へ等間隔抽出（新しい順50件の偏り防止）
  const orderDetailsEarly=async(orders:any[],max=50)=>{const details:Record<string,any>=Object.create(null);let failed=0,missingKey=0; // 判定71 "__proto__" キーの詳細を保持する // #298
    const targets=orders.filter((o:any)=>!isCancelled(o));
    for(const o of sampleEvenly(targets,max)){ if(!hasUniqueKey(o)){missingKey++;continue;} // #602 欠落キー衝突防止
      try{const d:any=await pinnedClient().get(`/api/orders/${encodeURIComponent(o.unique_key)}`);details[o.unique_key]=mergeOrderDetail(o,normalizeOrder(d) /* 判定72 wrapper外側（cancelled:true等）も拾う */);}catch{failed++;} }
    const fetched=Object.keys(details).length; const rep=representedScale(targets,details);
    return {details,details_stats:{eligible:targets.length,attempted:Math.min(targets.length,max),fetched,failed,missing_unique_key_orders:missingKey,details_truncated:targets.length>max,sampled:targets.length>max||failed>0||missingKey>0||rep.represented<targets.length,represented:rep.represented,estimate_scale:rep.estimate_scale}};};
  const periodOrders=async(days:number)=>{const to=jstToday();const from=addDaysToDateString(to,-(days-1));return {...await fetchOrders(pinnedClient(),from,to),period:{from,to}};};
  server.registerTool("reorder_suggestions",{title:"発注候補（販売速度から推定）",description:"直近の販売速度と現在庫から、欠品が近い商品と発注候補数を推定します。発注はしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(180).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。"),lead_days:z.number().int().min(1).max(60).optional().describe("発注から入荷までのリードタイム（日、既定7日）。")},annotations:readOnly},async(args)=>{try{
    const days=args.days??30;const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(days)]);
    const {details,details_stats}=await orderDetailsEarly(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...reorderSuggestions(items as any[],orders,days,args.lead_days??7,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("slow_moving_items",{title:"滞留在庫（期間内販売なし）",description:"指定期間に販売が確認できなかった在庫商品を在庫評価額順に返します。値下げ・削除はしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),min_stock:z.number().int().min(1).optional().describe("対象とする最小在庫数（個、既定1個。これ以上の在庫商品が対象）。")},annotations:readOnly},async(args)=>{try{
    const days=args.days??90;const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(days)]);
    const {details,details_stats}=await orderDetailsEarly(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...slowMovingItems(items as any[],orders,args.min_stock??1,details_stats.sampled),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("export_orders_masked",{title:"注文書き出し（個人情報なし）",description:"注文を個人情報なし（注文キー・日時・状態・金額・点数のみ）でJSON/CSV書き出しします。会計・集計用。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。"),format:z.enum(["json","csv"]).optional().describe("出力形式。json（既定）またはcsv。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??30);
    return ok(envelope({...exportOrdersMasked(r.orders as any[],args.format??"json"),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("bulk_price_adjust_preview",{title:"一括価格変更プレビュー",description:"全商品へ指定%を適用した場合の新価格をプレビューします。±50%まで、変更額上限あり。価格は変更しません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{percent:z.number().min(-50).max(50).describe("全商品へ適用する価格変更率（%、-50〜50。正=値上げ、負=値下げ）。"),round_to:z.number().int().min(1).max(1000).optional().describe("新価格の丸め単位（円、既定10円単位）。"),max_change_yen:z.number().int().min(1).optional().describe("1商品あたりの価格変更額の上限（円、既定100,000円）。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),500);
    return ok(envelope(bulkPriceAdjustPreview(items as any[],args.percent,args.round_to??10,args.max_change_yen??100000),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:500,items_truncated_possible:items.length>=500})); // #542 走査打ち切り開示
  }catch(e){return err(e);}});
  server.registerTool("item_health_check",{title:"商品ページ健康診断",description:"商品名・価格・説明文・商品コード・画像・公開中在庫0を点検し、直すべき商品をスコア順に返します。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(itemHealthCheck(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("duplicate_variation_names",{title:"種類名の重複検出",description:"同じ商品内で種類（バリエーション）名が重複している商品を返します。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(duplicateVariationNames(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});

  // ---- v0.0.20 候補175〜180 実用・安全・導入 ----
  server.registerTool("stocktake_sheet",{title:"棚卸し表",description:"商品のシステム在庫を棚卸し表（CSV/JSON、実数記入欄付き）で返します。在庫は変更しません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{format:z.enum(["csv","json"]).optional().describe("出力形式。csv（既定、実数記入欄付き）またはjson。"),only_visible:z.boolean().optional().describe("trueで公開中商品のみ。省略・false（既定）は非公開も含みます。"),max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(stocktakeSheet(items as any[],args.format??"csv",args.only_visible??false),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("duplicate_identifiers",{title:"商品コード重複・欠落検出",description:"商品コード（identifier）の重複と欠落を返します。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(duplicateIdentifiers(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("uncategorized_items",{title:"カテゴリ未設定商品",description:"カテゴリが付いていない商品を公開中優先で返します。自動分類はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(uncategorizedItems(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("price_outliers",{title:"価格の桁ミス疑い検出",description:"価格中央値から大きく外れた商品を返します（桁ミスの疑い）。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{ratio_threshold:z.number().min(2).max(100).optional().describe("価格中央値に対する倍率のしきい値（倍、既定5倍）。大きく外れた商品を抽出します。"),max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(priceOutliers(items as any[],args.ratio_threshold??5),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("variation_stock_gaps",{title:"種類在庫の不整合検出",description:"商品在庫と種類在庫合計の不一致、公開中の種類在庫0を返します。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    return ok(envelope(variationStockGaps(items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:args.max_items??500,items_truncated_possible:items.length>=(args.max_items??500)}));
  }catch(e){return err(e);}});
  server.registerTool("safe_write_plan",{title:"安全な書き込み計画",description:"実行したい操作名の一覧から、危険度・必要な環境変数・confirm条件・事前プレビュー手順を返します。何も実行しません。必要なスコープ: なし（API呼び出しなし）。",inputSchema:{operations:z.array(z.string().min(1).max(64)).min(1).max(20).describe("実行したい操作（ツール名）の一覧（1〜20件）。危険度と必要な有効化条件を返します。")},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},async(args)=>{try{
    return ok(envelope(safeWritePlan(args.operations),{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  // ---- v0.0.21 候補185〜190 実用・安全・導入 ----
  const practicalItemTool=(n:string,t:string,d:string,f:(items:any[],a:any)=>any,extra:any={})=>server.registerTool(n,{title:t,description:d,inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。"),...extra},annotations:readOnly},async(args:any)=>{try{
    const items=await fetchItems(pinnedClient(),args.max_items??500);
    const max=args.max_items??500; return ok(envelope(f(items as any[],args),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:max,items_truncated_possible:items.length>=max}));
  }catch(e){return err(e);}});
  practicalItemTool("sold_out_visible_items","公開中・在庫0商品","公開中なのに在庫0の商品を返します。自動で非公開にはしません。読み取りのみ。必要なスコープ: items.read。",(i)=>soldOutVisibleItems(i));
  practicalItemTool("zero_price_items","価格0商品","価格0以下の商品を公開中優先で返します。自動で価格は付けません。読み取りのみ。必要なスコープ: items.read。",(i)=>zeroPriceItems(i));
  practicalItemTool("variation_price_spread","種類間価格差","種類間で価格差が大きい商品を返します。自動修正はしません。読み取りのみ。必要なスコープ: items.read。",(i,a)=>variationPriceSpread(i,a.ratio_threshold??3),{ratio_threshold:z.number().min(1.5).max(100).optional().describe("種類間の価格差の倍率しきい値（倍、既定3倍。最高価格÷最低価格がこれ以上の商品を抽出）。")});
  practicalItemTool("hidden_with_stock","非公開・在庫あり商品","在庫があるのに非公開の商品を在庫評価額順に返します。自動公開はしません。読み取りのみ。必要なスコープ: items.read。",(i)=>hiddenWithStock(i));
  server.registerTool("empty_categories",{title:"空カテゴリ検出",description:"取得範囲の商品に付いていないカテゴリを返します。自動削除はしません。読み取りのみ。必要なスコープ: items.read。",inputSchema:{max_items:z.number().int().min(1).max(500).optional().describe("走査する商品の最大件数（件、既定500件）。商品数が多いショップでは増やしてください。")},annotations:readOnly},async(args)=>{try{
    const [items,cats]:any=await Promise.all([fetchItems(pinnedClient(),args.max_items??500),pinnedClient().get("/api/item_categories")]);
    const max=args.max_items??500; return ok(envelope(emptyCategories(cats.categories??cats??[],items as any[]),{active_profile:pinnedProfile(),items_scanned:items.length,items_scanned_max:max,items_truncated_possible:items.length>=max}));
  }catch(e){return err(e);}});
  server.registerTool("dispatch_checklist",{title:"発送チェックリスト",description:"未発送注文の作業チェックリストを個人情報なしで返します。発送処理は行いません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??30);
    return ok(envelope({...dispatchChecklist(r.orders as any[]),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  // ---- v0.0.22 候補195〜200 成果物・計画・シミュレーション ----
  const orderDetails=async(orders:any[],max=20,undispatchedOldest=false)=>{const details:Record<string,any>=Object.create(null);let failed=0,missingKey=0; // 判定71 "__proto__" キーの詳細を保持する
    // 未発送経路の標本分母（eligible/estimate_scale）はpendingのみ。未知・完了ステータスを混ぜず、
    // 明細取得対象も未発送（pending）を古い順に優先する。
    const targets=undispatchedOldest?orders.filter((o:any)=>undispatchedOrderState(o)==="pending").sort((a:any,b:any)=>(parseTimestampMs(a.ordered_at)??parseTimestampMs(a.created_at)??Infinity)-(parseTimestampMs(b.ordered_at)??parseTimestampMs(b.created_at)??Infinity)):orders.filter((o:any)=>!isCancelled(o));
    for(const o of (undispatchedOldest?targets.slice(0,max):sampleEvenly(targets,max))){ if(!hasUniqueKey(o)){missingKey++;continue;} // #602
      try{const d:any=await pinnedClient().get(`/api/orders/${encodeURIComponent(o.unique_key)}`);details[o.unique_key]=mergeOrderDetail(o,normalizeOrder(d) /* 判定72 wrapper外側（cancelled:true等）も拾う */);}catch{failed++;} }
    const fetched=Object.keys(details).length;
    const rep=representedScale(targets,details);
    const sampled=targets.length>max||failed>0||missingKey>0||rep.represented<targets.length;
    return {details,details_stats:{eligible:targets.length,attempted:Math.min(targets.length,max),fetched,failed,missing_unique_key_orders:missingKey,details_truncated:targets.length>max,sampled,represented:rep.represented,estimate_scale:rep.estimate_scale,...(sampled?{estimate_note:"明細は等間隔標本（最大"+max+"件）のため、期間集計は標本分です。母集団換算の目安は estimate_scale 倍です。"}:{})}};};
  server.registerTool("packing_slips_masked",{title:"梱包明細（個人情報なし）",description:"未発送注文の梱包明細を印刷用テキストで生成します。氏名・住所・メールは含みません。発送処理は行いません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??30);const {details,details_stats}=await orderDetails(r.orders as any[],50,true);
    return ok(envelope({...packingSlipsMasked(r.orders as any[],details),period:r.period,truncated:r.truncated,details_stats},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("sales_goal_gap",{title:"売上目標との差・必要ペース",description:"売上目標と期間内実績の差から、残り日数で必要な1日売上と注文件数を逆算します。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{target_yen:z.number().int().min(1).describe("売上目標額（円）。"),remaining_days:z.number().int().min(1).max(365).describe("目標達成までの残り日数（日）。"),days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??30);
    return ok(envelope({...salesGoalGap(r.orders as any[],args.target_yen,args.remaining_days),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("price_change_simulator",{title:"価格変更シミュレーション",description:"価格変更率と需要弾力性の前提から売上影響を試算します。価格は変更しません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{percent:z.number().min(-50).max(50).describe("試算する価格変更率（%、-50〜50。正=値上げ、負=値下げ）。"),elasticity:z.number().min(-5).max(0).optional().describe("需要の価格弾力性の前提（既定-1。価格1%変化に対する需要変化率の倍率、-5〜0）。"),days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??90)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...priceChangeSimulator(items as any[],orders,args.percent,args.elasticity??-1,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("stock_allocation_plan",{title:"在庫割当計画",description:"未発送注文へ現在庫を古い注文順に割り当てる計画と不足を返します。在庫は変更しません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??30)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50,true);
    return ok(envelope({...stockAllocationPlan(items as any[],r.orders as any[],details),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  practicalItemTool("catalog_backup_manifest","カタログ完全性目録","商品ごとのSHA-256と全体ハッシュを生成し、書き出しの改変・欠落確認に使えます。復元はしません。読み取りのみ。必要なスコープ: items.read。",(i)=>catalogBackupManifest(i));
  practicalItemTool("item_copy_fix_preview","商品文整形プレビュー","商品名・説明の空白整形と誇大表現除去案をプレビューします。商品は更新しません。読み取りのみ。必要なスコープ: items.read。",(i)=>itemCopyFixPreview(i));

  // ---- v0.0.23 候補205〜210 計画・予測 ----
  server.registerTool("operations_calendar_plan",{title:"運営カレンダー案",description:"過去注文の曜日パターンから向こう7日の期待注文数・売上と重点作業案を返します。予定登録はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??90);
    return ok(envelope({...operationsCalendarPlan(r.orders as any[],jstToday(),args.days??90,new Date()),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("bundle_candidate_plan",{title:"セット販売候補",description:"同時購入の共起からセット販売候補ペアを抽出します。セット作成はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),min_count:z.number().int().min(2).max(100).optional().describe("セット候補とする最小の同時購入回数（回、既定2回）。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??90);const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...bundleCandidatePlan(orders,args.min_count??2,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("repeat_interval_plan",{title:"リピート間隔・案内時期目安",description:"ハッシュ化IDでリピート購入間隔を集計し次回案内の目安を返します。個人特定・自動送信はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(30).max(365).optional().describe("対象期間（日数、今日を含む直近180日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??180);
    return ok(envelope({...repeatIntervalPlan(r.orders as any[]),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("markdown_clearance_plan",{title:"段階値下げ計画案",description:"滞留在庫へ段階値下げスケジュール案を作ります。価格は変更しません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??90)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...markdownClearancePlan(items as any[],orders,args.days??90,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  practicalItemTool("launch_readiness_checklist","発売準備チェック","非公開商品の不足項目と準備率を返します。自動公開はしません。読み取りのみ。必要なスコープ: items.read。",(i)=>launchReadinessChecklist(i));
  server.registerTool("shipping_capacity_plan",{title:"発送完了見込み予測",description:"未発送量と1日の発送能力から完了見込み日を予測します。発送処理はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{capacity_per_day:z.number().int().min(1).max(10000).describe("1日に発送できる注文件数（件/日）。"),days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??30);
    return ok(envelope({...shippingCapacityPlan(r.orders as any[],args.capacity_per_day,jstToday()),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  // ---- v0.0.24 候補215〜220 損益分岐・閾値・品揃え・回転・コホート・作業キュー ----
  server.registerTool("campaign_roi_plan",{title:"キャンペーン損益分岐",description:"キャンペーン費用と粗利率前提から必要追加注文数と必要売上増率を逆算します。自動実施はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{cost_yen:z.number().int().min(1).describe("キャンペーン費用（円）。"),margin_percent:z.number().min(1).max(100).optional().describe("粗利率の前提（%、既定30%）。"),days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??90);
    return ok(envelope({...campaignRoiPlan(r.orders as any[],args.cost_yen,args.margin_percent??30),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("free_shipping_threshold_plan",{title:"送料無料ライン候補",description:"注文小計分布から送料無料ライン候補とライン直下注文の割合を返します。設定変更はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??90);
    return ok(envelope({...freeShippingThresholdPlan(r.orders as any[]),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  practicalItemTool("assortment_gap_plan","品揃え空白（価格帯×カテゴリ）","カテゴリごとの空き価格帯を返します。商品作成はしません。読み取りのみ。必要なスコープ: items.read。",(i)=>assortmentGapPlan(i));
  server.registerTool("inventory_turnover_plan",{title:"在庫回転・余剰在庫額",description:"回転日数と目標回転日数に対する余剰在庫額を返します。自動削減はしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),target_days:z.number().int().min(7).max(365).optional().describe("目標とする在庫回転日数（日、既定60日）。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??90)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...inventoryTurnoverPlan(items as any[],orders,args.days??90,args.target_days??60,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("cohort_retention_plan",{title:"コホート別リピート率",description:"初回購入月コホートごとのリピート率をハッシュIDのみで集計します。個人特定・自動送信はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(30).max(365).optional().describe("対象期間（日数、今日を含む直近365日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??365);
    return ok(envelope({...cohortRetentionPlan(r.orders as any[]),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("work_queue_plan",{title:"優先作業キュー",description:"未発送・在庫僅少・在庫0公開・発売準備・画像欠落を優先順位付き作業キューに統合します。実行・外部登録はしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(1).max(365).optional().describe("対象期間（日数、今日を含む直近30日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??30)]);
    return ok(envelope({...workQueuePlan(items as any[],r.orders as any[]),period:r.period,truncated:r.truncated,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  // ---- v0.0.25 候補225〜230 需要予測・価格階段・LTV・季節性・集中・SLA ----
  server.registerTool("demand_forecast_plan",{title:"商品別需要予測",description:"販売速度の推移から向こうの需要と不足数を予測します。自動発注はしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),horizon_days:z.number().int().min(7).max(180).optional().describe("需要を予測する先の期間（日数、既定30日）。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??90)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...demandForecastPlan(items as any[],orders,args.days??90,args.horizon_days??30,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  practicalItemTool("price_ladder_plan","価格階段設計","既存価格分布から入門・主力・上位の価格階段案を返します。価格変更はしません。読み取りのみ。必要なスコープ: items.read。",(i)=>priceLadderPlan(i));
  server.registerTool("customer_ltv_plan",{title:"顧客LTV目安",description:"ハッシュID単位の累計購入額分布と上位集中度を返します。個人特定・自動送信はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(30).max(365).optional().describe("対象期間（日数、今日を含む直近365日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??365);
    return ok(envelope({...customerLtvPlan(r.orders as any[]),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("seasonal_item_plan",{title:"商品別季節性",description:"商品別の月別販売からピーク月と集中度を返します。自動仕入れ・値下げはしません。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(30).max(365).optional().describe("対象期間（日数、今日を含む直近365日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??365)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...seasonalItemPlan(items as any[],orders,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("revenue_concentration_plan",{title:"売上集中度・上位依存",description:"商品別売上の上位集中度を返します。品揃え判断は人間が行います。読み取りのみ。必要なスコープ: items.read / orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。")},annotations:readOnly},async(args)=>{try{
    const [items,r]=await Promise.all([fetchItems(pinnedClient(),500),periodOrders(args.days??90)]);
    const {details,details_stats}=await orderDetails(r.orders as any[],50);
    const orders=(r.orders as any[]).map((o:any)=>hasUniqueKey(o)?mergeOrderDetail(o,details[o.unique_key]):o); // #602
    return ok(envelope({...revenueConcentrationPlan(items as any[],orders,details_stats.estimate_scale),period:r.period,truncated:r.truncated,details_stats,items_scanned:items.length,items_truncated_possible:items.length>=500},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});
  server.registerTool("fulfillment_sla_plan",{title:"発送SLA実測",description:"注文から発送までの所要日数分布とSLA超過割合を返します。発送処理はしません。読み取りのみ。必要なスコープ: orders.read。",inputSchema:{days:z.number().int().min(7).max(365).optional().describe("対象期間（日数、今日を含む直近90日が既定）。注文取得の範囲です。"),sla_days:z.number().int().min(1).max(30).optional().describe("発送SLAの上限日数（日、既定3日。注文から発送までがこれを超えると超過）。")},annotations:readOnly},async(args)=>{try{
    const r=await periodOrders(args.days??90);
    return ok(envelope({...fulfillmentSlaPlan(r.orders as any[],args.sla_days??3),period:r.period,truncated:r.truncated},{active_profile:pinnedProfile()}));
  }catch(e){return err(e);}});

  // ---- MCP Resources（#47、読み取りのみ・個人情報なし） ----
  const resourceJson = (uri: string, data: unknown) => {
    // #85: Resourcesにもマスキング（メール完全非表示）と
    // インジェクション防御を適用する（ツール出力と同じ扱い）。
    const guarded = guardOutput(maskPii ? maskPiiDeep(data) : hideEmailFields(maskPersonalInfo(data)));
    let out: unknown = stripSpoofedNotice(guarded.value); // 判定67/68 Resources側も偽装を素通ししない
    if (guarded.findings.length > 0) {
      const notice = { warning: INJECTION_WARNING, findings: guarded.findings };
      out = out !== null && typeof out === "object" && !Array.isArray(out)
        ? { __security_notice: notice, ...(out as Record<string, unknown>) } // 判定74 切り詰めで警告が消えないよう先頭
        : { __security_notice: notice, data: out };
    }
    return { contents: [{ uri, mimeType: "application/json", text: capResultText(JSON.stringify(out), safeMaxChars()) }] }; // #370 Resourcesも上限
  };
  server.registerResource("shop", "base://shop", {
    title: "ショップ情報",
    description: "現在のプロファイルのショップ名・公開URL（読み取りのみ）。アカウントのメールアドレス等の個人情報は含みません。必要なスコープ: user.read。",
    mimeType: "application/json",
  }, async (uri) => {
    const data = await pinnedClient().get<{ shop?: { name?: string; url?: string } }>("/api/user");
    return resourceJson(uri.href, {
      resource: "base://shop", active_profile: pinnedProfile(), mock_mode: mockMode,
      shop: { name: data.shop?.name ?? null, url: data.shop?.url ?? null },
    });
  });
  server.registerResource("items", "base://items", {
    title: "商品一覧（軽量）",
    description: "現在のプロファイルの商品一覧（最大100件、説明文・画像等を落とした軽量版、読み取りのみ）。必要なスコープ: items.read。",
    mimeType: "application/json",
  }, async (uri) => {
    const items = await pinnedClient().get("/api/items", { limit: 100, offset: 0 });
    return resourceJson(uri.href, {
      resource: "base://items", active_profile: pinnedProfile(), mock_mode: mockMode,
      items: compactValue(items), items_truncated_possible: Array.isArray(items) && items.length >= 100,
    });
  });
  server.registerResource("categories", "base://categories", {
    title: "カテゴリ一覧",
    description: "現在のプロファイルのカテゴリ一覧（読み取りのみ）。必要なスコープ: items.read。",
    mimeType: "application/json",
  }, async (uri) => {
    const categories = await pinnedClient().get("/api/item_categories");
    return resourceJson(uri.href, {
      resource: "base://categories", active_profile: pinnedProfile(), mock_mode: mockMode, categories,
    });
  });
  server.registerResource("item", new ResourceTemplate("base://items/{item_id}", { list: undefined }), {
    title: "商品詳細（軽量）",
    description: "商品ID指定の商品詳細（軽量版、読み取りのみ）。例: base://items/101。必要なスコープ: items.read。",
    mimeType: "application/json",
  }, async (uri, variables) => {
    const itemId = String(variables.item_id ?? "");
    if (!/^\d{1,18}$/.test(itemId)) throw new Error("item_id が不正です。数字の商品ID（18桁以内）を指定してください。"); // #546 値の埋め込みなし・桁上限
    const item = await pinnedClient().get(`/api/items/${itemId}`, {}, { noCache: true });
    return resourceJson(uri.href, {
      resource: `base://items/${itemId}`, active_profile: pinnedProfile(), mock_mode: mockMode,
      item: compactValue(item),
    });
  });

  const promptIf=(name:string,tools:string[],cfg:any,cb:any)=>{ if(tools.every(t=>isToolAllowed(t,toolProfile,{readOnlyHint:true}))) server.registerPrompt(name,cfg,cb); }; // #372 プロファイル外ツールを指示しない
  promptIf("daily_sales_report",["sales_summary"], { description: "今日の売上・未発送をまとめる" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "sales_summaryで直近7日の売上を集計し、未発送注文があれば一覧で教えてください。" } }],
  }));
  promptIf("shop_improvement",["shop_insights"], { description: "ショップ改善提案を受ける" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "shop_insightsで改善点を洗い出し、優先順位つきで提案してください。" } }],
  }));
  promptIf("undispatched_check",["search_orders"], { description: "未発送を古い順に確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "search_ordersで未発送注文を古い順に確認し、滞留しているものを教えてください。" } }],
  }));
  promptIf("pricing_help",["suggest_price"], { description: "価格設定の相談" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "suggest_priceで原価と目標利益率から価格候補を出し、競合価格との位置づけも説明してください。" } }],
  }));
  promptIf("copy_help",["suggest_item_copy"], { description: "商品説明の改善相談" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "suggest_item_copyでタイトル候補と説明文下書きを作り、不足情報を指摘してください。" } }],
  }));
  promptIf("monthly_report",["sales_report","campaign_report","seasonal_forecast"], { description: "月次レポートを作る" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "sales_reportで今月のMarkdownレポートを作り、campaign_reportとseasonal_forecastで補足してください。" } }],
  }));
  promptIf("best_sellers_check",["best_sellers"], { description: "売れ筋と死に筋を確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "best_sellersで売れ筋ランキングと死に筋候補を確認し、補充・告知の優先順位を提案してください。" } }],
  }));
  promptIf("low_stock_alert",["low_stock_items"], { description: "在庫僅少・売り切れを確認する" }, async () => ({
    messages: [{ role: "user", content: { type: "text", text: "low_stock_itemsで在庫5以下の商品を確認し、補充優先順位を提案してください。" } }],
  }));

  return server;
}
