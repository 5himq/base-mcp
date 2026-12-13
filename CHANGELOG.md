# Changelog

## 0.12.0 (2026-12-13)
- 安全性・信頼性の改善候補82〜100を番号順に実装（docs/limit-loop.md）
- プロファイル競合防止：呼び出し開始時にclient/profileを固定し、危険操作は実行直前に再照合して切替があれば中止
- 非冪等書き込みの自動再試行を禁止（再試行はGETと注文検索のみ、書き込み失敗は結果不明を明示）。API/Webhook送信タイムアウト、Retry-After上限60秒＋HTTP-date対応、非JSON応答のエラー化
- shop_overviewの注文取得をPOST /api/orders/searchへ修正し失敗を握り潰さない（取得上限を注記）。Resources/get_shopへマスキング・インジェクション防御を適用し、get_shopのメールは既定非表示
- notify_*はconfirm必須・dry_run既定trueにし、メンション無効化・長文分割・Webhook URLのhttps＋公式ホスト限定を追加
- マスキング強化（数値・配列・キー大文字小文字・name/prefecture等の個人文脈）、顧客ハッシュにプロセス内ランダム塩HMAC、エラー文・オブジェクトキーのインジェクション走査とexcerpt再掲廃止
- 未知CLI引数はfail-closed、環境変数フラグはtrue/1両対応、--version追加。DELETE後キャッシュ無効化とキャッシュ件数上限、日付引数の実在日付・期間検証、スケジューラのJST判定
- integration-test修正（orders/search・タイムアウト・本文検証・明示スキップ）、stdio起動テストをdist起動へ高速化、docs整合性チェック scripts/check-docs.mjs、SECURITY.md/CONTRIBUTING.md追加、server.jsonメタデータ完成（websiteUrl・環境変数全件、description100文字以内）
- 計64ツール＋Prompts8件＋Resources4件（ツール数変更なし）。npm公開済み、Node.js 20以上

## 0.11.0 (2026-12-13)
- 外部評価の改善指摘71〜81を取り込み：TTLキャッシュ（注文は鮮度優先で無効）、指数バックオフ＋ジッター、list_itemsのfields選択、差分返却、一括部分成功の明示、インジェクション誤検出/見逃しコーパステスト、実API統合テスト（読み取りのみ・opt-in）
- 新ツール3件：recommend_tools（自動選択補助）、server_metrics（可観測性）、shop_overview（統合実行）。新規ツールは{ok,data,meta}統一形式
- 計64ツール＋Prompts8件＋Resources4件、テスト113件。npm公開済み（v0.10.0〜）

## 0.10.0 (2026-12-13)
- 判定10の新規候補58〜70を処理（限界連続回数はリセット）：間接プロンプトインジェクション防御層（#60、全出力走査・隠し文字除去・命令文言検知と警告付与）と監査ログのハッシュチェーン化（#60、改竄検知検証付き）、時間駆動スケジュール自律実行 `--scheduler`（#61、ローカル実装・読み取りと集計のみ・書き込みと危険操作は設定時点で拒否）
- B2B導入支援パッケージ設計 docs/b2b-package.md（#58、販売開始なし）、法人調達対応パック docs/enterprise-procurement.md（#59）、賠償責任保険とBCP条件整理 docs/insurance-bcp.md（#62、加入なし）、OEM・代理店モデル設計 docs/oem-reseller.md（#63）
- #64〜#70は理由を記録して見送り（docs/limit-loop.md）。計61ツール＋Prompts8件＋Resources4件、テスト107件。npm未公開

## 0.9.0 (2026-12-13)
- 判定7の新規候補53〜57を実装：業務別ツールプロファイル分割 `--profile=catalog|orders|analytics|marketing|readonly` とRead-Only安全モード `--readonly`（#53、プロファイル外・書き込み系は登録自体しない）、PII自動マスキング `--mask-pii`（#54、全出力対象・UNMASKより優先）、Webhook受信基盤 `--webhook-receiver`（#56、127.0.0.1のみ・重複排除・状態キャッシュ・任意HMAC署名。公式Webhook仕様は未確認と明記）
- BASE Apps正式掲載は公式ヘルプで「申請や公募を行っていない」を確認し、要件調査・申請準備・再開条件を docs/base-apps-listing.md に整理（#55、申請提出なし）
- マネージドRemote MCPフリーミアム課金／有償導入支援の事業モデル・価格案・導線案を docs/managed-remote-pricing.md に設計（#57、課金開始・対外提示なし）
- 計61ツール＋Prompts8件＋Resources4件、テスト99件

## 0.8.0 (2026-12-13)
- 判定6の新規候補47〜52を実装：Resources 4件＋危険操作のElicitation確認（#47、非対応クライアントは従来確認で後方互換）、書き込み前スナップショット＆undo手順（#48、戻せない操作はundo不可と明記）、--mockモードと.mcpb用manifest（#49、実パックは未検証）、マルチショッププロファイル切替 `list_shop_profiles`／`switch_shop_profile` と書き込み時のconfirm_profile必須（#50）
- Remote MCP＋公式化の設計と切り分け docs/remote-mcp-design.md（#51、設計のみ）、マルチMCP連携レシピ集 docs/recipes.md（#52、会計・法務・通知×各2件）
- 計61ツール＋Prompts8件＋Resources4件、テスト86件

## 0.7.0 (2026-12-13)
- 限界ループ候補46件を番号順に実装：セットアップ診断 `setup_diagnosis`＋対話式案内 docs/setup-guide.md（#1）、休眠顧客抽出 `dormant_customers`（#18）、告知文案材料 `draft_sns_post`（#34、投稿はしない）、画像一括 `bulk_add_item_images`（#35、ファイル送信は利用者側）
- 検証ショップで読み取り系8件を実測し docs/verification-log.md を追加（#10、書き込み・危険操作は未実行）
- 記事下書き9本の事実更新（Hydrogen添削待ち・未公開、#21・#23）、活用事例を検証ショップ実測ベースへ更新（#24）、掲載候補リスト docs/backlink-candidates.md（#25、外部投稿なし）、API仕様差分検知 scripts/check-api-spec.mjs（#36、公式37件と差分なしを確認）
- 計59ツール＋Prompts8件、テスト73件。npm公開（#3）はアカウント登録の本人ブラウザ経路待ち、公式レジストリ（#45）・下流掲載（#46）はnpm公開後、YouTube・X（#44）は見送り

## 0.6.0 (2026-12-13)
- 残り12エンドポイントを危険操作として実装し、公式全37件中37件に到達（計54ツール＋Prompts8件、テスト58件）
- 危険操作は既定で全て無効。実行にはグループ別フラグ（削除／公開切替／キャンセル・発送／個人情報更新）＋`BASE_MCP_ENABLE_WRITE=1`＋`confirm: true`＋`confirm_target_id` への対象IDの正確な再入力が必須。省略時は現在状態と差分・影響のプレビューだけ返す
- 注文系の入出力は常にマスキングし、監査ログ（時刻・ツール・グループ・対象ID・結果のみ）にも個人情報・伝票番号・コメントを残さない。204応答では再送せず状態確認を案内
- 設計書 `docs/design-dangerous-ops.md` と、限界ループ候補46件の一覧 `docs/limit-loop.md` を追加

## 0.5.0 (2026-12-13)
- 名前を `base-mcp-jp` に全部統一（リポジトリ・Pages・npm・レジストリ名）、SEO参照を新URLへ更新
- 種類・画像・カテゴリ編集を追加：`add_variation`・`update_variation`・`reorder_variations`・`create_upload_url`・`add_item_image`・`reorder_item_images`・`update_category`・`add_item_to_category`・`reorder_item`・`reorder_category`（全て要有効化＋confirm、dry-run既定）
- 一括操作を追加：`bulk_update_stock`（最大50件）・`bulk_create_item_drafts`（最大20件・非公開固定）。成否を個別に返す（計42ツール＋Prompts8件）
- 公式全37エンドポイント中、実装済みは25件に拡大。削除・公開切替・発送・キャンセル・個人情報更新は意図的未公開のまま
- 英語版README（README.en.md）とSEO記事2本（種類・画像管理／一括登録）を追加

## 0.4.0 (2026-12-13)
- 読み取りAPI追加：`get_order`（マスキング既定）・`list_item_images`・`list_item_variations`・`get_category`・`list_delivery_companies`（計30ツール＋Prompts8件）
- 安全な書き込み追加：`update_stock`・`update_item`・`create_category`・`set_shop_memo`（全て要有効化＋confirm、dry-run既定）
- 分析追加：`best_sellers`（売れ筋・死に筋）・`category_insights`・`campaign_report`・`seasonal_forecast`・`sales_report`（Markdown/CSV）・`competitor_price_check`
- 定期レポート `scripts/daily-report.mjs`（cron/GitHub Actions例付き）、デモGIF、活用事例テンプレート、全37エンドポイント対応表 `docs/api-coverage.md`

## 0.3.0 (2026-12-12)
- `notify_undispatched`（未発送アラート通知）・`notify_daily_sales`（売上レポート通知）を追加。通知系は dry_run 対応、個人情報を含めない
- `multi_shop_summary`（多店舗横断集計）を追加
- `suggest_item_copy`（商品説明・SEOタイトル補助）・`suggest_price`（価格提案）を追加
- `customer_insights`（リピーター分析、ハッシュ化IDのみ）を追加
- MCP Promptsに `undispatched_check` / `pricing_help` / `copy_help` を追加（計6件）
- SEO記事下書きと比較ページを docs/articles/ に追加

## 0.2.0 (2026-12-12)
- `shop_insights`（分析・改善提案）を追加
- `create_item_draft`（非公開固定・二段階確認）を追加
- `compact` 軽量出力（トークン節約）とJSON出力の圧縮
- MCP Promptsに `shop_improvement` を追加
- npm / MCPレジストリ公開準備（server.json、mcpName、公開チェックリスト）
- Pages canonicalを `https://5himq.github.io/base-mcp-jp/` へ更新

## 0.1.0 (2026-12-12)
- 初版。読み取り専用7ツール、売上集計、在庫僅少抽出、マスキング既定
