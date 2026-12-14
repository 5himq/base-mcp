/**
 * 業務別ツールプロファイル分割＆Read-Only安全モード（#53）。
 *
 * ツール数が増えると、AIの選択ミスとコンテキスト消費が増える。
 * --profile=<名前>（または BASE_MCP_TOOL_PROFILE）で業務に必要な
 * ツールだけを登録し、--readonly（または BASE_MCP_READONLY=1）で
 * 読み取り専用ツールだけに固定できる。
 *
 * 注意: ここでの「プロファイル」はツール集合のことであり、
 * マルチショップの店舗プロファイル（#50、src/profiles.ts）とは別物。
 */

import { envFlag } from "./env.js";

export const TOOL_PROFILES = ["all", "readonly", "catalog", "orders", "analytics", "marketing"] as const;
export type ToolProfile = (typeof TOOL_PROFILES)[number];

/** 常に含める共通ツール（接続確認・診断・店舗プロファイル確認）。 */
const COMMON = ["get_shop", "setup_diagnosis", "list_shop_profiles", "switch_shop_profile", "recommend_tools", "server_metrics", "shop_overview", "clear_cache"] as const;

/** 業務別ツール集合。all / readonly は別判定のためここには置かない。 */
const PROFILE_TOOLS: Record<Exclude<ToolProfile, "all" | "readonly">, readonly string[]> = {
  // 商品・カテゴリ・画像・在庫まわり
  catalog: [
    "list_items", "get_item", "list_categories", "get_category", "low_stock_items",
    "list_item_images", "list_item_variations", "create_item_draft", "update_stock",
    "update_item", "create_category", "add_variation", "update_variation",
    "reorder_variations", "create_upload_url", "add_item_image", "reorder_item_images",
    "update_category", "add_item_to_category", "reorder_item", "reorder_category",
    "bulk_update_stock", "bulk_create_item_drafts", "bulk_add_item_images",
    "bulk_price_adjust_preview","item_health_check","duplicate_variation_names","stocktake_sheet","duplicate_identifiers","uncategorized_items","price_outliers","variation_stock_gaps","safe_write_plan","sold_out_visible_items","zero_price_items","empty_categories","variation_price_spread","hidden_with_stock","catalog_backup_manifest","item_copy_fix_preview","export_catalog", "validate_item_csv", "import_item_csv_drafts", "diff_catalog_preview", "clone_item_draft", "adjust_stock",
    "delete_item", "set_item_visibility", "delete_category", "delete_variation",
    "delete_item_image", "remove_item_from_category", "suggest_item_copy", "suggest_price",
    "assortment_gap_plan","launch_readiness_checklist","price_ladder_plan","markdown_clearance_plan",
  ],
  // 注文・発送まわり
  orders: [
    "search_orders", "get_order", "picking_list","reorder_suggestions","slow_moving_items","export_orders_masked","dispatch_checklist","packing_slips_masked","stock_allocation_plan", "list_delivery_companies", "set_shop_memo",
    "notify_undispatched", "dispatch_order", "cancel_order", "update_order_amounts",
    "update_order_customer_email", "update_order_shipping_address",
    "update_order_delivery_datetime","fulfillment_sla_plan","shipping_capacity_plan","operations_calendar_plan","work_queue_plan",
  ],
  // 売上・顧客分析まわり（読み取り中心）
  analytics: [
    "sales_summary", "shop_insights", "multi_shop_summary", "customer_insights",
    "best_sellers", "category_insights", "campaign_report", "seasonal_forecast",
    "sales_report", "competitor_price_check", "dormant_customers",
    "notify_daily_sales", "notify_low_stock", "low_stock_items",
    "item_data_quality","inventory_valuation","duplicate_items","price_distribution","fulfillment_aging","search_items_local","variation_imbalance","stock_concentration","description_length_distribution","order_value_distribution","shipping_fee_analysis","order_item_count_distribution","order_status_breakdown","cancellation_analysis","item_visibility_summary","image_coverage","title_length_distribution","variation_coverage","stock_level_distribution","price_ending_analysis","shipping_by_subtotal_band","inventory_by_visibility","variation_stock_distribution","title_keyword_frequency","sales_goal_gap","price_change_simulator","bundle_candidate_plan","campaign_roi_plan","free_shipping_threshold_plan","inventory_turnover_plan","cohort_retention_plan","demand_forecast_plan","customer_ltv_plan","seasonal_item_plan","revenue_concentration_plan","repeat_interval_plan",
  ],
  // 告知・集客まわり
  marketing: [
    "draft_sns_post", "suggest_item_copy", "suggest_price", "list_items", "get_item",
    "campaign_report", "best_sellers",
  ],
};

export interface ToolProfileSelection {
  profile: ToolProfile;
  readonly: boolean;
}

/**
 * CLI引数と環境変数から選択を解決する。
 * 優先順位: CLI > 環境変数 > 既定（all、readonly無効）。
 * 未知のプロファイル名は起動エラーにする（黙って全ツール公開しない）。
 */
export function resolveToolProfile(
  argv: string[],
  env: Record<string, string | undefined>,
): ToolProfileSelection {
  let profileName: string | undefined;
  let readonlyArg: boolean | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--profile=")) profileName = a.slice("--profile=".length);
    else if (a === "--profile") {
      const v = argv[++i];
      // 判定70: 値なし--profileを黙ってall（全ツール公開）に倒さない
      if (v === undefined || v.startsWith("--")) throw new Error(`未知のツールプロファイルです。指定できるのは ${TOOL_PROFILES.join(" / ")} です。`);
      profileName = v;
    } else if (a === "--readonly" || /^--readonly=(true|1)$/i.test(a.trim())) readonlyArg = true; // 判定75 大文字小文字不問
    else if (/^--readonly=(false|0)$/i.test(a.trim())) readonlyArg = false;
    else if (a.startsWith("--readonly=")) throw new Error("BASE_MCP_READONLY / --readonly の値が不正です。1/true（有効）か 0/false（無効）で指定してください（安全モードの無言無効化防止）。"); // 判定70 --readonly=yes等を無言で無効化しない
  }
  // 判定70: envの不正な真偽値（yes/on等）も無言で無効化しない（値は再掲しない）
  const readonlyEnv = env.BASE_MCP_READONLY;
  if (readonlyEnv !== undefined && readonlyEnv.trim() !== "" && !["1", "true", "0", "false"].includes(readonlyEnv.trim().toLowerCase()))
    throw new Error("BASE_MCP_READONLY の値が不正です。1/true（有効）か 0/false（無効）で指定してください（安全モードの無言無効化防止）。");
  if (profileName !== undefined && profileName.trim() === "") profileName = undefined; // 判定75 空CLI値は未指定扱い
  profileName ??= env.BASE_MCP_TOOL_PROFILE;
  if (profileName !== undefined && profileName.trim() === "") profileName = undefined; // 判定75 空envは未指定（boolean envの空扱いと一致）
  // 判定65: 前後空白・大文字小文字を正規化する。未知値は再掲しない（誤設定値の漏出防止）。
  const profile = (profileName === undefined ? "all" : profileName.trim().toLowerCase()) as ToolProfile;
  if (!TOOL_PROFILES.includes(profile)) {
    throw new Error(
      `未知のツールプロファイルです。指定できるのは ${TOOL_PROFILES.join(" / ")} です。`,
    );
  }
  const readonly =
    profile === "readonly" || readonlyArg === true || (readonlyArg === undefined && envFlag(env.BASE_MCP_READONLY)); // 判定70 CLI明示がenvより優先（--readonly=falseでenvを上書きできる）
  return { profile, readonly };
}

/**
 * ツールを登録してよいか。
 * - readonly有効時: readOnlyHint のツールだけ（通知送信・店舗切替も除外）。
 * - all: 全て。業務別: 共通＋その業務の集合だけ。
 */
export function isToolAllowed(
  name: string,
  selection: ToolProfileSelection,
  annotations?: { readOnlyHint?: boolean },
): boolean {
  if (selection.readonly && annotations?.readOnlyHint !== true) return false;
  if (selection.profile === "all" || selection.profile === "readonly") return true;
  if ((COMMON as readonly string[]).includes(name)) return true;
  return PROFILE_TOOLS[selection.profile].includes(name);
}

/** 業務別プロファイルのツール一覧（診断・ドキュメント用）。 */
export function profileToolNames(profile: ToolProfile): readonly string[] | null {
  if (profile === "all" || profile === "readonly") return null;
  return [...COMMON, ...PROFILE_TOOLS[profile]];
}
