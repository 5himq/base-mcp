# base-mcp-jp — BASEショップをAIに日本語で頼める道具

**v0.0.40・138ツール＋Prompts 8件＋Resources 3件＋テンプレート1件／npm公開済み／無料（MIT）**

管理画面を開いて、未発送を数えて、在庫を目で追って、売上を電卓で足す。その作業を、AIに日本語で一言頼むだけに変える道具です。

> 「今月の売上は？　未発送は残ってる？　在庫が少ない商品は？」
>
> ——と聞けば、答えが返ってきます。プログラミングは要りません。

BASEのショップ運営を、Claude DesktopやCursorなどのAIに**日本語で話しかけて**頼めるようにするMCPサーバーです。すごいのは大きく3つです。

1. **公式APIを全部入りで、しかもその先まで**：BASE公式APIの37エンドポイントを37件すべて実装したうえで、APIには無い「売上集計・未発送の滞留チェック・商品ページの健康診断・発注候補・価格試算」といった運営の実務をローカル計算で補い、全138ツールにしました。朝の確認は `shop_overview` 1回で、ショップ・在庫僅少・未発送・直近売上がまとめて返ります。
2. **怖くない設計が既定**：読み取り専用が既定で、購入者の氏名・住所・電話・メールは伏せて返します。削除・公開切替・発送・キャンセルは既定で無効で、有効化しても対象IDの再入力と確認がそろわないと動きません。「AIが勝手に消したり公開したりしないか」という一番の心配に、既定値で答えています。
3. **始めるのが軽い**：必要なのはNode.js 20以上と、審査なしで発行できるPersonal Access Tokenだけ。OAuthアプリ申請は不要で、設定JSONを1回貼れば数分で使えます。トークンはあなたのPCの中だけで使われ、第三者のクラウドに預けません。トークンなしで試せるモックモードもあります。

同人・クリエイターのショップから、複数店舗を回す運営まで想定しています。イベント前の在庫チェック、未発送の見落とし防止、売れ筋と死に筋の把握、告知文の下書き——管理画面で何画面も開いていた確認を、会話に置き換えてください。

> **非公式ツールです。** BASE株式会社とは関係がありません。BASE API v2（β）を利用しており、β版のため仕様は予告なく変わる場合があります。
> English: [README.en.md](https://github.com/5himq/base-mcp-jp/blob/main/README.en.md)

## AIに渡す用リンク（コピペで使えます）

導入をAIに手伝わせたいときは、次の文をそのままAIに貼ってください。AIが入口ファイル（llms.txt）から手順と安全設計を読んで案内します。

```text
次のllms.txtを読んで、base-mcp-jpの導入を手伝ってください。
https://5himq.github.io/base-mcp-jp/llms.txt
トークンの値は聞かないでください。発行と設定ファイルへの入力は私がやります。
まずは読み取り専用（--readonly）で始めたいです。
```

| 用途 | リンク |
|---|---|
| AI向け入口（llms.txt） | https://5himq.github.io/base-mcp-jp/llms.txt |
| 紹介ページ（GitHub Pages） | https://5himq.github.io/base-mcp-jp/ |
| npm（導入は `npx -y base-mcp-jp`） | https://www.npmjs.com/package/base-mcp-jp |
| GitHubリポジトリ | https://github.com/5himq/base-mcp-jp |
| 全ツール一覧 | [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) |
| セットアップ案内（質問形式） | [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) |
| 質問・不具合報告 | https://github.com/5himq/base-mcp-jp/issues |

## 目次

- [何ができるか](#何ができるか)
- [まず試す（トークンなし）](#まず試すトークンなし)
- [導入（数分）](#導入数分)
- [話しかけ例](#話しかけ例)
- [安全設計](#安全設計)
- [代表ツール](#代表ツール)
- [通知・多店舗・定期レポート](#通知多店舗定期レポート)
- [FAQ](#faq)
- [開発者向け](#開発者向け)
- [検証の限界](#検証の限界)
- [ライセンス](#ライセンス)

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
| 先の計画を試算する | 売上目標に必要なペース、発送完了見込み、送料無料ライン候補、段階値下げ案 |
| 記録を残す・比べる | カタログ書き出しと差分プレビュー、棚卸し表、完全性目録（SHA-256） |

公式APIの37エンドポイントをすべて実装したうえで、APIにない集計・点検・計画系をローカル計算で補っています。
**全138ツールのカテゴリ別一覧は [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md)** にあります。どれを使えばいいか分からなくても大丈夫です。AIが説明文を読んで選びますし、迷ったら「やりたいこと」を渡すと候補を返す `recommend_tools` もあります。よく使う頼み方の雛形（Prompts 8件）と、ショップ状態の読み取り専用スナップショット（Resources 3件＋テンプレート1件）も登録されます。

## まず試す（トークンなし）

実ショップにつなぐ前に、雰囲気だけ確かめられます。

```bash
npx -y base-mcp-jp --mock      # 架空データだけのモックモード（実APIには接続しません）
npx -y base-mcp-jp --doctor    # 設定を診断（トークンの値は表示しません）
npx -y base-mcp-jp --print-config=cursor   # 設定JSONを生成
```

`--print-config` は claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic に対応し、生成する設定は読み取り専用（`--readonly`）です。

## 導入（数分）

必要なのは **Node.js 20以上** と、BASEのPersonal Access Tokenだけです。OAuthアプリ申請は不要です。

1. [BASE Developers](https://developers.thebase.com) でPersonal Access Tokenを発行します。スコープは最小限の `user.read` / `items.read` / `orders.read` がおすすめです（発行後に変更できません）。
2. 使っているAIの設定に、次を貼ります（Claude Desktopは `claude_desktop_config.json`、Cursorは `.cursor/mcp.json`）。

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "base-mcp-jp", "--readonly"],
      "env": { "BASE_ACCESS_TOKEN": "ここに発行したトークン" }
    }
  }
}
```

3. AIを再起動して、「ショップ情報を確認して」と話しかけてください。うまくいかないときは「セットアップを診断して」（`setup_diagnosis`）と頼むと、トークンの値や個人情報を出さずに、失敗理由を分類して次の一手を示します。

上の設定は読み取り専用（`--readonly`）が既定です。まずこれで始め、書き込みが必要になったら `--readonly` を外してください（外しても書き込みは有効化フラグ＋確認がそろうまで実行されません）。`--print-config` で生成する設定も同じ読み取り専用です。

トークンなしで試したい場合は `npx -y base-mcp-jp --mock` で、架空データだけのモックモードが起動します（実APIには接続しません）。
設定JSONは `npx -y base-mcp-jp --print-config=cursor`（claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic）でも作れます。うまくいかないときは `npx -y base-mcp-jp --doctor` が設定を診断します（トークンの値は表示しません）。

### スコープの選び方

トークンのスコープは発行後に変更できません。足りなければ新しいトークンを発行し直すことになります。最初は最小限から始めるのが安全です。

| やりたいこと | 必要なスコープ |
|---|---|
| ショップ情報・商品・注文・売上の確認、分析（読み取りのみ） | `user.read` / `items.read` / `orders.read` |
| 商品下書き作成 | 上記 ＋ `items.create` |
| 在庫・商品・種類・画像・カテゴリの編集、画像アップロード | 上記 ＋ `items.update` / `item_categories.write` / `files.write` |
| 注文メモの更新 | 上記 ＋ `orders.update` |
| 削除・公開切替・発送・キャンセル・注文の個人情報更新（危険操作） | 上記 ＋ `items.delete` / `items.publish` / `orders.dispatch` / `orders.cancel` など |

迷ったら読み取り3スコープで始めてください。書き込みをしたくなった時点で、書き込みスコープ入りのトークンを発行し直せば十分です。なお、スコープ（トークンの権限）と環境変数フラグ（このツールの安全装置）は別物で、書き込みには**両方**が必要です。詳しい切り分けは [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) にあります。

トークンはコード・Gitリポジトリ・チャットに書かないでください。漏れたら即座に失効させて発行し直してください。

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

場面別にもう少し挙げます。

- **朝の確認**：「未発送で3日以上滞留している注文はある？　発送チェックリストも作って」
- **イベント前**：「在庫が少ない順に一覧にして。棚卸し表（CSV）も出して」
- **月末**：「今月の売上レポートをMarkdownで作って。日別推移と決済手段別も入れて」
- **商品登録**：「このCSVを検証して、問題なければ非公開の下書きとして登録して。公開はしないで」
- **価格相談**：「送料込みで利益率30%を守れる価格候補と、送料無料ラインの候補を出して」
- **改善点検**：「公開中なのに在庫0の商品と、価格の桁ミスが疑わしい商品を洗い出して」

## 安全設計

店主が一番心配なのは「AIが勝手に消したり、公開したり、購入者にメールを送ったりしないか」だと思います。そこは既定で全部止めてあります。

- **読み取りが既定**：書き込みは環境変数 `BASE_MCP_ENABLE_WRITE=1` を付け、さらに1回ごとに `confirm: true` を付けたときだけ実行されます。どちらか欠けると、現在状態と影響の**プレビューだけ**が返ります。
- **危険操作は既定無効**：削除・公開／非公開の切替・発送・キャンセル・注文の個人情報更新（12件）は、グループ別フラグ＋確認＋**対象IDの正確な再入力**がそろったときだけ動きます。実行は監査ログ（時刻・ツール・対象IDのみ）に残ります。
- **購入者情報は伏せて返す**：注文の氏名・住所・電話・メールは既定でマスキングされます。発送作業で必要なときだけ、許可の環境変数と明示指定の両方を付けます。顧客分析はハッシュ化IDだけで行います。
- **トークンはあなたのPCの中だけ**：ローカル実行（stdio）なので、トークンを第三者のクラウドに預けません。ログ・エラー・戻り値にも含めません。
- **二重実行を防ぐ**：書き込みは自動再試行しません。失敗したら「結果不明」と明示するので、状態を確認してからやり直せます。商品作成直後は非公開の下書きです。公開切替は危険操作として既定無効で、有効化と対象ID再入力が必要です。
- **上限と保護**：触らせたくない商品IDの保護、1セッションの書き込み上限、業務別にツールだけを出すプロファイル（`--profile=catalog|orders|analytics|marketing`）、読み取り専用モード（`--readonly`）があります。
- **最小権限が効く**：読み取りスコープだけのトークンなら、万一漏れても書き込みはできません。

詳しくは [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) と [SECURITY.md](https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md) を参照してください。

## 代表ツール

138件の内訳は、接続確認9・商品/在庫の閲覧12・注文/発送の閲覧11・売上/顧客分析10・分析/点検36・計画/試算19・通知3・書き込み22・文章/価格補助4・危険操作12です。公式APIの37エンドポイントに、APIにない集計・点検・計画をローカル計算で足したため件数が多くなっています。全部を覚える必要はなく、日常で使うのは下の代表35件程度です。全件は [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) にあります。

ツールが多すぎてAIが選びにくい場合は、業務別プロファイルで出す範囲を絞れます（共通8件を含む件数）。既定は全件（`all`）ですが、普段の業務が決まっているなら該当プロファイルの指定がおすすめです。引数に `--profile=orders` のように足すか、環境変数 `BASE_MCP_TOOL_PROFILE` で指定します。`--readonly` と併用できます。

| プロファイル | 件数 | 向いている業務 |
|---|---:|---|
| `all`（既定） | 138 | 全業務を1つの設定で使う |
| `catalog` | 66 | 商品登録・在庫・カテゴリ |
| `orders` | 30 | 注文確認・発送 |
| `analytics` | 58 | 売上・在庫・顧客の分析 |
| `marketing` | 15 | 告知文・商品説明・価格相談 |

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

- **Slack／Discord通知**：環境変数 `BASE_MCP_WEBHOOK_URL` にIncoming Webhook URLを設定すると、在庫・未発送・売上を通知できます。送信はプレビュー確認が既定で、本文に購入者情報は含みません。実際に送信するには確認と `dry_run: false` の両方が必要です。
- **多店舗**：`BASE_MCP_SHOPS` に店舗名を並べ、各トークンを環境変数に置くと、`multi_shop_summary` で横断集計できます。店舗プロファイルの切替もできます（切替は確認必須）。呼び出し開始時に操作対象を固定するため、途中の切替で意図しないショップへ書き込むことはありません。
- **定期レポート**：同梱の `scripts/daily-report.mjs` で、cronやGitHub Actionsから売上・未発送・在庫僅少を定期通知できます。手順は [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md)。
- **他のMCPとの連携**：月次売上を会計系へ下書き連携する、商品表示のチェック材料を集める、といったレシピを [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) にまとめています。

## FAQ

### プログラミングができなくても使えますか？
はい。やることは、トークンを発行して設定JSONを1回貼ることだけです。あとは日本語で話しかけます。コードを書く必要はありません。設定自体も、冒頭の「AIに渡す用リンク」をAIに貼れば手伝わせられます（トークンの入力だけはご自身で）。

### AIが勝手に商品を消したり公開したりしませんか？
しません。削除・公開切替・発送・キャンセルは既定で無効で、有効化しても対象IDの再入力と確認がそろわないと実行されません。書き込み全般も、許可の環境変数と確認の両方が必要です。

### 購入者の住所やメールがAIに渡りませんか？
既定では伏せて返します。発送作業などで必要なときだけ、あなたが許可を設定して明示した場合に表示されます。画面共有用に全出力を伏せる `--mask-pii` もあります。

### トークンはどこに保存されますか？
あなたのPCの設定ファイルの中だけです。このサーバーはローカルで動き、トークンの送信先はBASE APIのみです（第三者クラウドへ預けません）。トークンをコードやGitリポジトリに書かないでください。

### 同人・クリエイターのショップでも使えますか？
はい。イベント前の在庫チェック、未発送の見落とし防止、告知文の下書きを想定して作っています。

### 対応しているAIは？
MCPに対応したクライアント全般です。設定JSONの生成はClaude Desktop、Cursor、VS Code、Codex、Gemini CLI、Cline、Windsurfに対応しています。

### うまく動かないときは？
`npx -y base-mcp-jp --doctor` はそのターミナルの環境変数だけを診断します（接続確認はしません。MCPクライアント設定内のenvは読みません）。接続・スコープの確認は、起動後にAIへ「セットアップを診断して」（setup_diagnosis）と頼んでください。診断結果の読み方は [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) のQ6にあります。それでも解決しない場合は [Issues](https://github.com/5himq/base-mcp-jp/issues) へどうぞ（トークンの値は含めないでください）。

### 料金はかかりますか？
このツールは無料（MITライセンス）です。BASE API v2（β）も現状は無料で、事前審査なしにトークンを発行できます。AI側の利用料は各サービスによります。

### ツールが138件もあると、AIが選び間違えませんか？
各ツールの説明文はAIが選べるよう日本語で具体的に書いてあり、迷ったとき用の `recommend_tools` もあります。それでも多いと感じる場合は、業務別プロファイル（`--profile=orders` など）で出す範囲を絞れます。

### 書き込みを使い始めるには？
トークンに書き込みスコープが含まれていることと、環境変数 `BASE_MCP_ENABLE_WRITE=1` の両方が必要です。そのうえで各実行に `confirm: true` が要り、省略時はプレビューだけが返ります。まずプレビューで内容を確認し、問題なければ実行する流れが安全です。

## ドキュメント案内

| 資料 | 内容 |
|---|---|
| [docs/tools.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/tools.md) | 全138ツールのカテゴリ別一覧 |
| [docs/setup-guide.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/setup-guide.md) | セットアップ案内（質問形式・診断の切り分け） |
| [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) | 公式API 37エンドポイント対応表（37件中37件） |
| [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) | 危険操作の設計と安全ゲート |
| [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) | 活用レシピ（会計・法務・通知系MCPとの連携） |
| [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) | 定期レポート（cron／GitHub Actions） |
| [SECURITY.md](https://github.com/5himq/base-mcp-jp/blob/main/SECURITY.md) | セキュリティポリシー |
| [CHANGELOG.md](https://github.com/5himq/base-mcp-jp/blob/main/CHANGELOG.md) | 変更履歴 |
| [llms.txt](https://5himq.github.io/base-mcp-jp/llms.txt) | AIに渡す用の入口ファイル |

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
- コントリビューション：[CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md)

## 検証の限界

- テストはモック中心です。実APIの実測は、自前の検証用ショップ（テスト商品1件・注文0件・カテゴリ0件）に対する読み取り系8エンドポイントの接続と応答形状の確認までで、MCP経由の全ツール呼び出しや、注文者情報マスキングの実データ確認は含みません。
- 書き込みと危険操作（削除・公開切替・発送・キャンセル等）は実ショップで実行していません。危険操作は既定無効＋対象ID再入力＋プレビューで守っていますが、実測済みとは言えません。
- 初めて使う場合は、読み取りスコープだけのトークン＋`--readonly` から始めてください。トークンは設定ファイルに平文で保存されるため、ファイルの共有・コミットはしないでください。

## ライセンス

MIT
