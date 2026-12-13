# base-mcp-jp — BASEショップをAIに日本語で頼める道具

**v0.0.31・138ツール＋Prompts 8件＋Resources 4件／npm公開済み**

BASEのショップ運営を、Claude DesktopやCursorなどのAIに**日本語で話しかけて**頼めるようにするMCPサーバーです。
管理画面を開いて数える代わりに、「今月の売上は？」「未発送は残ってる？」「在庫が少ない商品は？」と聞くだけで答えが返ります。

> **非公式ツールです。** BASE株式会社とは関係がありません。BASE API v2（β）を利用しており、β版のため仕様は予告なく変わる場合があります。
> English: [README.en.md](https://github.com/5himq/base-mcp-jp/blob/main/README.en.md)

![デモ](https://github.com/5himq/base-mcp-jp/blob/main/docs/demo.gif)

## 何ができるか

| やりたいこと | 例 |
|---|---|
| 今日の状態を一目で見る | ショップ・在庫僅少・未発送・直近売上を1回でまとめて取得 |
| 売上を知る | 今月／期間別の売上合計・件数・平均単価・日別推移・決済手段別 |
| 発送漏れを防ぐ | 未発送を古い順に一覧、滞留日数、ピッキングリスト、梱包明細 |
| 在庫を守る | 在庫僅少・売り切れ抽出、発注候補、棚卸し表、滞留在庫 |
| 商品ページを直す | 説明文なし・画像なし・価格の桁ミス疑い・カテゴリ未設定などを点検 |
| 売れ筋を知る | 商品別ランキング、死に筋候補、カテゴリ別・キャンペーン別分析、リピーター率 |
| 商品を登録・編集する | 非公開の下書き作成、CSV一括登録、在庫・価格・種類・画像の編集 |
| 通知する | 在庫・未発送・売上をSlack／Discordへ通知、多店舗の横断集計 |
| 文章と価格を考える | 商品説明・SEOタイトル・SNS告知の下書き、原価と利益率からの価格候補 |

公式APIの37エンドポイントをすべて実装したうえで、APIにない集計・点検・計画系をローカル計算で補っています。
**全138ツールのカテゴリ別一覧は [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md)** にあります。どれを使えばいいか分からなくても大丈夫です。AIが説明文を読んで選びますし、迷ったら「やりたいこと」を渡すと候補を返す `recommend_tools` もあります。

## 30秒導入

必要なのは **Node.js 20以上** と、BASEのPersonal Access Tokenだけです。OAuthアプリ申請は不要です。

1. [BASE Developers](https://developers.thebase.com) でPersonal Access Tokenを発行します。スコープは最小限の `user.read` / `items.read` / `orders.read` がおすすめです（発行後に変更できません）。
2. 使っているAIの設定に、次を貼ります（Claude Desktopは `claude_desktop_config.json`、Cursorは `.cursor/mcp.json`）。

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

3. AIを再起動して、「ショップ情報を確認して」と話しかけてください。

トークンなしで試したい場合は `npx -y base-mcp-jp --mock` で、架空データだけのモックモードが起動します（実APIには接続しません）。
設定JSONは `npx -y base-mcp-jp --print-config=cursor`（claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic）でも作れます。うまくいかないときは `npx -y base-mcp-jp --doctor` が設定を診断します（トークンの値は表示しません）。

## 話しかけ例

そのままコピーして使えます。

- 「ショップの今の状態をまとめて教えて」
- 「今月の売上と、未発送の注文を古い順に教えて」
- 「在庫が5個以下の商品を一覧にして。イベント前に補充したい」
- 「売れ筋トップ10と、最近売れていない公開中の商品を教えて」
- 「説明文や画像が足りない商品ページを、直すべき順に教えて」
- 「この商品の説明文の下書きを作って。事実はこれだけ使って」
- 「原価500円、目標利益率30%で価格候補を出して」
- 「未発送をSlackに通知して。送る前に内容を見せて」

## 安全設計

店主が一番心配なのは「AIが勝手に消したり、公開したり、購入者にメールを送ったりしないか」だと思います。そこは既定で全部止めてあります。

- **読み取りが既定**：書き込みは環境変数 `BASE_MCP_ENABLE_WRITE=1` を付け、さらに1回ごとに `confirm: true` を付けたときだけ実行されます。どちらか欠けると、現在状態と影響の**プレビューだけ**が返ります。
- **危険操作は既定無効**：削除・公開／非公開の切替・発送・キャンセル・注文の個人情報更新（12件）は、グループ別フラグ＋確認＋**対象IDの正確な再入力**がそろったときだけ動きます。実行は監査ログ（時刻・ツール・対象IDのみ）に残ります。
- **購入者情報は伏せて返す**：注文の氏名・住所・電話・メールは既定でマスキングされます。発送作業で必要なときだけ、許可の環境変数と明示指定の両方を付けます。顧客分析はハッシュ化IDだけで行います。
- **トークンはあなたのPCの中だけ**：ローカル実行（stdio）なので、トークンを第三者のクラウドに預けません。ログ・エラー・戻り値にも含めません。
- **二重実行を防ぐ**：書き込みは自動再試行しません。失敗したら「結果不明」と明示するので、状態を確認してからやり直せます。商品作成は常に非公開の下書きで、公開はできません。
- **上限と保護**：触らせたくない商品IDの保護、1セッションの書き込み上限、業務別にツールだけを出すプロファイル（`--profile=catalog|orders|analytics|marketing`）、読み取り専用モード（`--readonly`）があります。
- **最小権限が効く**：読み取りスコープだけのトークンなら、万一漏れても書き込みはできません。

詳しくは [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) と [SECURITY.md](https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md) を参照してください。

## 代表ツール

全件は [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) にあります。日常で使うのはこのあたりです。

| 分類 | 代表ツール |
|---|---|
| まず使う | `shop_overview`（総合概要）、`get_shop`（接続確認）、`setup_diagnosis`（診断）、`recommend_tools`（ツール推薦） |
| 商品・在庫 | `list_items`、`get_item`、`low_stock_items`、`stocktake_sheet`（棚卸し表）、`export_catalog` |
| 注文・発送 | `search_orders`、`get_order`、`picking_list`、`fulfillment_aging`（未発送滞留） |
| 売上・分析 | `sales_summary`、`best_sellers`、`shop_insights`（改善提案）、`customer_insights`、`sales_report` |
| 点検 | `item_health_check`、`price_outliers`（桁ミス疑い）、`uncategorized_items`、`duplicate_items` |
| 通知・多店舗 | `notify_low_stock`、`notify_undispatched`、`notify_daily_sales`、`multi_shop_summary` |
| 書き込み（要有効化） | `create_item_draft`、`import_item_csv_drafts`、`update_stock`、`adjust_stock`、`update_item` |
| 危険操作（既定無効） | `delete_item`、`set_item_visibility`、`dispatch_order`、`cancel_order` ほか8件 |

## 通知・多店舗・定期レポート

- **Slack／Discord通知**：環境変数 `BASE_MCP_WEBHOOK_URL` にIncoming Webhook URLを設定すると、在庫・未発送・売上を通知できます。送信はプレビュー確認が既定で、本文に購入者情報は含みません。
- **多店舗**：`BASE_MCP_SHOPS` に店舗名を並べ、各トークンを環境変数に置くと、`multi_shop_summary` で横断集計できます。店舗プロファイルの切替もできます（切替は確認必須）。
- **定期レポート**：同梱の `scripts/daily-report.mjs` で、cronやGitHub Actionsから売上・未発送・在庫僅少を定期通知できます。手順は [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md)。

## FAQ

### プログラミングができなくても使えますか？
はい。やることは、トークンを発行して設定JSONを1回貼ることだけです。あとは日本語で話しかけます。コードを書く必要はありません。

### AIが勝手に商品を消したり公開したりしませんか？
しません。削除・公開切替・発送・キャンセルは既定で無効で、有効化しても対象IDの再入力と確認がそろわないと実行されません。書き込み全般も、許可の環境変数と確認の両方が必要です。

### 購入者の住所やメールがAIに渡りませんか？
既定では伏せて返します。発送作業などで必要なときだけ、あなたが許可を設定して明示した場合に表示されます。画面共有用に全出力を伏せる `--mask-pii` もあります。

### トークンはどこに保存されますか？
あなたのPCの設定ファイルの中だけです。このサーバーはローカルで動き、トークンを外部へ送りません。トークンをコードやGitリポジトリに書かないでください。

### 同人・クリエイターのショップでも使えますか？
はい。イベント前の在庫チェック、未発送の見落とし防止、告知文の下書きを想定して作っています。

### 対応しているAIは？
MCPに対応したクライアント全般です。設定JSONの生成はClaude Desktop、Cursor、VS Code、Codex、Gemini CLI、Cline、Windsurfに対応しています。

### うまく動かないときは？
`npx -y base-mcp-jp --doctor` で設定を診断するか、AIに「セットアップを診断して」と頼んでください。トークンの有無・接続・スコープ不足の可能性と次の一手が返ります。

### 料金はかかりますか？
このツールは無料（MITライセンス）です。BASE API v2（β）も現状は無料で、事前審査なしにトークンを発行できます。AI側の利用料は各サービスによります。

## 開発者向け

```bash
npm install
npm test          # モックテスト（実APIには接続しません）
npm run build
node scripts/check-docs.mjs   # 版数・ツール数の整合性チェック
node dist/index.js --version
```

- 公式API対応状況：[docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md)（37エンドポイント中37件）
- セットアップ詳細：[docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md)
- 活用レシピ：[docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md)

## ライセンス

MIT

BASE MCP / BASE API / ネットショップ AI / EC AI連携 / Claude BASE / Cursor BASE / 同人ショップ 在庫管理 / 未発送チェック
