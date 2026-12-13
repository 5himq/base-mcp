# BASE API v2 全37エンドポイント対応表

公式リファレンス（https://apiv2.thebase.com/docs/reference/）の全37件に対する本MCPの対応状況です。
v0.6.0で全37件を実装しました。危険操作12件は既定で全て無効で、グループ別フラグ＋confirm＋対象ID一致確認が必須です（設計: design-dangerous-ops.md）。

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

## 実装済み（安全な書き込み：BASE_MCP_ENABLE_WRITE=1＋confirm=true必須）
- `POST /api/items` → `create_item_draft`（非公開固定）
- `POST /api/items/{id}` → `update_item`
- `PUT /api/items/{id}/stock` → `update_stock`
- `POST /api/item_categories` → `create_category`
- `PUT /api/orders/{unique_key}/shop_memo` → `set_shop_memo`

## 実装済み（安全な書き込み・v0.5.0追加）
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

## 実装済み（危険操作・v0.6.0追加、既定は全て無効）
実行には `BASE_MCP_ENABLE_WRITE=1` とグループ別フラグ、`confirm: true`、
`confirm_target_id` への対象IDの正確な再入力が必要です。省略時は現在状態と
影響のプレビューだけ返します。監査ログには時刻・ツール・対象IDのみ記録します。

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

実装済みは全37件中37件です。

## ローカル計算（APIにない空白）
`sales_summary` / `shop_insights` / `best_sellers` / `category_insights` / `campaign_report` /
`seasonal_forecast` / `sales_report` / `customer_insights` / `multi_shop_summary` /
`suggest_item_copy` / `suggest_price` / `competitor_price_check` / 通知3種 / 一括2種（`bulk_update_stock`・`bulk_create_item_drafts`）
