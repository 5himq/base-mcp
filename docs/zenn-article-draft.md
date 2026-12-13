---
title: "BASEのショップ運営をAIに頼める日本語MCPサーバーを作った"
emoji: "🛒"
type: "tech"
topics: ["mcp", "base", "ec", "typescript"]
published: false
---

> **状態：Hydrogen添削待ち・未公開。** v0.6.0時点の事実（base-mcp-jp、54ツール＋Prompts 8件、公式エンドポイント37件中37件実装、危険操作12件は既定無効、npm未公開）に基づく下書きです。npm未公開のため、現時点の導入はリポジトリのcloneとビルドによります。

# BASEのショップ運営をAIに頼める日本語MCPサーバーを作った

ネットショップ作成サービス「BASE」の運営を、MCPクライアント上のAIから日本語で支援できるMCP（Model Context Protocol）サーバー「base-mcp-jp」を作りました。v0.6.0時点で54ツール＋Prompts 8件、公式エンドポイント37件中37件を実装しています。npmは未公開で、現時点の導入はリポジトリのcloneとビルドによります。

- GitHub: https://github.com/5himq/base-mcp-jp
- 非公式ツールです。BASE株式会社とは関係がありません。BASE API v2（β）を利用しています。

## なぜ作ったか

個人・スモールチームの運営では、「今月の売上は？」「未発送は残ってる？」「在庫が少ない商品は？」といった日常確認をAIに頼める日本語の道具は見当たりませんでした。BASE APIには分析系エンドポイントもないため、売上集計や在庫抽出はローカル計算で補う設計にしました。

## できること

| ツール | 内容 |
|---|---|
| `get_shop` | ショップ情報取得（接続確認） |
| `list_items` / `get_item` | 商品一覧・詳細（compact軽量出力あり） |
| `list_categories` | カテゴリ一覧 |
| `search_orders` | 注文検索（個人情報マスキング既定） |
| `sales_summary` | 売上集計（日別・決済手段別・未発送一覧） |
| `low_stock_items` | 在庫僅少・売り切れ抽出 |
| `shop_insights` | 分析・改善提案（未発送・売り切れ・説明文なし等） |
| `create_item_draft` | 商品下書き作成（非公開固定・要有効化） |
| `notify_low_stock` / `notify_undispatched` / `notify_daily_sales` | Webhook通知先への在庫・未発送・売上アラート |
| `best_sellers` / `category_insights` / `campaign_report` / `seasonal_forecast` / `sales_report` | 売れ筋・カテゴリ別・流入・推移・レポート生成 |
| `suggest_item_copy` / `suggest_price` / `competitor_price_check` | 説明文・価格・競合価格ポジションの補助（ローカル計算） |
| 種類・画像・カテゴリ編集、一括操作 | 種類／画像／カテゴリの追加・編集・並び替え、在庫一括設定（最大50件）、下書き一括作成（最大20件） |
| 危険操作12件 | 削除・公開切替・発送・キャンセル・個人情報更新（既定無効、三段階確認必須） |

AIへの頼み方は日本語でそのままです。

- 「今月の売上と未発送の注文を教えて」
- 「在庫が5個以下の商品を一覧にして」
- 「ショップの改善点を優先順位つきで教えて」

## 安全設計

- **ローカル実行**：stdioトランスポートで自分のPC内だけで動きます。Personal Access Tokenを第三者クラウドに預けません。
- **読み取り既定**：通常の書き込みは環境変数での明示有効化と`confirm: true`の二段階が必要です。商品下書き作成は非公開固定です。
- **危険操作は既定無効**：削除・公開切替・発送・キャンセル・個人情報更新の12件は、グループ別フラグ＋`confirm: true`＋対象ID一致確認の三段階がそろったときだけ実行でき、監査ログ（時刻・ツール・対象IDのみ）に記録されます。
- **個人情報マスキング既定**：注文者の氏名・住所・電話・メールは伏せて返します。解除は環境変数許可時のみです。
- **最小権限**：読み取りスコープだけのトークンで日常運用が回ります。

## 導入

1. BASE DevelopersでPersonal Access Tokenを発行します（`user.read` / `items.read` / `orders.read` 推奨）。
2. npm未公開のため、リポジトリをcloneしてビルドします。

```bash
git clone https://github.com/5himq/base-mcp-jp.git
cd base-mcp-jp
npm install
npm run build
```

3. MCPクライアントに、ビルドした `dist/index.js` をcommandとして登録します（パスはclone先に合わせて読み替えてください）。

```json
{
  "mcpServers": {
    "base": {
      "command": "node",
      "args": ["/path/to/base-mcp-jp/dist/index.js"],
      "env": { "BASE_ACCESS_TOKEN": "ここに発行したトークン" }
    }
  }
}
```

npm公開後は、公開済みパッケージを使う導入手順へこの記事を更新します。公開前にnpm経由で導入できる旨の案内はしません。

## 今後

npm公開とMCPレジストリ登録を準備中です（いずれも未実施）。あわせて、検証用ショップでの実測と活用事例の掲載、公式仕様変更への追随を進めます。

フィードバックや要望はGitHub Issueへどうぞ。
