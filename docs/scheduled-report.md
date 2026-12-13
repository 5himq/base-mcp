# 定期レポート（cron / GitHub Actions）

`scripts/daily-report.mjs` は売上・未発送・在庫僅少を集計し、標準出力と任意でSlack/Discord Webhookへ通知します。個人情報は含みません。

```bash
BASE_ACCESS_TOKEN=... BASE_MCP_WEBHOOK_URL=... node scripts/daily-report.mjs --days 7
node scripts/daily-report.mjs --dry-run   # トークンなしで見本表示
```

## cron例（毎日9時）
```cron
0 9 * * * cd /path/to/base-mcp-jp && BASE_ACCESS_TOKEN=... BASE_MCP_WEBHOOK_URL=... /usr/bin/node scripts/daily-report.mjs --days 1
```
トークンは環境変数やシークレット管理で渡し、crontabやリポジトリへ直書きしないでください。

## GitHub Actions例
`docs/examples/github-actions-daily-report.yml` を参照。Secretsに `BASE_ACCESS_TOKEN` と `BASE_MCP_WEBHOOK_URL` を登録します。
