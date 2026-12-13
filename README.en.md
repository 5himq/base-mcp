# base-mcp-jp — Japanese MCP server for BASE shops

An MCP (Model Context Protocol) server that lets AI assistants such as Claude Desktop and Cursor help run a shop on BASE, the Japanese online-store platform, in Japanese.

> **Unofficial tool.** This project is not affiliated with BASE, Inc. It uses the BASE API v2 (beta), whose specification may change without notice. Most BASE shops are in Japan, so tool descriptions and error guidance are Japanese-first; this page is an English overview.

## Highlights

- **Local execution, token stays on your PC**: runs over stdio; your Personal Access Token is never sent to a third-party cloud.
- **Read-only by default, personal data masked**: customer names, addresses, phone numbers and emails are masked unless explicitly allowed by environment variable.
- **Write tools are opt-in and two-step**: every write requires `BASE_MCP_ENABLE_WRITE=1` plus `confirm: true`; otherwise it returns a dry-run preview only. Item creation is fixed to non-public drafts. Dangerous operations (deletion, visibility toggle, dispatch, cancellation, personal-data updates) are disabled by default and require a per-group flag plus `confirm: true` plus exact target-ID re-entry (`confirm_target_id`), with an audit log containing target IDs only.
- **Local analytics the API does not provide**: sales summaries, best sellers / dead stock, category and campaign reports, seasonality, repeat-customer insights (hashed IDs only), and Slack/Discord notifications.

## Tools (v0.8.0, 61 tools + 8 prompts)

- Read: `get_shop`, `list_items`, `get_item`, `list_categories`, `search_orders`, `get_order`, `list_item_images`, `list_item_variations`, `get_category`, `list_delivery_companies`
- Analytics: `sales_summary`, `low_stock_items`, `shop_insights`, `best_sellers`, `category_insights`, `campaign_report`, `seasonal_forecast`, `sales_report`, `customer_insights`, `multi_shop_summary`, `suggest_item_copy`, `suggest_price`, `competitor_price_check`
- Notifications: `notify_low_stock`, `notify_undispatched`, `notify_daily_sales`
- Write (opt-in): `create_item_draft`, `update_item`, `update_stock`, `create_category`, `set_shop_memo`, `add_variation`, `update_variation`, `reorder_variations`, `create_upload_url`, `add_item_image`, `reorder_item_images`, `update_category`, `add_item_to_category`, `reorder_item`, `reorder_category`, `bulk_update_stock`, `bulk_create_item_drafts`

- Dangerous (disabled by default, per-group flag + target-ID confirmation): `delete_item`, `delete_category`, `delete_variation`, `delete_item_image`, `remove_item_from_category`, `set_item_visibility`, `dispatch_order`, `cancel_order`, `update_order_amounts`, `update_order_customer_email`, `update_order_shipping_address`, `update_order_delivery_datetime`

All 37 of the 37 official endpoints are implemented; the 12 dangerous ones are disabled by default. See [docs/api-coverage.md](docs/api-coverage.md) and [docs/design-dangerous-ops.md](docs/design-dangerous-ops.md).

## Setup

1. Issue a Personal Access Token at [BASE Developers](https://developers.thebase.com). Minimum scopes `user.read` / `items.read` / `orders.read` are recommended (scopes cannot be changed after issue). Never commit the token to code or a repository.
2. Register the server in your MCP client. npm publishing is in preparation; until then, clone this repository, run `npm install && npm run build`, and point the command at `node dist/index.js`.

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
