# Changelog

## 0.6.0 (2026-12-13)
- 残り12エンドポイントを危険操作として実装し、公式全37件中37件に到達（計54ツール＋Prompts8件、テスト58件）
- 危険操作は既定で全て無効。実行にはグループ別フラグ（削除／公開切替／キャンセル・発送／個人情報更新）＋`BASE_MCP_ENABLE_WRITE=1`＋`confirm: true`＋`confirm_target_id` への対象IDの正確な再入力が必須。省略時は現在状態と差分・影響のプレビューだけ返す
- 注文系の入出力は常にマスキングし、監査ログ（時刻・ツール・グループ・対象ID・結果のみ）にも個人情報・伝票番号・コメントを残さない。204応答では再送せず状態確認を案内
- 設計書 `docs/design-dangerous-ops.md` と、限界ループ候補46件の一覧 `docs/limit-loop.md` を追加

## 0.5.0 (2026-12-13)
- 名前を `base-mcp-jp` に全部統一（リポジトリ・Pages・npm・レジストリ名）、SEO参照を新URLへ更新
- 種類・画像・カテゴリ編集を追加：`add_variation`・`update_variation`・`reorder_variations`・`create_upload_url`・`add_item_image`・`reorder_item_images`・`update_category`・`add_item_to_category`・`reorder_item`・`reorder_category`（全て要有効化＋confirm、dry-run既定）
- 一括操作を追加：`bulk_update_stock`（最大50件）・`bulk_create_item_drafts`（最大20件・非公開固定）。成否を個別に返す（計42ツール＋Prompts8件）
- 公式全37エンドポイント中、実装済みは25件に拡大。削除・公開切替・発送・キャンセル・個人情報更新は意図的未公開のまま
- 英語版README（README.en.md）とSEO記事2本（種類・画像管理／一括登録）を追加

## 0.4.0 (2026-12-13)
- 読み取りAPI追加：`get_order`（マスキング既定）・`list_item_images`・`list_item_variations`・`get_category`・`list_delivery_companies`（計30ツール＋Prompts8件）
- 安全な書き込み追加：`update_stock`・`update_item`・`create_category`・`set_shop_memo`（全て要有効化＋confirm、dry-run既定）
- 分析追加：`best_sellers`（売れ筋・死に筋）・`category_insights`・`campaign_report`・`seasonal_forecast`・`sales_report`（Markdown/CSV）・`competitor_price_check`
- 定期レポート `scripts/daily-report.mjs`（cron/GitHub Actions例付き）、デモGIF、活用事例テンプレート、全37エンドポイント対応表 `docs/api-coverage.md`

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
- Pages canonicalを `https://5himq.github.io/base-mcp-jp/` へ更新

## 0.1.0 (2026-12-12)
- 初版。読み取り専用7ツール、売上集計、在庫僅少抽出、マスキング既定
