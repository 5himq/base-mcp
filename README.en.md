# base-mcp-jp — Run your BASE shop by talking to an AI

**v0.0.31 · 138 tools + 8 prompts + 4 resources · published on npm**

An MCP (Model Context Protocol) server that lets you run a shop on BASE, the Japanese online-store platform, by talking to Claude Desktop, Cursor, or another AI assistant in Japanese. Instead of opening the admin screen and counting by hand, ask "What are this month's sales?", "Any unshipped orders?", or "Which items are running low?" and get an answer.

> **Unofficial tool.** Not affiliated with BASE, Inc. Uses the BASE API v2 (beta), whose specification may change without notice. Most BASE shops are in Japan, so tool descriptions and error guidance are Japanese-first; this page is the English overview.
> Japanese: [README.md](https://github.com/5himq/base-mcp-jp/blob/main/README.md)

## What it can do

| Goal | Example |
|---|---|
| See today's state at a glance | Shop, low stock, unshipped orders, and recent sales in one call |
| Know your sales | Totals, order count, average order value, daily trend, by payment method |
| Never miss a shipment | Unshipped orders oldest-first, aging, picking list, packing slips |
| Protect inventory | Low-stock and sold-out extraction, reorder candidates, stocktake sheet, slow movers |
| Fix product pages | Detect missing descriptions/images, likely price typos, uncategorized items |
| Know what sells | Best sellers, dead stock, category and campaign analysis, repeat rate |
| Create and edit items | Non-public drafts, CSV bulk import, stock/price/variation/image edits |
| Get notified | Stock, unshipped, and sales alerts to Slack/Discord; multi-shop rollup |
| Draft copy and prices | Product descriptions, SEO titles, SNS posts, price candidates from cost and margin |

All 37 official API endpoints are implemented, plus local analytics, checks, and planning tools the API does not provide.
**The full categorized list of all 138 tools is in [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md)** (Japanese). You do not need to memorize tool names — the AI picks from the descriptions, and `recommend_tools` suggests candidates from a plain-language request.

## 30-second setup

You need **Node.js 20 or later** and a BASE Personal Access Token. No OAuth app review.

1. Issue a Personal Access Token at [BASE Developers](https://developers.thebase.com). Minimum scopes `user.read` / `items.read` / `orders.read` are recommended (scopes cannot be changed after issue).
2. Paste this into your AI client's config (Claude Desktop: `claude_desktop_config.json`, Cursor: `.cursor/mcp.json`).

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

3. Restart the AI and ask it to check your shop information.

To try it without a token, run `npx -y base-mcp-jp --mock` for a fictional-data mock mode that never calls the real API.
Generate a config with `npx -y base-mcp-jp --print-config=cursor` (claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic), and diagnose problems with `npx -y base-mcp-jp --doctor` (never prints the token value).

## Things to ask

- "Summarize the current state of my shop."
- "Show this month's sales and unshipped orders, oldest first."
- "List items with 5 or fewer in stock — I need to restock before an event."
- "Top 10 best sellers, and published items that have not sold recently."
- "Which product pages are missing descriptions or images, worst first?"
- "Draft a product description using only these facts."
- "Suggest prices for a 500-yen cost at a 30% target margin."
- "Notify Slack about unshipped orders — show me the message first."

## Safety design

The obvious worry is whether the AI can delete items, publish them, or email customers on its own. By default, it cannot.

- **Read-only by default**: writes require the `BASE_MCP_ENABLE_WRITE=1` environment variable plus `confirm: true` on each call. Missing either returns a preview of the current state and impact only.
- **Dangerous operations disabled by default**: deletion, visibility toggle, dispatch, cancellation, and personal-data updates (12 tools) additionally require a per-group flag and exact re-entry of the target ID. Executions are audit-logged (time, tool, target ID only).
- **Customer data masked by default**: names, addresses, phone numbers, and emails are masked unless you both allow it by environment variable and explicitly request it. Customer analytics use hashed IDs only.
- **Token stays on your PC**: local stdio execution; the token is never sent to a third-party cloud and never appears in logs, errors, or results.
- **No double execution**: writes are never auto-retried; a failed write is reported as outcome-unknown so you check state before resending. Item creation is always a non-public draft.
- **Guards and profiles**: protected item IDs, a per-session write cap, business profiles (`--profile=catalog|orders|analytics|marketing`), and a read-only mode (`--readonly`).
- **Least privilege works**: a read-only-scope token cannot write even if leaked.

See [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) and [SECURITY.md](https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md).

## Representative tools

Full list: [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md).

| Category | Tools |
|---|---|
| Start here | `shop_overview`, `get_shop`, `setup_diagnosis`, `recommend_tools` |
| Items & stock | `list_items`, `get_item`, `low_stock_items`, `stocktake_sheet`, `export_catalog` |
| Orders & shipping | `search_orders`, `get_order`, `picking_list`, `fulfillment_aging` |
| Sales & analytics | `sales_summary`, `best_sellers`, `shop_insights`, `customer_insights`, `sales_report` |
| Checks | `item_health_check`, `price_outliers`, `uncategorized_items`, `duplicate_items` |
| Notifications & multi-shop | `notify_low_stock`, `notify_undispatched`, `notify_daily_sales`, `multi_shop_summary` |
| Writes (opt-in) | `create_item_draft`, `import_item_csv_drafts`, `update_stock`, `adjust_stock`, `update_item` |
| Dangerous (disabled by default) | `delete_item`, `set_item_visibility`, `dispatch_order`, `cancel_order`, and 8 more |

## Notifications, multi-shop, scheduled reports

- **Slack/Discord**: set `BASE_MCP_WEBHOOK_URL` to an incoming-webhook URL for stock, unshipped, and sales alerts. Preview-first by default; no customer data in messages.
- **Multi-shop**: list shop aliases in `BASE_MCP_SHOPS` with per-shop token variables for cross-shop rollups via `multi_shop_summary`. Shop-profile switching requires confirmation.
- **Scheduled reports**: the bundled `scripts/daily-report.mjs` sends sales/unshipped/low-stock digests from cron or GitHub Actions. See [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md).

## FAQ

### Do I need to code?
No. Issue a token, paste one config block, then talk to the AI in Japanese.

### Can the AI delete or publish items on its own?
No. Deletion, visibility changes, dispatch, and cancellation are disabled by default; even when enabled they require confirmation and exact target-ID re-entry. All writes need both the opt-in variable and per-call confirmation.

### Does customer data reach the AI?
Masked by default. It is shown only when you allow it by environment variable and explicitly request it, e.g. for shipping work. `--mask-pii` masks all output for screen sharing.

### Where is my token stored?
Only in your PC's config file. The server runs locally and never sends the token anywhere else. Never commit it to code or a repository.

### Which AI clients work?
Any MCP client. Config generation covers Claude Desktop, Cursor, VS Code, Codex, Gemini CLI, Cline, and Windsurf.

### Something is not working. Now what?
Run `npx -y base-mcp-jp --doctor`, or ask the AI to run a setup diagnosis. It reports token presence, connectivity, likely scope gaps, and the next step.

### What does it cost?
This tool is free (MIT). The BASE API v2 (beta) is currently free with no prior review. Your AI client's own fees apply separately.

## For developers

```bash
npm install
npm test          # mock tests, never calls the real API
npm run build
node scripts/check-docs.mjs   # version/tool-count consistency check
node dist/index.js --version
```

- API coverage: [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) (37 of 37 endpoints)
- Setup guide: [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md)
- Recipes: [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md)

## License

MIT
