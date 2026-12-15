# base-mcp-jp — Manage your BASE shop by talking to an AI

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-5himq-base-mcp-jp-84508e58/badge.svg)](https://www.tensorblock.co/mcp/servers/github-5himq-base-mcp-jp-84508e58)

[![npm](https://img.shields.io/npm/v/base-mcp-jp)](https://www.npmjs.com/package/base-mcp-jp)
[![CI](https://github.com/5himq/base-mcp-jp/actions/workflows/ci.yml/badge.svg)](https://github.com/5himq/base-mcp-jp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

**v0.0.75 · 138 tools + up to 8 prompts + up to 3 resources + 1 template · published on npm · free (MIT)**

Opening the admin screen, counting unshipped orders, eyeballing stock, adding up sales on a calculator — this tool replaces that routine with one sentence to an AI.

> "What are this month's sales? Any unshipped orders? Which items are running low?"
>
> Ask, and you get an answer. You do not write code, but you do need Node.js 20 or later, editing a config file, and issuing and entering a Personal Access Token.

An MCP (Model Context Protocol) server that lets you manage a shop on BASE, the Japanese online-store platform, through **any AI assistant that supports MCP**. Tool descriptions and guidance are Japanese-first, so you can ask your AI in English, but expect some Japanese in tool results and setup guidance. Three things make it worth using:

1. **The full official API, and then some**: all 37 official BASE API endpoints are implemented, plus the operational work the API does not cover — sales aggregation, unshipped-order aging, product-page health checks, reorder candidates, price estimates — computed locally, for 138 tools in total. One `shop_overview` call returns your shop, low stock, unshipped orders, and recent sales together.
2. **Guarded by default**: the recommended `--readonly` configuration does not expose write tools at all; without it, writes still stay off until you explicitly enable them. Customer names, addresses, phone numbers, and emails are masked by default, and deletion, visibility toggles, dispatch, and cancellation are disabled until you explicitly enable them — and even then they require confirmation plus exact re-entry of the target ID. The biggest worry, "will the AI delete or publish something on its own?", is answered by the defaults.
3. **Clear prerequisites**: you need a BASE shop, an AI that supports MCP, Node.js 20 or later, and a Personal Access Token. No OAuth app application is required; generate the config for your client and add it to your existing settings (remove the `_note`, replace the token placeholder, merge rather than overwrite, and back up first; the config format differs by client). This server sends the token only to the BASE API origin (except a localhost mock override for development). It is stored in plaintext in your config file, and client sync or an external execution environment makes that environment its home too. Summaries of shop and order data that the AI reads do go to your chosen AI service, so check that service's data policy too. A mock mode lets you try it with no token at all.

**Verified against the real API.** All 37 official API endpoints are implemented, and 29 of them were confirmed working against a real shop with a live token, including write and delete operations. The remaining 8 are order-related and are honestly marked unverified, since they need a real order to test. It is also listed on the official MCP registry. Details: [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) (Japanese).

**Try it in 30 seconds (no token):** register this in your AI client and ask "how is my shop doing?" to see it work on mock data.

```json
{
  "mcpServers": {
    "base-mcp-jp": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--mock", "--readonly"]
    }
  }
}
```

It is built for everyone from doujin (self-published) and creator shops to multi-shop operations: pre-event stock checks, catching unshipped orders before they slip, best sellers vs. dead stock, announcement drafts — replace the many admin screens with a conversation.

> **Unofficial tool.** It is not made, endorsed, or affiliated with BASE, Inc. It uses the BASE API v2 (beta), whose specification may change without notice. Check important changes in the BASE admin screen as well. Tool descriptions and error guidance are Japanese-first; this page is the English overview.
> Japanese: [README.md](README.md)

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
| npm (install via `npx -y --ignore-scripts base-mcp-jp`) | https://www.npmjs.com/package/base-mcp-jp |
| GitHub repository | https://github.com/5himq/base-mcp-jp |
| Full tool list | [docs/tools.md](docs/tools.md) (Japanese) |
| Setup guide (Q&A format) | [docs/setup-guide.md](docs/setup-guide.md) (Japanese) |
| Questions and bug reports | https://github.com/5himq/base-mcp-jp/issues |
| Support guide | [SUPPORT.md](SUPPORT.md) (Japanese) |

**Distribution status**: npm (`npx -y --ignore-scripts base-mcp-jp`) is the supported install route. A `server.json` for the official MCP registry is included in the repository, but registry listing is still in preparation; install via npm until it is listed. For .mcpb, `manifest.json` and the packaging procedure ([docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md), Japanese) are ready and a real pack with bundle-content verification was confirmed on v0.0.49 (the measured version is stated in [docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md) (Japanese)), but no finished `.mcpb` file is distributed yet and installation into a host app is unverified.

**Documentation link policy**: links to documents bundled in the npm tarball (the full tool list `docs/tools.md`, the setup guide `docs/setup-guide.md`, the documentation index `docs/README.md`, `README.md`, `SUPPORT.md`, `SECURITY.md`, `CHANGELOG.md`, and `LICENSE`) are relative links to the bundled copies, which match the installed version. The full tool list (`docs/tools.md`) and setup guide (`docs/setup-guide.md`) are bundled in the npm tarball, and the bundled copies match the installed version. Links to documents that are not bundled (recipes, scheduled reports, design documents, and similar) point at the GitHub `main` branch (latest), so if you pin a version (e.g. `base-mcp-jp@0.0.75`), those documents may be newer and may describe features or steps your version does not have. Check the version notation in your AI client's config args (`base-mcp-jp@<version>`); unpinned `npx -y --ignore-scripts base-mcp-jp --version` shows the latest release, not your installed version. Then see the [CHANGELOG](CHANGELOG.md) (Japanese) for that version.

## Contents

- [What it can do](#what-it-can-do)
- [Try it first (no token)](#try-it-first-no-token)
- [Setup (prerequisites and steps)](#setup-prerequisites-and-steps)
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
| Catch unshipped orders | Unshipped orders oldest-first, aging, picking list, packing slips |
| Protect inventory | Low-stock and sold-out extraction, reorder candidates, stocktake sheet, slow movers |
| Fix product pages | Detect missing descriptions/images, likely price typos, uncategorized items |
| Know what sells | Best sellers, dead stock, category and campaign analysis, repeat rate |
| Create and edit items | Non-public drafts, CSV bulk import, stock/price/variation/image edits |
| Get notified | Stock, unshipped, and sales alerts to Slack/Discord; multi-shop rollup |
| Draft copy and prices | Product descriptions, SEO titles, SNS posts, price candidates from cost and margin |
| Plan ahead | Pace needed to hit a sales goal, shipping completion forecast, free-shipping threshold, staged markdowns |
| Keep records and diffs | Catalog export with diff preview, stocktake sheets, SHA-256 integrity manifest |

All 37 official API endpoints are implemented, plus local analytics, checks, and planning tools the API does not provide.
**The full categorized list of all 138 tools is in [docs/tools.md](docs/tools.md)** (Japanese). You do not need to memorize tool names — the AI picks from the descriptions, and `recommend_tools` suggests candidates from a plain-language request. Up to eight ready-made prompts and read-only shop-state resources (up to 3 resources + 1 template) are registered as well; business profiles expose fewer (see the profile table).

## Try it first (no token)

Before connecting a real shop, you can try fictional data. Mock mode is still an MCP server, so running it alone in a terminal shows no interface. Register it in your AI client with `--mock` in the arguments instead of a token, then ask the AI about the shop. Remove that registration and restart the client when you are done.

To inspect the configuration shape first, run either command below; both print and exit.

```bash
npx -y --ignore-scripts base-mcp-jp --print-config="<client>"   # replace <client> with your AI client's config target
npx -y --ignore-scripts base-mcp-jp --doctor                # diagnose this terminal's setup (never prints the token)
```

`--doctor` reports an error when no token is set; before a mock trial, that is expected rather than a fault. Config generation uses the `--print-config=<client>` form and the generated config is read-only (`--readonly`). The full list of supported clients and their format differences are in the setup section and FAQ; paste the result as its `_note` directs.

## Setup (prerequisites and steps)

You need a BASE shop, **Node.js 20 or later**, an AI that supports MCP, and a BASE Personal Access Token. No OAuth app application is required. First run `node --version` and confirm it reports 20 or later. Your AI service's own fees and terms still apply.

1. Issue a Personal Access Token at [BASE Developers](https://developers.thebase.com). Minimum scopes `user.read` / `items.read` / `orders.read` are recommended (scopes cannot be changed after issue).
2. Generating the client-specific config is the safest route. Supported targets are claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic, and the format differs by client (codex: a TOML string; vscode: a `servers` key; the rest: an `mcpServers` key). For example, run `npx -y --ignore-scripts base-mcp-jp --print-config=claude-desktop` or `--print-config=cursor`, then follow its `_note`. On Windows, prefer the generated form (`cmd /c npx ...`). If you already have MCP settings, back up the file and add only the `base` entry instead of replacing the whole file. The block below is a manual example (Claude Desktop: `claude_desktop_config.json`, Cursor: `.cursor/mcp.json`).

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--readonly"],
      "env": { "BASE_ACCESS_TOKEN": "your-token-here" }
    }
  }
}
```

3. Restart the AI and ask it to check your shop information. If something is off, ask for a setup diagnosis (`setup_diagnosis`): it classifies the failure and suggests the next step without ever showing the token value or personal data.

The `npx -y --ignore-scripts` form fetches and starts the package without running dependency install scripts (none are needed to start this package); `--print-config` output and the scheduled-report commands use the same form.The config above starts read-only (`--readonly`), as does `--print-config` output. Remove `--readonly` only when you need writes; writes still require the opt-in variable plus per-call confirmation.

**Version pinning**: `npx -y --ignore-scripts base-mcp-jp` without a version fetches the latest npm release on every start. That keeps you current automatically, but an unplanned update can also change behavior. To pin a version, use args such as `["-y", "--ignore-scripts", "base-mcp-jp@0.0.75", "--readonly"]` (`--print-config` output is unpinned, so edit it after generating). When pinned, bump the version by hand to update. Pinning fixes this package's version only; its dependencies are resolved at install time within the semver ranges in `package.json` (the lockfile is not bundled in the tarball). The GitHub Actions scheduled-report example is pinned by default so unattended runs do not change behavior. Check the version in use from the version notation in your config args (`base-mcp-jp@<version>`); unpinned `npx -y --ignore-scripts base-mcp-jp --version` only shows the latest release. To verify the executable itself, run it pinned to the configured version: `npx -y --ignore-scripts base-mcp-jp@<configured-version> --version`.

### Choosing scopes

Token scopes cannot be changed after issue; if they fall short you issue a new token. Starting minimal is safest.

Each row lists only the scopes that operation needs (rows do not accumulate). Most read tools also need the matching `items.read` / `orders.read`; see each tool description for the exact combination.

| Goal | Scopes needed |
|---|---|
| Shop, items, orders, sales, analytics (read-only) | `user.read` / `items.read` / `orders.read` |
| Create item drafts | `items.create` (cloning also `items.read`) |
| Edit stock/items/variations/images | `items.read` / `items.update` |
| Create/edit categories | `items.read` / `item_categories.write` |
| Assign items to categories | `items.read` / `items.update` |
| Issue an image upload URL | `files.write` (issuing only; this tool does not send the file itself; bulk add also needs `items.read` / `items.update`) |
| Update order memo | `orders.read` / `orders.update` |
| Update order amounts/email/address/delivery time (dangerous) | `orders.read` / `orders.update` |
| Delete an item (dangerous) | `items.read` / `items.delete` |
| Delete a category (dangerous) | `items.read` / `item_categories.write` |
| Delete a variation/image, remove item from category (dangerous) | `items.read` / `items.update` |
| Visibility toggle (dangerous) | `items.read` / `items.publish` |
| Dispatch (dangerous) | `orders.read` / `orders.dispatch` |
| Cancel (dangerous) | `orders.read` / `orders.cancel` |

When in doubt, start with the three read scopes and reissue with write scopes when you actually need them. Note that scopes (token permissions) and the environment-variable flags (this tool's safety devices) are separate: writes require **both**. See [docs/setup-guide.md](docs/setup-guide.md) (Japanese) for troubleshooting.

Never put the token in code, a Git repository, or a chat. If it leaks, revoke it immediately and issue a new one.

## Things to ask

You can copy these as-is, except the notification and item-registration/editing examples: under the recommended `--readonly` setup those tools are not registered at all, so remove `--readonly` from the config args first (writes still need the opt-in variable plus confirmation; notifications need confirmation plus `dry_run: false`).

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

- **Writes off by default (read-only setup recommended)**: writes that change BASE data require the `BASE_MCP_ENABLE_WRITE=1` environment variable plus `confirm: true` on each call. Missing either returns a preview of the current state and impact only. Three exceptions do not need the write opt-in flag: notification sending (`notify_*`, needs `confirm: true` plus `dry_run: false`), shop-profile switching (`switch_shop_profile`, confirmation required, does not change BASE data), and cache clearing (`clear_cache`, no confirmation, does not change BASE data). With `--readonly`, none of the write tools, notification tools, the profile-switch tool, or the cache-clearing tool are registered at all; read-only tools only.
- **Dangerous operations disabled by default**: deletion, visibility toggle, dispatch, cancellation, and personal-data updates (12 tools) require `BASE_MCP_ENABLE_WRITE=1` (the write opt-in) plus a per-group flag, confirmation, and exact re-entry of the target ID; a per-group flag alone does not enable them. Executions are audit-logged (the 12 dangerous operations only: time, tool, group, target ID, result, and profile name; no personal data or token. stderr by default; a file with sequence numbers and a hash chain only when `BASE_MCP_AUDIT_LOG` is set. Ordinary writes are not audited). The hash chain detects tampering; it does not make the log immutable. Replacing the whole file together with its tail anchor cannot be detected, so keep the audit file backed up separately. Setting `BASE_MCP_AUDIT_HMAC_KEY` (16 or more characters) makes each row hash an HMAC-SHA256, so the chain cannot be recomputed without the key; verification needs the same key.
- **Customer data masked by default**: names, addresses, phone numbers, and emails are masked unless you both allow it by environment variable and explicitly request it. Customer analytics use hashed IDs only.
- **Token goes only to the BASE API**: with normal local stdio execution, this server sends the token only to the BASE API origin (except a localhost mock override) and never puts it in logs, errors, or results. Storage is separate: the config file is plaintext, and client sync or an external execution environment makes that environment its home too. Summaries the AI reads do go to your AI service; enabled notifications go to the destination you configure; and a scheduled report run elsewhere stores its token in that environment.
- **In-person confirmation for dangerous operations (supporting clients only)**: when the AI client supports confirmation dialogs (Elicitation), dangerous operations ask you personally to re-enter the target ID and tick an acknowledgement right before execution. On clients without that support no dialog appears and the target-ID re-entry (`confirm_target_id`) match is the gate. If the dialog misbehaves, `BASE_MCP_DISABLE_ELICITATION=1` disables it (target-ID re-entry still applies).
- **No double execution**: writes are never auto-retried; a failure whose outcome is unknown is reported as such, so you check state before resending (errors that clearly did not execute say so). Item creation is always a non-public draft.
- **Guards and profiles**: protected item IDs (`BASE_MCP_PROTECTED_ITEM_IDS`) and protected category IDs (`BASE_MCP_PROTECTED_CATEGORY_IDS`), an optional per-session write cap (only when `BASE_MCP_MAX_WRITES_PER_SESSION` is set; unset means no cap), business profiles (`--profile=catalog|orders|analytics|marketing`), and a read-only mode (`--readonly`).
- **Least privilege works**: a read-only-scope token cannot write even if leaked.

See [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) (Japanese) and [SECURITY.md](SECURITY.md) (Japanese).

## Representative tools

The 138 tools break down as: connection 9, item/stock viewing 12, order/shipping viewing 11, sales/customer analytics 10, analysis/checks 36, planning/estimates 19, notifications 3, writes 22, copy/price help 4, dangerous operations 12. The count is large because local analytics, checks, and planning sit on top of the 37 official API endpoints; daily use is the 35 representative tools named in the table below (the dangerous-operations row names 4 plus "8 more", so 43 including those). Full list: [docs/tools.md](docs/tools.md) (Japanese).

If 138 tools make selection harder for your AI client, narrow the exposed set with a business profile (counts include 8 common tools): `all` 138 (default), `catalog` 66, `orders` 30, `analytics` 58, `marketing` 15, `readonly` 100 (read-only tools only). Add e.g. `--profile=orders` to the args, or set `BASE_MCP_TOOL_PROFILE`. Profiles combine with `--readonly`. Prompts and resources are registered only when the tools they rely on are exposed, so their counts also depend on the profile:

| Profile | Tools | With `--readonly` | Prompts | Resources | Fits |
|---|---:|---:|---:|---|---|
| `all` (default) | 138 | 100 | 8 | 3 + 1 template | Everything in one config |
| `catalog` | 66 | 38 | 3 | 3 + 1 template | Item registration, stock, categories |
| `orders` | 30 | 20 | 1 | 1 (`base://shop` only) | Order checks and shipping |
| `analytics` | 58 | 54 | 5 | 1 (`base://shop` only) | Sales, stock, and customer analysis |
| `marketing` | 15 | 13 | 3 | 2 + 1 template | Announcements, descriptions, pricing |
| `readonly` | 100 | 100 | 8 | 3 + 1 template | Read-only tools only; a safe first trial (equivalent to `--readonly`) |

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

- **Slack/Discord**: previewing the message body (`dry_run`, the default) does not need a webhook URL — you can check stock, unshipped, and sales alert bodies with `BASE_MCP_WEBHOOK_URL` unset. A webhook URL is required only for actual sending. Treat that URL as a secret and do not publish or share it. No customer data in messages. Actually sending requires a configured webhook URL plus confirmation and `dry_run: false` (unset or invalid URL means nothing is sent and the call errors). The notification tools are not registered under `--readonly`; remove it to use them.
- **Multi-shop**: list shop aliases in `BASE_MCP_SHOPS` with per-shop tokens in `BASE_MCP_TOKEN_<ALIAS>` for cross-shop rollups via `multi_shop_summary` (available under `--readonly`). Shop-profile switching requires confirmation and is not registered under `--readonly`; the target shop is fixed when a call starts, so a mid-call switch cannot redirect that call, but still confirm the active profile before writing. Three cautions: (1) startup still requires the default token (`BASE_ACCESS_TOKEN`, or a token file) even when multi-shop is configured, except when `default=<per-shop token env>` defines a separate env — otherwise per-shop tokens alone will not start the server; (2) the rollup covers the default-profile shop plus the defined shops, so including the same shop as the default profile double-counts it; (3) aliases are letters, digits, hyphens, and underscores (up to 64 characters), uppercased to form the variable name, so names like `my-shop` and `my_shop` collide and error. You can also define profiles explicitly as `BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"` (this takes precedence and `BASE_MCP_SHOPS` is then ignored). See Q8 of [docs/setup-guide.md](docs/setup-guide.md) (Japanese).
- **Scheduled reports**: the bundled `scripts/daily-report.mjs` (via npm: `npx -y --ignore-scripts --package base-mcp-jp@0.0.75 base-mcp-jp-daily-report`) sends sales/unshipped/low-stock digests from cron or GitHub Actions. It covers only the default-profile shop (the shop defined by `default=<env>` when that is set); there is no multi-shop rollup. See [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) (Japanese).
- **Working with other MCP servers**: recipes for handing monthly sales to accounting tools or gathering product-display check material are in [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) (Japanese).

## FAQ

### Do I need to code?
No code is required, but you do need Node.js 20 or later, an AI that supports MCP, a token, and one config-file edit. After that, talk to the AI in Japanese or English; some tool guidance remains Japanese-first. You can even hand the setup itself to an AI using the copy-and-paste block at the top — only entering the token is yours to do.

### Can the AI delete or publish items on its own?
Not with the default configuration. Deletion, visibility changes, dispatch, and cancellation are disabled by default; even when both `BASE_MCP_ENABLE_WRITE=1` and the per-group flag enable them, they still require confirmation and exact target-ID re-entry. All writes need both the opt-in variable and per-call confirmation. Three exceptions run without the write opt-in flag — notification sending (confirmation plus `dry_run: false`), shop-profile switching (confirmation required), and cache clearing (no confirmation) — but none of them changes item or order data on BASE.

### Does customer data reach the AI?
Masked by default. It is shown only when you allow it by environment variable and explicitly request it, e.g. for shipping work. `--mask-pii` masks all output for screen sharing. Masked shop and order summaries still go to your AI service, so check its data policy.

### Where is my token stored?
In a normal local setup it sits in your MCP client's config file on your PC, stored in plaintext; this server itself does not store it. That is not the whole story: client config sync copies it to the sync destination, and running scheduled reports or other parts in an external execution environment makes that environment's secret store its home. In normal local stdio execution this server sends the token only to the BASE API origin (except a localhost mock override). Never share or publish the config file, and never commit the token to code or a repository.

If you do not want the token itself in the config file, put it in a separate file and point `BASE_ACCESS_TOKEN_FILE` at that path. Resolution order: a non-empty `BASE_ACCESS_TOKEN` wins; the token file is read only when the variable is unset or empty. Keep the file readable only by you (0600) and point to it with an absolute path: a relative path resolves against the working directory at startup and may name a different file than the one you checked in a terminal (`--doctor` warns about relative paths; the same applies to the `BASE_MCP_AUDIT_LOG` audit-log path). `--doctor` also warns when permissions are wider but startup does not refuse, and the permission check is skipped on Windows, so verify the file's access control yourself there. The token file covers the default token only, not per-shop multi-shop tokens.

### Does it work for doujin and creator shops?
Yes. Pre-event stock checks, unshipped-order safety nets, and announcement drafts are exactly what it was built for.

### Which AI assistants work?
Any AI assistant that supports MCP. Config generation covers Claude Desktop, Cursor, VS Code, Codex, Gemini CLI, Cline, and Windsurf (the format differs by client: codex is a TOML string, vscode uses a `servers` key, the rest use `mcpServers`). Clients differ in how many tools they display and whether they support Prompts and Resources; use a business profile if the tool list is too large.

### Something is not working. Now what?
`npx -y --ignore-scripts base-mcp-jp --doctor` only checks environment variables in that terminal (no network check; it does not read your MCP client config). If you pinned a version, the unpinned `--doctor` diagnoses the latest release rather than your pinned one, so run it pinned to the configured version: `npx -y --ignore-scripts base-mcp-jp@<configured-version> --doctor`. For connectivity and scope checks, ask the AI to run a setup diagnosis (setup_diagnosis) after startup. How to read the diagnosis is in Q6 of [docs/setup-guide.md](docs/setup-guide.md) (Japanese). Still stuck? Open an [issue](https://github.com/5himq/base-mcp-jp/issues) — without the token value.

### Can I use the sales totals directly for accounting?
No. Sales aggregation adds order totals by order date in Japan time, excluding cancelled orders. It is an operations check and may not match accounting treatment for payment timing, shipping, discounts, or fees. If a fetch limit is reached, the result says it is partial. Reconcile it with the BASE admin screen and your accounting records before filing or final entry.

### What does it cost?
This tool is free (MIT). Check BASE's official guidance for the current BASE API v2 (beta) fees and token-issuance terms. Your AI client's own fees apply separately.

### With 138 tools, won't the AI pick the wrong one?
Tool descriptions are written concretely in Japanese so the AI can choose, and `recommend_tools` helps when it is unsure. If it still feels like too many, narrow the set with a business profile such as `--profile=orders`.

### How do I start using writes?
You need both write scopes on the token and `BASE_MCP_ENABLE_WRITE=1`, plus `confirm: true` on each call; without confirmation you only get a preview. Preview first, then execute — that is the safe flow.

## Documentation

| Document | Contents |
|---|---|
| [docs/tools.md](docs/tools.md) | All 138 tools, categorized (Japanese) |
| [docs/setup-guide.md](docs/setup-guide.md) | Setup guide in Q&A form, diagnosis troubleshooting (Japanese) |
| [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) | Official API coverage, 37 of 37 endpoints (Japanese) |
| [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) | Dangerous-operation design and safety gates (Japanese) |
| [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) | Recipes for accounting/legal/notification MCP integration (Japanese) |
| [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) | Scheduled reports via cron / GitHub Actions (Japanese) |
| [SECURITY.md](SECURITY.md) | Security policy (Japanese) |
| [CHANGELOG.md](CHANGELOG.md) | Changelog (Japanese) |
| [docs/README.md](docs/README.md) | Documentation index (Japanese) |
| [docs/security-scheduler.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/security-scheduler.md) | Scheduler security design (Japanese) |
| [docs/webhook-receiver.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/webhook-receiver.md) | Webhook receiver for developers (Japanese) |
| [docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md) | .mcpb package and mock mode (Japanese) |
| [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) | Real-shop verification record (scope, date, unverified areas) (Japanese) |
| [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md) | Contributing guide (Japanese) |
| [llms.txt](https://5himq.github.io/base-mcp-jp/llms.txt) | Entry file to hand to an AI (Japanese) |
| [SUPPORT.md](SUPPORT.md) | Support guide (Japanese) |

## For developers

Development and tests need Node.js 22.12+ (22.x), 24.x, or 26+ (23/25 are outside vitest engines; 20+ is enough for use).

```bash
git clone https://github.com/5himq/base-mcp-jp.git
cd base-mcp-jp
npm ci --ignore-scripts            # install dependencies exactly as locked
npm test          # build, then mock tests; never calls the real API
npm run typecheck
npm run check-docs   # version/tool-count/documentation consistency check
npm run build
node dist/index.js --version
node dist/index.js --mock   # fictional data, no token (connect from an MCP client)
```

- API coverage: [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) (Japanese; 37 of 37 endpoints)
- Setup guide: [docs/setup-guide.md](docs/setup-guide.md) (Japanese)
- Recipes: [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) (Japanese)
- Contributing: [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md) (Japanese)

## Verification limits

- Tests are mock-based. Real-API verification, done on 2026-12-14 against our own private test shop (initially 1 test item, 0 orders, and 0 categories), executed 29 of 37 endpoints with a real token and confirmed successful responses for all of them (9 read, 14 safe-write, and 6 dangerous-operation endpoints; writes, deletes, and the visibility toggle targeted only self-created verification entities, which were deleted afterwards to restore the initial state). Order detail was verified only up to the 404 error shape for a nonexistent key, and the other 7 order-write endpoints are not verified because the shop has no orders (see [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) (Japanese)). It does not cover every tool over MCP, nor customer-data masking on real order data.
- Dangerous operations are off by default and require target-ID re-entry plus preview. Order-related dangerous operations such as dispatch and cancel are not verified, because there are no real orders to test against.
- Start with a read-scope token plus `--readonly`. The token is stored in plaintext in your client config; never share or commit that file.

- CI verification covers only the latest Node.js 22.x (development/tests), the development Node floor (the `.nvmrc` value; build, typecheck, and tests), and the latest Node.js 20.x (runtime smoke and tarball installation; not the exact 20.0.0 floor, and not building/testing on Node.js 20) on Ubuntu (Linux). The Windows guidance (the generated `cmd /c npx ...` form and the skipped token-file permission check) follows the generated format and specification; CI verification on real Windows/macOS machines and on Node.js 24/26 has not been done.

## License

MIT. See [LICENSE](LICENSE) for the full text. The software is provided without warranty; the author is not liable for damages arising from its use.
