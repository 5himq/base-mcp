# base-mcp-jp — Run your BASE shop by talking to an AI

**v0.0.40 · 138 tools + 8 prompts + 3 resources + 1 template · published on npm · free (MIT)**

Opening the admin screen, counting unshipped orders, eyeballing stock, adding up sales on a calculator — this tool replaces that routine with one sentence to an AI.

> "What are this month's sales? Any unshipped orders? Which items are running low?"
>
> Ask, and you get an answer. No programming required.

An MCP (Model Context Protocol) server that lets you run a shop on BASE, the Japanese online-store platform, by talking to Claude Desktop, Cursor, or another AI assistant in Japanese. Three things make it worth using:

1. **The full official API, and then some**: all 37 official BASE API endpoints are implemented, plus the operational work the API does not cover — sales aggregation, unshipped-order aging, product-page health checks, reorder candidates, price estimates — computed locally, for 138 tools in total. One `shop_overview` call returns your shop, low stock, unshipped orders, and recent sales together.
2. **Safe by default**: read-only out of the box, customer names/addresses/phone numbers/emails masked, and deletion, visibility toggles, dispatch, and cancellation disabled until you explicitly enable them — and even then they require confirmation plus exact re-entry of the target ID. The biggest worry, "will the AI delete or publish something on its own?", is answered by the defaults.
3. **Light to start**: you need Node.js 20 or later and a Personal Access Token issued without review. No OAuth app application; paste one config block and you are running in minutes. The token stays on your PC and is never handed to a third-party cloud. A mock mode lets you try it with no token at all.

It is built for everyone from doujin and creator shops to multi-shop operations: pre-event stock checks, never missing a shipment, best sellers vs. dead stock, announcement drafts — replace the many admin screens with a conversation.

> **Unofficial tool.** Not affiliated with BASE, Inc. Uses the BASE API v2 (beta), whose specification may change without notice. Most BASE shops are in Japan, so tool descriptions and error guidance are Japanese-first; this page is the English overview.
> Japanese: [README.md](https://github.com/5himq/base-mcp-jp/blob/main/README.md)

## Hand this to an AI (copy and paste)

To have an AI help you set this up, paste the following to it as-is. It will read the entry file (llms.txt) for the procedure and the safety design.

```text
Read the following llms.txt and help me set up base-mcp-jp.
https://5himq.github.io/base-mcp-jp/llms.txt
Do not ask me for the token value. I will issue it and put it in the config file myself.
I want to start read-only (--readonly).
```

| Purpose | Link |
|---|---|
| AI entry point (llms.txt) | https://5himq.github.io/base-mcp-jp/llms.txt |
| Project page (GitHub Pages) | https://5himq.github.io/base-mcp-jp/ |
| npm (install via `npx -y base-mcp-jp`) | https://www.npmjs.com/package/base-mcp-jp |
| GitHub repository | https://github.com/5himq/base-mcp-jp |
| Full tool list | [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) (Japanese) |
| Setup guide (Q&A format) | [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) (Japanese) |
| Questions and bug reports | https://github.com/5himq/base-mcp-jp/issues |

## Contents

- [What it can do](#what-it-can-do)
- [Try it first (no token)](#try-it-first-no-token)
- [Setup (a few minutes)](#setup-a-few-minutes)
- [Things to ask](#things-to-ask)
- [Safety design](#safety-design)
- [Representative tools](#representative-tools)
- [Notifications, multi-shop, scheduled reports](#notifications-multi-shop-scheduled-reports)
- [FAQ](#faq)
- [Documentation](#documentation)
- [For developers](#for-developers)
- [Verification limits](#verification-limits)
- [License](#license)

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
| Plan ahead | Pace needed to hit a sales goal, shipping completion forecast, free-shipping threshold, staged markdowns |
| Keep records and diffs | Catalog export with diff preview, stocktake sheets, SHA-256 integrity manifest |

All 37 official API endpoints are implemented, plus local analytics, checks, and planning tools the API does not provide.
**The full categorized list of all 138 tools is in [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md)** (Japanese). You do not need to memorize tool names — the AI picks from the descriptions, and `recommend_tools` suggests candidates from a plain-language request. Eight ready-made prompts and read-only shop-state resources (3 resources + 1 template) are registered as well.

## Try it first (no token)

Before connecting a real shop, you can get a feel for it:

```bash
npx -y base-mcp-jp --mock      # fictional-data mock mode, never calls the real API
npx -y base-mcp-jp --doctor    # diagnose your setup (never prints the token value)
npx -y base-mcp-jp --print-config=cursor   # generate a config block
```

`--print-config` covers claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic, and the generated config is read-only (`--readonly`).

## Setup (a few minutes)

You need **Node.js 20 or later** and a BASE Personal Access Token. No OAuth app review.

1. Issue a Personal Access Token at [BASE Developers](https://developers.thebase.com). Minimum scopes `user.read` / `items.read` / `orders.read` are recommended (scopes cannot be changed after issue).
2. Paste this into your AI client's config (Claude Desktop: `claude_desktop_config.json`, Cursor: `.cursor/mcp.json`).

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp", "--readonly"],
      "env": { "BASE_ACCESS_TOKEN": "your-token-here" }
    }
  }
}
```

3. Restart the AI and ask it to check your shop information. If something is off, ask for a setup diagnosis (`setup_diagnosis`): it classifies the failure and suggests the next step without ever showing the token value or personal data.

The config above starts read-only (`--readonly`), as does `--print-config` output. Remove `--readonly` only when you need writes; writes still require the opt-in variable plus per-call confirmation.

To try it without a token, run `npx -y base-mcp-jp --mock` for a fictional-data mock mode that never calls the real API.
Generate a config with `npx -y base-mcp-jp --print-config=cursor` (claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic), and diagnose problems with `npx -y base-mcp-jp --doctor` (never prints the token value).

### Choosing scopes

Token scopes cannot be changed after issue; if they fall short you issue a new token. Starting minimal is safest.

| Goal | Scopes needed |
|---|---|
| Shop, items, orders, sales, analytics (read-only) | `user.read` / `items.read` / `orders.read` |
| Create item drafts | above + `items.create` |
| Edit stock/items/variations/images/categories, upload images | above + `items.update` / `item_categories.write` / `files.write` |
| Update order memos | above + `orders.update` |
| Delete, visibility toggle, dispatch, cancel, order personal-data updates (dangerous) | above + `items.delete` / `items.publish` / `orders.dispatch` / `orders.cancel`, etc. |

When in doubt, start with the three read scopes and reissue with write scopes when you actually need them. Note that scopes (token permissions) and the environment-variable flags (this tool's safety devices) are separate: writes require **both**. See [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) (Japanese) for troubleshooting.

Never put the token in code, a Git repository, or a chat. If it leaks, revoke it immediately and issue a new one.

## Things to ask

- "Summarize the current state of my shop."
- "Show this month's sales and unshipped orders, oldest first."
- "List items with 5 or fewer in stock — I need to restock before an event."
- "Top 10 best sellers, and published items that have not sold recently."
- "Which product pages are missing descriptions or images, worst first?"
- "Draft a product description using only these facts."
- "Suggest prices for a 500-yen cost at a 30% target margin."
- "Notify Slack about unshipped orders — show me the message first."

A few more, by situation:

- **Morning check**: "Any unshipped orders older than 3 days? Make me a dispatch checklist too."
- **Before an event**: "List items from lowest stock up, and export a stocktake sheet (CSV)."
- **Month end**: "Build this month's sales report in Markdown, with daily trend and payment-method breakdown."
- **Registering items**: "Validate this CSV and, if it is clean, register it as non-public drafts. Do not publish."
- **Pricing**: "Price candidates that keep a 30% margin including shipping, plus a free-shipping threshold candidate."
- **Health check**: "Find published items with zero stock and items whose price looks like a digit typo."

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

The 138 tools break down as: connection 9, item/stock viewing 12, order/shipping viewing 11, sales/customer analytics 10, analysis/checks 36, planning/estimates 19, notifications 3, writes 22, copy/price help 4, dangerous operations 12. The count is large because local analytics, checks, and planning sit on top of the 37 official API endpoints; daily use is the roughly 35 representative tools below. Full list: [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md).

If 138 tools make selection harder for your AI client, narrow the exposed set with a business profile (counts include 8 common tools): `all` 138 (default), `catalog` 66, `orders` 30, `analytics` 58, `marketing` 15. Add e.g. `--profile=orders` to the args, or set `BASE_MCP_TOOL_PROFILE`. Profiles combine with `--readonly`.

| Profile | Tools | Fits |
|---|---:|---|
| `all` (default) | 138 | Everything in one config |
| `catalog` | 66 | Item registration, stock, categories |
| `orders` | 30 | Order checks and shipping |
| `analytics` | 58 | Sales, stock, and customer analysis |
| `marketing` | 15 | Announcements, descriptions, pricing |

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

- **Slack/Discord**: set `BASE_MCP_WEBHOOK_URL` to an incoming-webhook URL for stock, unshipped, and sales alerts. Preview-first by default; no customer data in messages. Actually sending requires confirmation plus `dry_run: false`.
- **Multi-shop**: list shop aliases in `BASE_MCP_SHOPS` with per-shop token variables for cross-shop rollups via `multi_shop_summary`. Shop-profile switching requires confirmation, and the target shop is fixed when a call starts, so a mid-call switch cannot write to the wrong shop.
- **Scheduled reports**: the bundled `scripts/daily-report.mjs` sends sales/unshipped/low-stock digests from cron or GitHub Actions. See [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md).
- **Working with other MCP servers**: recipes for handing monthly sales to accounting tools or gathering product-display check material are in [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) (Japanese).

## FAQ

### Do I need to code?
No. Issue a token, paste one config block, then talk to the AI in Japanese. You can even hand the setup itself to an AI using the copy-and-paste block at the top — only entering the token is yours to do.

### Can the AI delete or publish items on its own?
No. Deletion, visibility changes, dispatch, and cancellation are disabled by default; even when enabled they require confirmation and exact target-ID re-entry. All writes need both the opt-in variable and per-call confirmation.

### Does customer data reach the AI?
Masked by default. It is shown only when you allow it by environment variable and explicitly request it, e.g. for shipping work. `--mask-pii` masks all output for screen sharing.

### Where is my token stored?
Only in your PC's config file. The server runs locally and never sends the token anywhere else. Never commit it to code or a repository.

### Does it work for doujin and creator shops?
Yes. Pre-event stock checks, unshipped-order safety nets, and announcement drafts are exactly what it was built for.

### Which AI clients work?
Any MCP client. Config generation covers Claude Desktop, Cursor, VS Code, Codex, Gemini CLI, Cline, and Windsurf.

### Something is not working. Now what?
`npx -y base-mcp-jp --doctor` only checks environment variables in that terminal (no network check; it does not read your MCP client config). For connectivity and scope checks, ask the AI to run a setup diagnosis (setup_diagnosis) after startup. Still stuck? Open an [issue](https://github.com/5himq/base-mcp-jp/issues) — without the token value.

### What does it cost?
This tool is free (MIT). The BASE API v2 (beta) is currently free with no prior review. Your AI client's own fees apply separately.

### With 138 tools, won't the AI pick the wrong one?
Tool descriptions are written concretely in Japanese so the AI can choose, and `recommend_tools` helps when it is unsure. If it still feels like too many, narrow the set with a business profile such as `--profile=orders`.

### How do I start using writes?
You need both write scopes on the token and `BASE_MCP_ENABLE_WRITE=1`, plus `confirm: true` on each call; without confirmation you only get a preview. Preview first, then execute — that is the safe flow.

## Documentation

| Document | Contents |
|---|---|
| [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) | All 138 tools, categorized (Japanese) |
| [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) | Setup guide in Q&A form, diagnosis troubleshooting (Japanese) |
| [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) | Official API coverage, 37 of 37 endpoints (Japanese) |
| [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) | Dangerous-operation design and safety gates (Japanese) |
| [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) | Recipes for accounting/legal/notification MCP integration (Japanese) |
| [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) | Scheduled reports via cron / GitHub Actions (Japanese) |
| [SECURITY.md](https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md) | Security policy |
| [CHANGELOG.md](https://github.com/5himq/base-mcp-jp/blob/main/CHANGELOG.md) | Changelog |
| [llms.txt](https://5himq.github.io/base-mcp-jp/llms.txt) | Entry file to hand to an AI |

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
- Contributing: [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md)

## Verification limits

- Tests are mock-based. Real-API verification covers 8 read endpoints (connection and response shape) against our own test shop with 1 test item, 0 orders, and 0 categories; it does not cover every tool over MCP, nor customer-data masking on real order data.
- Writes and dangerous operations (delete, visibility toggle, dispatch, cancel) have not been executed on a real shop. Dangerous operations are off by default and require target-ID re-entry plus preview, but they are not real-shop verified.
- Start with a read-scope token plus `--readonly`. The token is stored in plaintext in your client config; never share or commit that file.

## License

MIT
