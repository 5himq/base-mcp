# Webhook受信によるイベント駆動通知・状態キャッシュ

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）を利用しており、仕様は予告なく変わる場合があります。

## できること

ローカルでWebhookイベントを受け取り、重複排除して直近100件を
状態キャッシュに保持する、開発者・運用者向けの機能です。CLI起動時の受信通知は、標準エラーへイベント種別を1行ログするだけです（Slack/Discord等への外部通知や、利用者が差し替えられるコールバックはありません。外部へ知らせたい場合は `GET /events` を別途ポーリングしてください）。

> **重要:** 現時点では、BASEから公式Webhookがこの受信先へ届くことを保証するものではありません。公式仕様を確認できていないため、通常の店主向け導入では使う必要はありません。

トークンと署名用シークレット（`BASE_MCP_WEBHOOK_SECRET`）は、コマンド履歴に残らない方法（環境変数ファイルやシークレット管理）で渡してください。起動には既定トークン（`BASE_ACCESS_TOKEN`、または `BASE_ACCESS_TOKEN_FILE`）が必要です（`default=<店舗別トークンの環境変数名>` で別envを定義した場合はその環境変数が実体で、トークンファイルは使えません）。署名用シークレット `BASE_MCP_WEBHOOK_SECRET` も必須です。未設定・空の場合は無認証で起動せずエラーで終了します。

```bash
# BASE_ACCESS_TOKEN（または BASE_ACCESS_TOKEN_FILE）と
# BASE_MCP_WEBHOOK_SECRET（必須）を、履歴に残らない方法で
# 設定した状態で実行します（値はコマンドへ直書きしないでください）
npx -y --ignore-scripts base-mcp-jp --readonly --webhook-receiver --webhook-port=8787
```

`--webhook-port` を省略した場合の既定ポートは8787です（1〜65535の整数で指定し、`--webhook-receiver` との併用が必須です）。

- `POST /webhook` … JSONイベント受信。`{ ok, duplicate, type }` を返す
- `GET /events?type=<種別>` … キャッシュ済みイベント一覧（購入者情報を伏せ済み）
- `GET /health` … `{ ok }`（件数は返しません）

## 安全側の既定

- バインドは `127.0.0.1` のみ。**公開エンドポイントの外部公開はしない。**
  外部から受けたい場合は、利用者が自分のインフラ（リバースプロキシ等）で
  公開範囲と認証を設計すること。
- `BASE_MCP_WEBHOOK_SECRET` は必須です（未設定・空では起動しません）。
  `POST /webhook` は HMAC-SHA256 署名必須
  （`x-base-signature` / `x-signature` ヘッダ、`sha256=<hex>` 形式可）。
- キャッシュには購入者の氏名・住所・電話・メールを保存しない
  （受信時点で購入者情報を伏せた要約だけを保持）。
- ボディ上限1MB。Content-Type が `application/json`（charset は utf-8 のみ）でない場合は415、不正JSONは400。
- `POST /webhook` のHMAC署名に加えて、`GET /events` も同じsecretの
  Bearer認証が必須です（`/health` は `{ ok }` のみで無認証）。
- 署名ヘッダが無い・形式不正な `POST /webhook` は、本文を読む前に401で拒否します。
  `Content-Length` が上限を超える場合も本文読取前に413で拒否します。
- リプレイ防止: `timestamp`（`x-base-timestamp` / `x-timestamp` /
  `x-event-timestamp` ヘッダ、または本文の `timestamp` / `event_timestamp` /
  `occurred_at`）があるイベントは、現在時刻から5分より古い・未来のものを
  400で拒否します。同一イベントの再送は重複排除キー（墓標）で
  `duplicate: true` となり、通知コールバックは再呼び出しされません。
- レート制限: 同一IPから300件/分を超えると429を返します（`/health` を除く）。
- 非ループバックへのバインドは警告を出し、無認証＋非ループバックの
  組み合わせでは起動しません（CLI経由は従来どおり `127.0.0.1` のみ）。
- Host/Origin検証を行い、localhost以外のHostや外部Originは拒否する。
- イベントの `id` / `type` は安全な識別子だけを保持し、氏名・メール・電話等の
  個人情報を含む値は `unknown` 化またはSHA-256ハッシュ化して保存する。

## 未確認事項（正直な申告）

2026-12-13時点で、BASE API v2（β）の公式Webhook仕様
（イベント種別・署名方式・登録方法）は公式ドキュメントで確認できていない。
本実装は汎用JSON受信として作ってある。公式仕様が公開されたら、

1. イベント名の対応表（注文作成・発送・キャンセル等）を実仕様へ寄せる
2. 署名検証を実仕様の方式へ合わせる
3. 登録方法（管理画面/API）を本書へ追記する

の3点を追随作業として行う。

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
