# 実ショップ実測の記録

実API・実ショップで実際に確認した範囲と、確認していない範囲の記録です。
入口文書（README日英・llms.txt・紹介ページ）の実測に関する数字は、本書と
一致させます（`scripts/check-docs.mjs` が横断照合します）。

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。

## 実測したもの（2026-12-14 全37件実測）

- 時期: 2026-12-14
- 対象: 自前の検証用ショップ（非公開。初期状態はテスト商品1件・注文0件・カテゴリ0件）
- 方法: 実トークンで公式APIを直接呼び出し、書き込みは自作の「API検証用」
  エンティティ（商品・カテゴリ・バリエーション・画像）に対してのみ実行し、
  最後に作成物を削除して初期状態へ戻したことを一覧取得で確認した。
  既存のテスト商品は削除・変更していない。
- 結果: 全37エンドポイント中29件を実測し、全て正常応答を確認した。
  - 読み取り9件: `GET /api/user`、`GET /api/items`、`GET /api/items/{id}`、
    `GET /api/items/{id}/variations`、`GET /api/items/{id}/images`、
    `GET /api/item_categories`、`GET /api/item_categories/{id}`、
    `POST /api/orders/search`、`GET /api/delivery_companies`
  - 安全な書き込み14件: `POST /api/items`、`POST /api/items/{id}`、
    `PUT /api/items/{id}/stock`、`POST /api/item_categories`、
    `POST /api/items/{id}/variations`、
    `POST /api/items/{id}/variations/{variation_id}`、
    `PUT /api/items/{id}/variations`、`POST /api/files`（発行＋実ファイル送信）、
    `POST /api/items/{id}/images`、`PUT /api/items/{id}/images`、
    `POST /api/item_categories/{id}`、
    `PUT /api/item_categories/{id}/items/{item_id}`、
    `PUT /api/items/{id}/list_order`、`PUT /api/item_categories/{id}/list_order`
  - 危険操作6件（いずれも自作エンティティが対象）:
    `DELETE /api/items/{id}`、`DELETE /api/item_categories/{id}`、
    `DELETE /api/items/{id}/variations/{variation_id}`、
    `DELETE /api/items/{id}/images/{image_id}`、
    `DELETE /api/item_categories/{id}/items/{item_id}`、
    `PUT /api/items/{id}/visibility`（公開へ切り替えて非公開へ復元）

## 部分実測（1件）

- `GET /api/orders/{unique_key}` は注文が無いため、存在しないキーでの
  404エラー応答形状の確認までです。実注文での応答は未実測です。

## 実測していないもの（7件）

注文が1件も無いため、以下の注文系書き込み7件は対象なしのため未実測です。
推測で実測済みにしません。

- `PUT /api/orders/{unique_key}/shop_memo`
- `POST /api/orders/{unique_key}/dispatch`
- `POST /api/orders/{unique_key}/cancel`
- `PUT /api/orders/{unique_key}`
- `PUT /api/orders/{unique_key}/customer`
- `PUT /api/orders/{unique_key}/shipping`
- `PUT /api/orders/{unique_key}/delivery`

- MCP経由の全ツール呼び出しや、注文者情報マスキングの実データ確認は
  含みません。
- テストはモック中心です。モックで確認したことは実測とは呼びません。

## 実測で判明した仕様と修正

- `POST /api/items` は `type`（normal等）と `item_tax_type`
  （standard/reduced）が必須で、`stock` と `visible` は未認識キーとして
  400になります。作成直後は非公開で、応答は `{item_id}` のみです。
  本MCPの商品作成4経路（単体・一括・複製・CSV取込）は従来ペイロードでは
  実APIに拒否される状態だったため、作成ペイロードを実仕様へ合わせ、
  在庫は作成後に `PUT /api/items/{id}/stock` で設定するよう修正しました。
  モックも実スキーマ（必須項目・未認識キー400・`{item_id}`応答）を
  再現するよう更新し、回帰テストを追加しています。

## 過去の実測（履歴）

- 2026-12-13（v0.0.7時点）: 検証用ショップ（テスト商品1件・注文0件・
  カテゴリ0件）で読み取り系の接続と応答形状を確認しました。当時の
  エンドポイント別内訳は一次記録に残っていないため、特定して主張しません。
  上記の2026-12-14実測が現在の正本です。

## 記録の更新

新たに実測した場合は、時期・対象ショップの条件・範囲（エンドポイント名を
含む内訳）を本書へ追記し、入口文書の数字も同じ変更でそろえてください。
実測していない範囲を、実測したように書かないでください。

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
