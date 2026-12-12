# BASE API v2 全37エンドポイント対応表

公式リファレンス（https://apiv2.thebase.com/docs/reference/）の全37件に対する本MCPの対応状況です。
危険操作は意図的に未公開とし、明示有効化＋二段階確認の設計が固まるまで実装しません。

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

実装済みは全37件中25件です。残り12件は下記の意図的未公開のみです。

## 意図的に未公開（危険・不可逆・個人情報）
- 商品削除、公開切替、カテゴリ削除、種類削除、画像削除
- 注文キャンセル（返金・取消不可）、注文発送（購入者へメール送信）
- 注文内容/メール/配送先/配送希望日時の更新（個人情報を扱う）

## ローカル計算（APIにない空白）
`sales_summary` / `shop_insights` / `best_sellers` / `category_insights` / `campaign_report` /
`seasonal_forecast` / `sales_report` / `customer_insights` / `multi_shop_summary` /
`suggest_item_copy` / `suggest_price` / `competitor_price_check` / 通知3種 / 一括2種（`bulk_update_stock`・`bulk_create_item_drafts`）
