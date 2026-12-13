# Webhook受信によるイベント駆動通知・状態キャッシュ（#56）

## できること

ローカルでWebhookイベントを受け取り、重複排除して直近100件を
状態キャッシュに保持する。受信時にコールバックで通知できる。

```bash
base-mcp-jp --webhook-receiver                 # 127.0.0.1:8787 で併走
base-mcp-jp --webhook-receiver --webhook-port=9000
BASE_MCP_WEBHOOK_SECRET=<秘密> base-mcp-jp --webhook-receiver  # 署名必須
```

- `POST /webhook` … JSONイベント受信。`{ ok, duplicate, type }` を返す
- `GET /events?type=<種別>` … キャッシュ済みイベント一覧（PII伏せ済み）
- `GET /health` … `{ ok, cached_events }`

## 安全側の既定

- バインドは `127.0.0.1` のみ。**公開エンドポイントの外部公開はしない。**
  外部から受けたい場合は、利用者が自分のインフラ（リバースプロキシ等）で
  公開範囲と認証を設計すること。
- `BASE_MCP_WEBHOOK_SECRET` 設定時は HMAC-SHA256 署名必須
  （`x-base-signature` / `x-signature` ヘッダ、`sha256=<hex>` 形式可）。
- キャッシュには購入者の氏名・住所・電話・メールを保存しない
  （受信時点でPIIマスキング済みの要約だけを保持）。
- ボディ上限1MB、JSON以外は400。

## 未確認事項（正直な申告）

2026-12-13時点で、BASE API v2（β）の公式Webhook仕様
（イベント種別・署名方式・登録方法）は公式ドキュメントで確認できていない。
本実装は汎用JSON受信として作ってある。公式仕様が公開されたら、

1. イベント名の対応表（注文作成・発送・キャンセル等）を実仕様へ寄せる
2. 署名検証を実仕様の方式へ合わせる
3. 登録方法（管理画面/API）を本書へ追記する

の3点を追随作業として行う（#36 β仕様追随の監視対象に含める）。
