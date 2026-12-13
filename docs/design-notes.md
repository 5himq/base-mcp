# 設計メモ（書き込み系・今後の拡張）

v0.0.1 は読み取り専用のみ。書き込み系は以下方針で段階実装する。

## 原則

1. **明示有効化**：書き込みツールは環境変数 `BASE_MCP_ENABLE_WRITE=1` のときだけ登録する（既定OFF）。
2. **スコープ分離**：BASE API v2 は削除・公開・発送・キャンセルが個別スコープ
   （`items.delete` / `items.publish` / `orders.dispatch` / `orders.cancel`）に
   分かれている。利用者には必要なスコープだけのトークン発行を案内する。
3. **二段階確認**：破壊的・不可逆な操作（削除、キャンセル、公開切替、発送）は
   `confirm: true` パラメータ必須とし、未指定時は実行内容のプレビューだけ返す
   （dry-run）。発送は購入者へメールが送られるため特に慎重に扱う。
4. **個人情報**：注文更新系（配送先・メール変更）は個人情報を扱うため、
   入力値もログに残さない。

## Phase 2（安全な書き込み）候補

- `create_item_draft`：非公開で商品作成（`POST /api/items`）＋画像アップロード
  （`POST /api/files` → `POST /api/items/{id}/images`）＋カテゴリ付けまで一括。
  イベント前の一括登録ワークフローが本命。
- `update_stock`：在庫設定（`PUT /api/items/{id}/stock`）。
- `update_item`：商品編集（`POST /api/items/{id}`）。
- `create_category` / `update_category`：カテゴリ作成・編集。
- `add_shop_memo`：注文ショップメモ更新（`PUT /api/orders/{unique_key}/shop_memo`）。
- `draft_sns_post`：商品情報から告知文案の材料を返す（投稿自体はしない）。

## Phase 3（危険操作・要確認）候補

- `publish_item`：公開状態切替（`PUT /api/items/{id}/visibility`）。
- `dispatch_order`：発送済み化（`POST /api/orders/{unique_key}/dispatch`、購入者へメール送信）。
- `cancel_order`：注文キャンセル（`POST /api/orders/{unique_key}/cancel`、返金・取消不可）。
- `delete_item`：商品削除（`DELETE /api/items/{id}`）。

## その他

- Discord連携：未発送・在庫僅少・売上サマリーを Webhook へ定期通知する同梱スクリプト。
- β仕様変更への追随：APIレスポンスは薄いアダプタ層で吸収し、未知フィールドは素通しする。
- 実機検証：自前ショップで全ツールを実測し検証ログを公開する（2026-12-30以降）。
