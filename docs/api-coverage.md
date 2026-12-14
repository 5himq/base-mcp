# BASE API v2 全37エンドポイント対応表

公式リファレンス（[BASE API v2 リファレンス](https://apiv2.thebase.com/docs/reference/)）の全37件に対する本MCPの対応状況です。現行版でも37件中37件を実装しています。公式側の増減は `node scripts/check-api-spec.mjs`（公式リファレンスを取得して差分を報告。週次CIでも実行）で確認でき、差分が出たら実装と本表を更新します。週次CIで失敗した場合は、CIが失敗通知用のIssueを起票または既存の通知Issueへ追記します（検出範囲はメソッド／パスの増減のみで、パラメータ・レスポンス項目・スコープの変更はこの確認では検出できません）。取得先の差し替え（環境変数 `BASE_API_REFERENCE_URL`、検証用）は公式ホスト（ポートなし／443のみ）とlocalhost／127.0.0.1だけを許可し、それ以外は取得せずエラー終了します。空文字・空白だけを設定した場合も未設定扱いにせずエラー終了します（公式リファレンスを使う場合は環境変数自体を外してください）。エンドポイントはBASE API側の入口の数で、本MCPのツール数とは別です。APIにない集計・点検・計画はローカル計算のツールとして追加しています。見出し中の「v0.0.5で追加」「v0.0.6で追加」は追加された版数の履歴表記で、現行版でも全て実装済みです（旧版だけの表ではありません）。

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）の仕様は予告なく変わる場合があるため、重要な操作の前後には管理画面でも状態を確認してください。

v0.0.6で全37件を実装しました。危険操作12件は既定で全て無効で、`BASE_MCP_ENABLE_WRITE=1`（書き込み有効化）＋グループ別フラグ＋confirm＋対象ID一致確認が必須です（グループ別フラグだけでは実行されません）（設計: [design-dangerous-ops.md](design-dangerous-ops.md)）。全ツールの説明は [tools.md](tools.md)、導入手順は [setup-guide.md](setup-guide.md) を参照してください。

## 実装済み（読み取り）
- `GET /api/user` → `get_shop`
- `GET /api/items` → `list_items`
- `GET /api/items/{id}` → `get_item`
- `GET /api/items/{id}/variations` → `list_item_variations`
- `GET /api/items/{id}/images` → `list_item_images`
- `GET /api/item_categories` → `list_categories`
- `GET /api/item_categories/{id}` → `get_category`
- `POST /api/orders/search` → `search_orders`（マスキング既定）
- `GET /api/orders/{unique_key}` → `get_order`（マスキング既定）
- `GET /api/delivery_companies` → `list_delivery_companies`

## 実装済み（安全な書き込み：BASE_MCP_ENABLE_WRITE=1＋confirm=true必須。プロファイル定義時はconfirm_profileの明示一致も必須）
- `POST /api/items` → `create_item_draft`（非公開固定）
- `POST /api/items/{id}` → `update_item`
- `PUT /api/items/{id}/stock` → `update_stock`
- `POST /api/item_categories` → `create_category`
- `PUT /api/orders/{unique_key}/shop_memo` → `set_shop_memo`

## 実装済み（安全な書き込み・v0.0.5で追加、履歴表記）
上の群と同じく `BASE_MCP_ENABLE_WRITE=1`＋`confirm: true` が必須で、省略時はプレビューだけを返します（プロファイル定義時は `confirm_profile` の明示一致も必須）。
- `POST /api/items/{id}/variations` → `add_variation`
- `POST /api/items/{id}/variations/{variation_id}` → `update_variation`
- `PUT /api/items/{id}/variations` → `reorder_variations`
- `POST /api/files` → `create_upload_url`（用途item_image固定）
- `POST /api/items/{id}/images` → `add_item_image`
- `PUT /api/items/{id}/images` → `reorder_item_images`
- `POST /api/item_categories/{id}` → `update_category`
- `PUT /api/item_categories/{id}/items/{item_id}` → `add_item_to_category`
- `PUT /api/items/{id}/list_order` → `reorder_item`
- `PUT /api/item_categories/{id}/list_order` → `reorder_category`

## 実装済み（危険操作・v0.0.6で追加、履歴表記、既定は全て無効）
実行には `BASE_MCP_ENABLE_WRITE=1` とグループ別フラグ、`confirm: true`、
`confirm_target_id` への対象IDの正確な再入力が必要です。省略時は現在状態と
影響のプレビューだけ返します。監査ログは危険操作12件のみで、時刻・ツール・グループ・対象ID・結果・プロファイル名を記録します（個人情報・トークンなし。既定は標準エラー出力、`BASE_MCP_AUDIT_LOG` 設定時だけファイル。通常の書き込みは対象外）。

- `DELETE /api/items/{id}` → `delete_item`（削除系、取り消し不可）
- `DELETE /api/item_categories/{id}` → `delete_category`（削除系、取り消し不可）
- `DELETE /api/items/{id}/variations/{variation_id}` → `delete_variation`（削除系、取り消し不可）
- `DELETE /api/items/{id}/images/{image_id}` → `delete_item_image`（削除系、取り消し不可）
- `DELETE /api/item_categories/{id}/items/{item_id}` → `remove_item_from_category`（削除系、再追加で復元可）
- `PUT /api/items/{id}/visibility` → `set_item_visibility`（公開切替、再切替で復元可）
- `POST /api/orders/{unique_key}/dispatch` → `dispatch_order`（発送、購入者へメール・決済確定、取り消し不可）
- `POST /api/orders/{unique_key}/cancel` → `cancel_order`（キャンセル、決済キャンセル・通知メール、取り消し不可）
- `PUT /api/orders/{unique_key}` → `update_order_amounts`（個人情報更新系、金額変更メール・決済金額変更）
- `PUT /api/orders/{unique_key}/customer` → `update_order_customer_email`（個人情報更新系、マスキング維持）
- `PUT /api/orders/{unique_key}/shipping` → `update_order_shipping_address`（個人情報更新系、マスキング維持）
- `PUT /api/orders/{unique_key}/delivery` → `update_order_delivery_datetime`（個人情報更新系）

実装済みは全37件中37件です。上の対応はエンドポイントごとに代表ツールを1件示したもので、同じエンドポイントを使うツールは他にもあります（例: 在庫更新系・一括系・複製系は既存の商品系エンドポイントを再利用します）。全ツールの一覧は [tools.md](tools.md) を参照してください。

## ローカル計算（APIにない空白）

以下は代表例です。138ツール全件は [tools.md](tools.md) を参照してください。設計は [design-dangerous-ops.md](design-dangerous-ops.md)。
`sales_summary` / `shop_insights` / `best_sellers` / `category_insights` / `campaign_report` /
`seasonal_forecast` / `sales_report` / `customer_insights` / `multi_shop_summary` /
`suggest_item_copy` / `suggest_price` / `competitor_price_check` / 通知3種 / 一括系（`bulk_update_stock`・`bulk_create_item_drafts`・`bulk_add_item_images`・`bulk_price_adjust_preview`）

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
