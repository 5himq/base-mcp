# base-mcp-jp — Japanese MCP server for BASE shops

An MCP (Model Context Protocol) server that lets AI assistants such as Claude Desktop and Cursor help run a shop on BASE, the Japanese online-store platform, in Japanese.

> **Unofficial tool.** This project is not affiliated with BASE, Inc. It uses the BASE API v2 (beta), whose specification may change without notice. Most BASE shops are in Japan, so tool descriptions and error guidance are Japanese-first; this page is an English overview.

## Highlights

- **Local execution, token stays on your PC**: runs over stdio; your Personal Access Token is never sent to a third-party cloud.
- **Read-only by default, personal data masked**: customer names, addresses, phone numbers and emails are masked unless explicitly allowed by environment variable.
- **Write tools are opt-in and two-step**: every write requires `BASE_MCP_ENABLE_WRITE=1` (or `true`) plus `confirm: true`; otherwise it returns a dry-run preview only. Writes are never auto-retried (only GET and order search are); a failed write is reported as outcome-unknown so you check state before resending. Notifications (`notify_*`) also require `confirm: true` plus `dry_run: false`, with mentions disabled. Item creation is fixed to non-public drafts. Dangerous operations (deletion, visibility toggle, dispatch, cancellation, personal-data updates) are disabled by default and require a per-group flag plus `confirm: true` plus exact target-ID re-entry (`confirm_target_id`), with an audit log containing target IDs only.
- **Local analytics the API does not provide**: sales summaries, best sellers / dead stock, category and campaign reports, seasonality, repeat-customer insights (hashed IDs only), and Slack/Discord notifications.

## Tools (v0.0.30, 138 tools + 8 prompts + 4 resources)

- Read: `get_shop` (account email hidden by default), `shop_overview`, `recommend_tools`, `server_metrics`, `setup_diagnosis`, `list_items`, `get_item`, `list_categories`, `search_orders`, `get_order`, `list_item_images`, `list_item_variations`, `get_category`, `list_delivery_companies`
- Analytics v0.0.14: `order_value_distribution`, `shipping_fee_analysis`, `order_item_count_distribution`, `variation_imbalance`, `stock_concentration`, `description_length_distribution`
- Practical/safety v0.0.17: `export_catalog`, `validate_item_csv`, `clone_item_draft`, `adjust_stock`, `clear_cache`; CLI `--doctor`, `--print-config=<client>`, `--verify-audit=<file>`; env guards `BASE_MCP_PROTECTED_ITEM_IDS` and `BASE_MCP_MAX_WRITES_PER_SESSION`
- Practical/safety v0.0.18: `import_item_csv_drafts`, `diff_catalog_preview`, `picking_list`; `BASE_ACCESS_TOKEN_FILE`, `--self-test`, protected category IDs, result size cap
- Analytics v0.0.16: `stock_level_distribution`, `price_ending_analysis`, `shipping_by_subtotal_band`, `inventory_by_visibility`, `variation_stock_distribution`, `title_keyword_frequency`
- Analytics v0.0.15: `order_status_breakdown`, `cancellation_analysis`, `item_visibility_summary`, `image_coverage`, `title_length_distribution`, `variation_coverage`
- Analytics v0.0.13: `item_data_quality`, `inventory_valuation`, `duplicate_items`, `price_distribution`, `fulfillment_aging`, `search_items_local`
- Analytics: `sales_summary`, `low_stock_items`, `shop_insights`, `best_sellers`, `category_insights`, `campaign_report`, `seasonal_forecast`, `sales_report`, `customer_insights`, `dormant_customers` (salted-hash IDs), `multi_shop_summary`, `list_shop_profiles`, `switch_shop_profile`, `draft_sns_post`, `suggest_item_copy`, `suggest_price`, `competitor_price_check`
- Notifications: `notify_low_stock`, `notify_undispatched`, `notify_daily_sales`
- Write (opt-in): `create_item_draft`, `update_item`, `update_stock`, `create_category`, `set_shop_memo`, `add_variation`, `update_variation`, `reorder_variations`, `create_upload_url`, `add_item_image`, `reorder_item_images`, `update_category`, `add_item_to_category`, `reorder_item`, `reorder_category`, `bulk_update_stock`, `bulk_create_item_drafts`, `bulk_add_item_images`

- Dangerous (disabled by default, per-group flag + target-ID confirmation): `delete_item`, `delete_category`, `delete_variation`, `delete_item_image`, `remove_item_from_category`, `set_item_visibility`, `dispatch_order`, `cancel_order`, `update_order_amounts`, `update_order_customer_email`, `update_order_shipping_address`, `update_order_delivery_datetime`

All 37 of the 37 official endpoints are implemented; the 12 dangerous ones are disabled by default. See [docs/api-coverage.md](docs/api-coverage.md) and [docs/design-dangerous-ops.md](docs/design-dangerous-ops.md).

## Setup

1. Issue a Personal Access Token at [BASE Developers](https://developers.thebase.com). Minimum scopes `user.read` / `items.read` / `orders.read` are recommended (scopes cannot be changed after issue). Never commit the token to code or a repository.
2. Register the server in your MCP client. Published on npm as `base-mcp-jp`. **Node.js 20 or later** is required. To try it without a token, run `npx -y base-mcp-jp --mock` (`--mock` mode returns fictional data only and never calls the real API).

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp"],
      "env": { "BASE_ACCESS_TOKEN": "your-token-here" }
    }
  }
}
```

Japanese documentation: [README.md](README.md). License: MIT.

- Practical v0.0.21: `reorder_suggestions`, `slow_moving_items`, `export_orders_masked`, `bulk_price_adjust_preview`, `item_health_check`, `duplicate_variation_names`
- Practical v0.0.22: `packing_slips_masked`, `sales_goal_gap`, `price_change_simulator`, `stock_allocation_plan`, `catalog_backup_manifest`, `item_copy_fix_preview`
- Practical v0.0.23: `operations_calendar_plan`, `bundle_candidate_plan`, `repeat_interval_plan`, `markdown_clearance_plan`, `launch_readiness_checklist`, `shipping_capacity_plan`
- Practical v0.0.25: `demand_forecast_plan`, `price_ladder_plan`, `customer_ltv_plan`, `seasonal_item_plan`, `revenue_concentration_plan`, `fulfillment_sla_plan`
- Practical v0.0.24: `campaign_roi_plan`, `free_shipping_threshold_plan`, `assortment_gap_plan`, `inventory_turnover_plan`, `cohort_retention_plan`, `work_queue_plan`
- Practical v0.0.20-0.0.21: `stocktake_sheet`, `duplicate_identifiers`, `uncategorized_items`, `price_outliers`, `variation_stock_gaps`, `safe_write_plan` / `sold_out_visible_items` / `zero_price_items` / `empty_categories` / `variation_price_spread` / `hidden_with_stock` / `dispatch_checklist`
