# base-mcp-jp — BASE向け日本語MCPサーバー

ネットショップ作成サービス「BASE」のショップ運営を、Claude Desktop / Cursor などのAIから日本語で支援する MCP（Model Context Protocol）サーバーです。

> **非公式ツールです。** 本プロジェクトは BASE 株式会社とは関係がありません。BASE API v2（β）を利用しています。β版のためAPI仕様は予告なく変更される場合があります。

English version: [README.en.md](README.en.md)

## 特徴

- **日本語ファースト**：ツール説明・エラー案内・セットアップ手順をすべて日本語で完備しています。「いつ使うか」まで説明に書いてあるので、AIがツールを正しく選びやすくなります。
- **ローカル実行でトークンを預けない**：stdio トランスポートであなたのPC内だけで動きます。Personal Access Token を第三者クラウドに渡す必要がありません。
- **読み取り既定＋個人情報マスキング**：注文者情報（氏名・住所・電話・メール）は既定でマスキングされ、環境変数で許可したときだけ表示されます。削除・公開切替・発送・キャンセル等の危険操作は既定で全て無効です。
- **分析ワークフロー**：BASE API にない売上集計（日別・決済手段別・未発送一覧）と在庫僅少抽出をローカル計算で補います。同人・クリエイターのイベント前在庫チェックや未発送見落とし防止に使えます。

## できること（v0.0.30・138ツール＋Prompts8件＋Resources4件、公式37エンドポイント中37件実装、npm公開済み）

![デモ](docs/demo.gif)

| ツール | 内容 | 必要なスコープ |
|---|---|---|
| `get_shop` | ショップ情報取得（接続確認） | `user.read` |
| `shop_overview` | ショップ・在庫・未発送・売上を1回で統合取得 | `user.read` / `items.read` / `orders.read` |
| `order_value_distribution` / `shipping_fee_analysis` / `order_item_count_distribution` / `variation_imbalance` / `stock_concentration` / `description_length_distribution` | 注文金額・送料・注文点数・種類偏り・在庫集中度・説明文長さ（v0.0.14） | `orders.read` / `items.read` |
| `stock_level_distribution` / `price_ending_analysis` / `shipping_by_subtotal_band` / `inventory_by_visibility` / `variation_stock_distribution` / `title_keyword_frequency` | 在庫水準・価格末尾・小計帯別送料・公開状態別在庫・種類在庫・商品名キーワード（v0.0.16） | `items.read` / `orders.read` |
| `order_status_breakdown` / `cancellation_analysis` / `item_visibility_summary` / `image_coverage` / `title_length_distribution` / `variation_coverage` | 注文ステータス・キャンセル・公開状態・画像・商品名長さ・種類カバレッジ（v0.0.15） | `orders.read` / `items.read` |
| `item_data_quality` / `inventory_valuation` / `duplicate_items` / `price_distribution` / `fulfillment_aging` / `search_items_local` | 商品品質・在庫評価・重複・価格分布・未発送滞留・商品検索（v0.0.13） | `items.read` / `orders.read` |
| `export_catalog` / `validate_item_csv` / `clone_item_draft` / `adjust_stock` / `clear_cache` | カタログ書き出し・CSV検証・下書き複製・想定値照合付き在庫増減・キャッシュ消去（v0.0.17） | `items.read` 他 |
| `import_item_csv_drafts` / `diff_catalog_preview` / `picking_list` | CSV下書き一括作成・カタログ差分プレビュー・未発送ピッキングリスト（v0.0.18） | `items.create` 他 |
| `recommend_tools` | やりたいことから使うツールを推薦 | 不要 |
| `server_metrics` | API呼び出し・エラー率・キャッシュ命中率 | 不要 |
| `list_items` | 商品一覧（公開状態・カテゴリで絞り込み） | `items.read` |
| `get_item` | 商品詳細（価格・在庫・種類・画像） | `items.read` |
| `list_categories` | カテゴリ一覧 | `items.read` |
| `search_orders` | 注文検索（マスキング既定） | `orders.read` |
| `sales_summary` | 売上集計（ローカル計算） | `orders.read` |
| `low_stock_items` | 在庫僅少・売り切れ抽出 | `items.read` |
| `shop_insights` | 分析・改善提案（未発送・売り切れ・説明文なし等） | `items.read` / `orders.read` |
| `create_item_draft` | 商品下書き作成（非公開固定・要有効化） | `items.create` |
| `notify_low_stock` | Slack / Discordへ在庫アラート通知 | `items.read` |
| `notify_undispatched` | 未発送アラート通知（古い順・個人情報なし） | `orders.read` |
| `notify_daily_sales` | 売上レポート通知 | `orders.read` |
| `multi_shop_summary` | 多店舗横断サマリー | `user.read` / `items.read` / `orders.read` |
| `suggest_item_copy` | 商品説明・SEOタイトル補助 | `items.read`（任意） |
| `suggest_price` | 価格提案（損益分岐・利益率） | 不要 |
| `customer_insights` | リピーター分析（ハッシュ化IDのみ） | `orders.read` |
| `get_order` | 注文詳細（明細・配送・決済、マスキング既定） | `orders.read` |
| `list_item_images` / `list_item_variations` | 商品画像・種類一覧 | `items.read` |
| `get_category` / `list_delivery_companies` | カテゴリ詳細・配送業者一覧 | `items.read` / `orders.read` |
| `update_stock` | 在庫設定（要有効化・dry-run既定） | `items.update` |
| `update_item` | 商品編集（要有効化・dry-run既定） | `items.update` |
| `create_category` | カテゴリ作成（要有効化・dry-run既定） | `item_categories.write` |
| `set_shop_memo` | 注文ショップメモ更新（要有効化） | `orders.update` |
| `best_sellers` | 売れ筋ランキング・死に筋候補 | `orders.read` / `items.read` |
| `category_insights` | カテゴリ別分析・カテゴリ別売上 | `items.read` / `orders.read` |
| `campaign_report` | クーポン・流入元・経路別分析 | `orders.read` |
| `seasonal_forecast` | 月別・曜日別推移と単純見込み | `orders.read` |
| `sales_report` | Markdown/CSV売上レポート生成 | `orders.read` |
| `competitor_price_check` | 競合価格ポジション確認（入力比較） | 不要 |
| `add_variation` / `update_variation` / `reorder_variations` | 種類の追加・編集・並び替え（要有効化） | `items.update` |
| `create_upload_url` / `add_item_image` / `reorder_item_images` | 画像アップロード先発行・画像追加・並び替え（要有効化） | `files.write` / `items.update` |
| `update_category` / `add_item_to_category` | カテゴリ編集・商品付け（要有効化） | `item_categories.write` / `items.update` |
| `reorder_item` / `reorder_category` | 商品・カテゴリの並び順変更（要有効化） | `items.update` / `item_categories.write` |
| `bulk_update_stock` / `bulk_create_item_drafts` | 在庫一括設定（最大50件）・下書き一括作成（最大20件、要有効化） | `items.update` / `items.create` |
| `setup_diagnosis` | トークン・接続・有効化フラグのセットアップ診断（個人情報なし） | `user.read` |
| `dormant_customers` | 休眠顧客抽出（ハッシュ化IDのみ） | `orders.read` |
| `draft_sns_post` | SNS告知文案の材料作成（投稿はしない） | `items.read`（任意） |
| `bulk_add_item_images` | 画像アップロード先発行→追加の一括ワークフロー（要有効化、ファイル送信は利用者側） | `files.write` / `items.update` |
| `list_shop_profiles` / `switch_shop_profile` | マルチショッププロファイル一覧・切替（切替はconfirm必須） | 不要 |
| `delete_item` / `delete_category` / `delete_variation` / `delete_item_image` / `remove_item_from_category` | 【危険】削除系（既定無効、対象ID一致確認必須） | `items.delete` 他 |
| `set_item_visibility` | 【危険】商品の公開・非公開切替（既定無効） | `items.publish` |
| `dispatch_order` / `cancel_order` | 【危険】注文発送・キャンセル（既定無効、購入者へメール送信） | `orders.dispatch` / `orders.cancel` |
| `update_order_amounts` / `update_order_customer_email` / `update_order_shipping_address` / `update_order_delivery_datetime` | 【危険】注文内容・メール・配送先・配送希望日時の更新（既定無効、マスキング維持） | `orders.update` |

書き込みは全て環境変数 `BASE_MCP_ENABLE_WRITE=1`（`true` でも可）と `confirm: true` が必要です（省略時は現在状態と影響のプレビューだけ返します）。削除・公開切替・発送・キャンセル・個人情報更新の危険操作12件は、さらにグループ別フラグ（`BASE_MCP_ENABLE_DELETE` / `BASE_MCP_ENABLE_PUBLISH` / `BASE_MCP_ENABLE_DISPATCH_CANCEL` / `BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE`）と対象IDの明示一致確認（`confirm_target_id`）が必須で、既定では全て無効です。実行は監査ログ（時刻・ツール・対象IDのみ、個人情報なし）に記録されます。全37エンドポイント中37件実装済みです。対応状況は [docs/api-coverage.md](docs/api-coverage.md)、危険操作の設計は [docs/design-dangerous-ops.md](docs/design-dangerous-ops.md)、改善候補の記録は [docs/limit-loop.md](docs/limit-loop.md) を参照してください。

一覧系ツールには `compact: true` の軽量出力（トークン節約）があります。

| `reorder_suggestions` / `slow_moving_items` / `export_orders_masked` / `bulk_price_adjust_preview` / `item_health_check` / `duplicate_variation_names` | 発注候補・滞留在庫・注文書き出し（個人情報なし）・価格変更プレビュー・商品健康診断・種類名重複検出（v0.0.21） | `items.read` 他 |
| `packing_slips_masked / sales_goal_gap / price_change_simulator / stock_allocation_plan / catalog_backup_manifest / item_copy_fix_preview` | 梱包明細・売上目標逆算・価格変更試算・在庫割当計画・完全性目録・商品文整形案（v0.0.22、成果物/計画のみ） | `items.read` 他 |
| `operations_calendar_plan / bundle_candidate_plan / repeat_interval_plan / markdown_clearance_plan / launch_readiness_checklist / shipping_capacity_plan` | 運営カレンダー・セット候補・リピート間隔・値下げ計画・発売準備・発送予測（v0.0.23、計画のみ） | `orders.read` 他 |
| `demand_forecast_plan / price_ladder_plan / customer_ltv_plan / seasonal_item_plan / revenue_concentration_plan / fulfillment_sla_plan` | 需要予測・価格階段・LTV・季節性・売上集中・発送SLA（v0.0.25、計画のみ） | `orders.read` 他 |
| `campaign_roi_plan / free_shipping_threshold_plan / assortment_gap_plan / inventory_turnover_plan / cohort_retention_plan / work_queue_plan` | 損益分岐・送料無料ライン・品揃え空白・在庫回転・コホート・優先作業キュー（v0.0.24、計画のみ） | `orders.read` 他 |
| `stocktake_sheet` / `duplicate_identifiers` / `uncategorized_items` / `price_outliers` / `variation_stock_gaps` / `safe_write_plan` / `sold_out_visible_items` / `zero_price_items` / `empty_categories` / `variation_price_spread` / `hidden_with_stock` / `dispatch_checklist` | 棚卸し表・商品コード重複/欠落・カテゴリ未設定・価格桁ミス疑い・種類在庫不整合・安全な書き込み計画（v0.0.20〜0.0.21、全て読み取り/計画のみ） | `items.read` 他 |

## 導入を助けるCLI（v0.0.17〜0.0.18）

```bash
npx -y base-mcp-jp --doctor          # 設定診断（接続なし、トークン値は表示しません。環境変数のタイプミスも検出）
npx -y base-mcp-jp --print-config=cursor        # claude-desktop / cursor / vscode / generic の読み取り専用設定JSONを表示
npx -y base-mcp-jp --verify-audit=<ファイル>     # 監査ログのハッシュチェーン検証
```

安全上限として `BASE_MCP_PROTECTED_ITEM_IDS=123,456`（保護商品は書き込み・危険操作で変更不可）と `BASE_MCP_MAX_WRITES_PER_SESSION=20`（1プロセスの確定書き込み上限）が使えます。

## 導入手順

### 1. Personal Access Token を発行する

1. [BASE Developers](https://developers.thebase.com) にログインします。
2. Personal Access Token を発行します。スコープは最小限の `user.read` / `items.read` / `orders.read` を推奨します（スコープと有効期限は発行後に変更できません）。
3. 発行されたトークンを控えます。**トークンをコードやGitリポジトリに書かないでください。**

### 2. MCPクライアントに登録する

npm公開済みです（`base-mcp-jp`）。**Node.js 20以上**が必要です。トークンなしで試す場合は `npx -y base-mcp-jp --mock`（`--mock` モード、架空データのみ・実APIに接続しません）で起動できます。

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
- 「未発送を古い順に教えて」
- 「原価500円、目標利益率30%で価格候補を出して」
- 「この商品の説明文の下書きを作って」

## 安全設計

- **トークンは環境変数のみ**：`BASE_ACCESS_TOKEN` から読み、ログ・エラー・戻り値に含めません。
- **危険操作は既定無効**：削除・公開切替・発送・キャンセル・個人情報更新は、グループ別フラグ＋`confirm: true`＋対象ID一致確認の三段階がそろったときだけ実行できます。実行前に対象の現在状態と影響を表示し、監査ログ（対象IDのみ）に記録します。
- **個人情報マスキング既定**：注文検索では氏名・住所・電話・メール・備考を伏せます。発送作業などで必要なときだけ `include_personal_info: true` を明示してください。
- **レート制限対応**：2027年1月から導入予定の「ショップ単位60リクエスト/分」を見越し、クライアント側で間隔を空け、429 のときは `Retry-After` を尊重して再試行します。
- **書き込みの二重実行防止（v0.0.13）**：自動再試行はGET（と注文検索）のみで、書き込み失敗は「結果不明」と明示して再送しません。呼び出し開始時に操作対象ショップを固定し、危険操作は実行直前に再照合して切替があれば中止します。API・Webhook送信にはタイムアウトがあります。
- **最小権限トークン推奨**：読み取りスコープだけのトークンを使えば、万一漏れても書き込みはできません。

- **業務別ツールプロファイル（v0.0.9）**：`--profile=catalog|orders|analytics|marketing` で業務に必要なツールだけを登録できます。`--readonly`（または `--profile=readonly`）では読み取り専用ツールだけになり、書き込み・通知・店舗切替は登録自体されません。環境変数 `BASE_MCP_TOOL_PROFILE` / `BASE_MCP_READONLY=1` でも指定できます。
- **PII自動マスキング（v0.0.9）**：`--mask-pii`（`BASE_MCP_MASK_PII=1`）で全ツール出力の氏名・連絡先・住所や、自由文中のメール・電話・郵便番号を伏せます。画面共有・録画時に使ってください。解除許可より優先されます。
- **Webhook受信（v0.0.9）**：`--webhook-receiver` で `127.0.0.1` のみに受信基盤を併走させ、イベントの重複排除と状態キャッシュができます。外部公開はしません。詳細は docs/webhook-receiver.md（公式Webhook仕様は未確認と明記）。
- **インジェクション防御・不変監査証跡（v0.0.10）**：商品説明・備考等の外部由来の自由文を全出力で走査し、隠し文字を除去、命令らしい文言には警告を付けます。危険操作の監査ログはファイル保存時にハッシュチェーン化され、書き換えを検知できます。詳細は docs/security-scheduler.md。
- **スケジュール自律実行（v0.0.10）**：`--scheduler=<設定JSON>` で在庫・未発送・売上チェックを時間駆動で併走させます。読み取り・集計のみで、書き込み・危険操作は設定できません。詳細は docs/security-scheduler.md。

## 開発

```bash
npm install
npm test        # モックテスト（実APIには接続しません）
npm run build   # dist/ へビルド
npm run dev     # tsx で直接起動（要 BASE_ACCESS_TOKEN）
node scripts/check-docs.mjs  # 版数・ツール数のdocs整合性チェック
node dist/index.js --version  # バージョン表示（未知のCLI引数はエラーで起動しません）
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
環境変数 `BASE_MCP_WEBHOOK_URL` にSlackまたはDiscordのIncoming Webhook URLを設定すると、`notify_low_stock`（在庫）・`notify_undispatched`（未発送）・`notify_daily_sales`（売上）を通知できます。各ツールは `dry_run` 既定trueで、送信には `confirm: true` と `dry_run: false` の両方が必要です。メンションは無効化され、長文は分割送信されます。Webhook URLはSlack/Discord公式ホストのhttpsのみ許可します。通知本文に注文者情報は含まれません。

## 多店舗
環境変数 `BASE_MCP_SHOPS` に店舗エイリアスをカンマ区切りで並べ、各トークンを `BASE_MCP_TOKEN_<エイリアス大文字>` に設定すると、`multi_shop_summary` で複数ショップの売上・未発送・在庫僅少を横断集計できます。

## 定期レポート
`scripts/daily-report.mjs` で売上・未発送・在庫僅少をcronやGitHub Actionsから定期通知できます。手順は [docs/scheduled-report.md](docs/scheduled-report.md) を参照してください。

## 活用事例
[docs/case-study.md](docs/case-study.md) に想定例と実事例テンプレートがあります。
