---
title: "BASEのショップ運営をAIに頼める日本語MCPサーバーを作った"
emoji: "🛒"
type: "tech"
topics: ["mcp", "base", "ec", "claude", "typescript"]
published: false
---

# BASEのショップ運営をAIに頼める日本語MCPサーバーを作った

ネットショップ作成サービス「BASE」の運営を、Claude DesktopやCursorなどのAIから日本語で支援できるMCP（Model Context Protocol）サーバーを公開しました。

- GitHub: https://github.com/5himq/base-mcp-jp
- 非公式ツールです。BASE株式会社とは関係がありません。BASE API v2（β）を利用しています。

## なぜ作ったか

BASEは累計270万ショップ規模で、個人・スモールチームの運営が大半です。ところが「今月の売上は？」「未発送は残ってる？」「在庫が少ない商品は？」といった日常確認をAIに頼める日本語の道具は見当たりませんでした。BASE APIには分析系エンドポイントもないため、売上集計や在庫抽出はローカル計算で補う設計にしました。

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
| `notify_low_stock` | Slack / Discordへ在庫アラート通知 |

AIへの頼み方は日本語でそのままです。

- 「今月の売上と未発送の注文を教えて」
- 「在庫が5個以下の商品を一覧にして」
- 「ショップの改善点を優先順位つきで教えて」

## 安全設計

- **ローカル実行**：stdioトランスポートで自分のPC内だけで動きます。Personal Access Tokenを第三者クラウドに預けません。
- **読み取り専用デフォルト**：書き込みは商品下書き作成のみで、環境変数での明示有効化とconfirm指定の二段階が必要です。作成しても非公開のままで、公開はできません。
- **個人情報マスキング既定**：注文者の氏名・住所・電話・メールは伏せて返します。解除は環境変数許可時のみです。
- **最小権限**：読み取りスコープだけのトークンで日常運用が回ります。

## 導入

1. BASE DevelopersでPersonal Access Tokenを発行します（`user.read` / `items.read` / `orders.read` 推奨）。
2. MCPクライアントに登録します。

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp"],
      "env": { "BASE_ACCESS_TOKEN": "ここに発行したトークン" }
    }
  }
}
```

## 今後

npm公開とMCPレジストリ登録を準備中です。商品下書きの一括登録、カテゴリ別売上、定期レポートなど、運営判断そのものを支援する形へ広げていきます。

フィードバックや要望はGitHub Issueへどうぞ。
