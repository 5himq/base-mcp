# Changelog

## 0.3.0 (2026-12-12)
- `notify_undispatched`（未発送アラート通知）・`notify_daily_sales`（売上レポート通知）を追加。通知系は dry_run 対応、個人情報を含めない
- `multi_shop_summary`（多店舗横断集計）を追加
- `suggest_item_copy`（商品説明・SEOタイトル補助）・`suggest_price`（価格提案）を追加
- `customer_insights`（リピーター分析、ハッシュ化IDのみ）を追加
- MCP Promptsに `undispatched_check` / `pricing_help` / `copy_help` を追加（計6件）
- SEO記事下書きと比較ページを docs/articles/ に追加

## 0.2.0 (2026-12-12)
- `shop_insights`（分析・改善提案）を追加
- `create_item_draft`（非公開固定・二段階確認）を追加
- `compact` 軽量出力（トークン節約）とJSON出力の圧縮
- MCP Promptsに `shop_improvement` を追加
- npm / MCPレジストリ公開準備（server.json、mcpName、公開チェックリスト）
- Pages canonicalを `https://5himq.github.io/base-mcp/` へ更新

## 0.1.0 (2026-12-12)
- 初版。読み取り専用7ツール、売上集計、在庫僅少抽出、マスキング既定
