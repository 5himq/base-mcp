# base-mcp-jp — BASE向け日本語MCPサーバー

ネットショップ作成サービス「BASE」のショップ運営を、Claude Desktop / Cursor などのAIから日本語で支援する MCP（Model Context Protocol）サーバーです。

> **非公式ツールです。** 本プロジェクトは BASE 株式会社とは関係がありません。BASE API v2（β）を利用しています。β版のためAPI仕様は予告なく変更される場合があります。

## 特徴

- **日本語ファースト**：ツール説明・エラー案内・セットアップ手順をすべて日本語で完備しています。「いつ使うか」まで説明に書いてあるので、AIがツールを正しく選びやすくなります。
- **ローカル実行でトークンを預けない**：stdio トランスポートであなたのPC内だけで動きます。Personal Access Token を第三者クラウドに渡す必要がありません。
- **読み取り専用デフォルト＋個人情報マスキング**：初期版は読み取り専用ツールのみ。注文者情報（氏名・住所・電話・メール）は既定でマスキングされ、明示指定したときだけ表示されます。
- **分析ワークフロー**：BASE API にない売上集計（日別・決済手段別・未発送一覧）と在庫僅少抽出をローカル計算で補います。同人・クリエイターのイベント前在庫チェックや未発送見落とし防止に使えます。

## できること（v0.1.0・読み取り専用）

| ツール | 内容 | 必要なスコープ |
|---|---|---|
| `get_shop` | ショップ情報取得（接続確認） | `user.read` |
| `list_items` | 商品一覧（公開状態・カテゴリで絞り込み） | `items.read` |
| `get_item` | 商品詳細（価格・在庫・種類・画像） | `items.read` |
| `list_categories` | カテゴリ一覧 | `items.read` |
| `search_orders` | 注文検索（マスキング既定） | `orders.read` |
| `sales_summary` | 売上集計（ローカル計算） | `orders.read` |
| `low_stock_items` | 在庫僅少・売り切れ抽出 | `items.read` |

書き込み系（商品作成・更新・削除・公開切替・発送・キャンセル）は未実装です。設計方針は [docs/design-notes.md](docs/design-notes.md) を参照してください。

## 導入手順

### 1. Personal Access Token を発行する

1. [BASE Developers](https://developers.thebase.com) にログインします。
2. Personal Access Token を発行します。スコープは最小限の `user.read` / `items.read` / `orders.read` を推奨します（スコープと有効期限は発行後に変更できません）。
3. 発行されたトークンを控えます。**トークンをコードやGitリポジトリに書かないでください。**

### 2. MCPクライアントに登録する

#### Claude Desktop

`claude_desktop_config.json` に以下を追加します。

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp"],
      "env": {
        "BASE_ACCESS_TOKEN": "ここに発行したトークン"
      }
    }
  }
}
```

#### Cursor

`.cursor/mcp.json` に以下を追加します。

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp"],
      "env": {
        "BASE_ACCESS_TOKEN": "ここに発行したトークン"
      }
    }
  }
}
```

### 3. 使ってみる

AIに日本語で話しかけてください。

- 「ショップ情報を確認して」
- 「今月の売上と未発送の注文を教えて」
- 「在庫が5個以下の商品を一覧にして」
- 「公開中の商品を全部見せて」

## 安全設計

- **トークンは環境変数のみ**：`BASE_ACCESS_TOKEN` から読み、ログ・エラー・戻り値に含めません。
- **読み取り専用**：v0.1.0 のツールはすべて読み取り専用（`readOnlyHint: true`）です。商品や注文を変更する操作はできません。
- **個人情報マスキング既定**：注文検索では氏名・住所・電話・メール・備考を伏せます。発送作業などで必要なときだけ `include_personal_info: true` を明示してください。
- **レート制限対応**：2027年1月から導入予定の「ショップ単位60リクエスト/分」を見越し、クライアント側で間隔を空け、429 のときは `Retry-After` を尊重して再試行します。
- **最小権限トークン推奨**：読み取りスコープだけのトークンを使えば、万一漏れても書き込みはできません。

## 開発

```bash
npm install
npm test        # モックテスト（実APIには接続しません）
npm run build   # dist/ へビルド
npm run dev     # tsx で直接起動（要 BASE_ACCESS_TOKEN）
```

## ライセンス

MIT

## よくある質問

### BASE MCPとは何ですか？
BASEのネットショップ運営を、Claude DesktopやCursorなどのAIから日本語で操作できるMCPサーバーです。商品一覧・在庫確認・注文検索・売上集計・未発送チェックをAIに頼めます。

### BASE APIをAIから使うには？
BASE DevelopersでPersonal Access Tokenを発行し、本サーバーの環境変数に設定するだけです。OAuthアプリ申請は不要です。

### 同人・クリエイターのBASEショップでも使えますか？
はい。在庫僅少抽出と未発送一覧は、イベント前の在庫チェックや発送漏れ防止を想定して作っています。

## キーワード
BASE MCP / BASE API / ネットショップ AI / EC AI連携 / Claude BASE / Cursor BASE / 同人ショップ 在庫管理 / 未発送チェック

## English Overview
base-mcp-jp is a Japanese-first MCP (Model Context Protocol) server for BASE (thebase.com), a Japanese e-commerce platform. It lets Claude Desktop, Cursor, and other AI clients check items, stock, orders, and sales summaries in Japanese. Local stdio execution, read-only by default, personal information masked by default. Unofficial open-source project, not affiliated with BASE, Inc.

## Slack / Discord 通知連携
環境変数 `BASE_MCP_WEBHOOK_URL` にSlackまたはDiscordのIncoming Webhook URLを設定すると、`notify_low_stock` ツールで在庫僅少・売り切れを通知できます。未発送チェックと組み合わせて日次運用に使えます。
