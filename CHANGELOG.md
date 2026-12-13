## 0.0.40 (2026-12-13)
- 候補384〜401: 通知プロファイル確認・モック実送信防止、キャンセル済み書き込み防止、Webhook受信のブラウザ注入防止、並び替えTOCTOU再照合、監査残留ロック回収、書き込み予算返却、API応答サイズ上限、コホート同月リピート、ID/名前衝突、存在しない種類の割当、四分位順位、季節見込み鮮度、種類在庫統一、明細等間隔抽出と商品上限開示、print-config貼り付け先、.mcpb手順・除外、開発Node要件・定期レポートbin。新規ツールなし、138ツール維持

## 0.0.39 (2026-12-13)
- 内部資料（事業設計・未公開下書き・改善候補記録等）を公開リポジトリから分離し、docs/ は利用者向けのみに整理。check-docsに未掲載docs検出を追加
- 候補373〜383: defaultプロファイル解決失敗fail-closed、PII正規化、通知confirm_profile、監査追記失敗時の成功維持、結果上限、親/種類在庫二重割当、休眠基準日、季節部分月、Windows/Codex設定、manifest readonly・CI検査、明細キャンセル枠。

# Changelog

## 0.0.38 (2026-12-13)
- 候補361〜372: 季節見込みの過去期間0埋め、発送チェックリスト古い順、価格階段の逆転段、カタログ目録ハッシュ全体化、多店舗合計の部分集計明示、同名別商品の滞留誤認、マスキング接尾辞・隠し文字キー・050番号、監査アンカー削除検知と洗浄防止、Webhook SlackメンションとURL厳密化、出力ガード深さ上限とResources結果上限、SIGTERM登録復活、プロファイル外Prompt非登録と通知annotations統一。新規ツールなし、138ツール維持

## 0.0.37 (2026-12-13)
- 候補351〜360: defaultプロファイル表示と実対象の一致、空白トークン混線防止、書き込みスナップショット実取得、予算返却の先頭一致化、picking_list古い順・未発送定義統一、count総数化、cohort不正日付、季節見込みの空白月0埋め、空クエリ・カテゴリ売上、--verify-audit未存在fail-closed。新規ツールなし、138ツール維持

## 0.0.36 (2026-12-13)
- 候補341〜350: 未発送定義統一、種類別在庫割当、数量0・キャンセル明細除外、notify_daily_sales既定7日、危険操作現在状態noCache、stdin EOF応答flush待ち。

## 0.0.35 (2026-12-13)
- 候補331〜340: Webhook受信の切断時終了、doctor誤判定と終了コード、self-test実検査、プロンプトのreadonly整合、単発モード併用拒否、daily-reportのCLI・未発送定義・Webhook判定、発送SLAの配送希望日誤用是正、文書版数是正。新規ツールなし、138ツール維持

## 0.0.34 (2026-12-13)
- 候補319〜330: 書き込み予算の予約方式化（並行突破・内部値のAPI混入・ブロック時消費を是正）、adjust_stock再照合のキャッシュバイパス、shop_memoスナップショットの本文非返却、監査ログへのプロファイル記録、update_order_amountsの上限・参照整合・最終合計目安、プロファイル定義エラーでの値非表示、運営カレンダー曜日出現回数と需要予測分割の是正、未発送定義の調停、ピッキング合計の種類別化、CLI単発モード排他、doctor診断拡充とREADME正確化。新規ツールなし、138ツール維持

## 0.0.33 (2026-12-13)
- 候補309〜318: 注文系危険操作の実行直前再照合（TOCTOU）と前提statusブロック、書き込み予算の件数換算漏れ（CSV・content_types・order_line_ids）とdry-run/ブロック時の予算非消費、監査ログの多重プロセス排他・末尾アンカー・破損時fail-closed・intent/unknown区分、配送先文字列上限と配送時刻範囲検証、引数説明の補完、npm説明文・キーワード、検証限界の明記、docs案内とRelease文テンプレート。新規ツールなし、138ツール維持

## 0.0.32 (2026-12-13)
- 候補299〜304: bundle lift母集団統一、fulfillment_aging発送済み除外、picking_listキャンセル・数量0明細除外、inventory_turnover合計を全件化、中央値定義の横展開統一、マスキング深いネスト対策。新規ツールなし、138ツール維持

## 0.0.31 (2026-12-13)
- 候補289〜298: --mask-piiを通常マスキングと合成し弱い経路を解消、Webhook /events認証・Host検証・空secret拒否、boolean環境変数の不正値をfail-closed化しdoctor診断を拡充、実形状フィールド（categories/subtotal/item_count/キャンセル明細）是正、CSV数式対策の共通化と負数保持、CSV物理行番号と閉じ引用符後ゴミのエラー化、中央値・コホート・曜日分母・リフト値の定義統一、check-docs強化と文書矛盾是正、npm同梱物の自己完結化、明細取得対象の是正（発注候補・滞留在庫・梱包・在庫割当）。新規ツールなし、138ツール維持

## 0.0.30 (2026-12-13)
- 候補275〜288: 注文正規化で点数・送料・小計を合成しキャンセル明細を集計から除外、スケジューラのinterval上限・実形状対応・マスキング表記揺れ/自由文、並び替え部分指定と明細キャンセル迂回の防止、書き込み予算の件数換算、本文タイムアウトの結果不明化、ページング不明時のtruncated、キャッシュ重複排除/複製、CLI・送信先・トークンの厳密化、翌月見込みと需要予測の基準是正。新規ツールなし。empty_categoriesの公式パス是正、inflight世代ガード、shop_insights等の打ち切り開示、接続失敗のエラー率反映も追加

## 0.0.29 (2026-12-13)
- 実API注文形状（amounts/lines/delivery）の正規化アダプタを追加し、計画系集計が実データで0/空になる欠陥を是正
- 運営カレンダーの週数恒等式、JST日・月ずれ、需要予測の分割点を是正
- CSV検証を厳密化（空価格・16進・未閉じ引用符・重複ヘッダー）、保護IDのentries迂回を防止
- マスキングの表記揺れ・電話形式、安全系環境変数のfail-closed、プロファイル衝突・送信先固定
- ページネーション重複排除、読み取り専用検索でのキャッシュ全消去是正、危険操作の入力上限

## 0.0.28 (2026-12-13)
- 候補255〜262: キャッシュ世代ガード（書き込み前のGETが古い値を再キャッシュしない）、注文明細取得の失敗・上限開示（details_stats、9ツール）、best_sellers/category_insightsの明細上限開示、個別商品ツール8件の走査上限meta、picking_listの明細上限開示、運営カレンダーの曜日をJST化、shop_overviewの件数開示、接続失敗も平均応答時間に算入、check-docsへcatch{}禁止検査。計138ツール（新規ツールなし）。候補263〜264は見送り
## 0.0.27 (2026-12-13)

- 候補245〜253: 途中集計の未開示を是正（notify_undispatched / multi_shop_summary / category_insights の truncated、practicalItemTool系・empty_categories の items_truncated_possible、picking_list の details_failed、スケジューラ本日売上の途中集計、Resources items の切り捨て可能性）。check-docsに truncated 破棄の機械検査を追加。新規ツールなし（138ツール維持）。候補254は見送り

## 0.0.26 (2026-12-13)
- 候補235〜240: 業務別プロファイル割当漏れ19件是正、recommend_toolsヒント追加とプロファイル外推奨の除外、商品走査の切り捨て可能性明示、check-docsへプロファイル網羅検査追加、モック注文へ集計用フィールド追加（新規ツールなし、計138ツール維持）。候補241〜244は見送り

## 0.0.25 (2026-12-13)
- 候補225〜230: demand_forecast_plan / price_ladder_plan / customer_ltv_plan / seasonal_item_plan / revenue_concentration_plan / fulfillment_sla_plan（計画・実測のみ、個人情報なし。計138ツール）。候補231〜234は見送り

## 0.0.24 (2026-12-13)
- 候補215〜220: campaign_roi_plan / free_shipping_threshold_plan / assortment_gap_plan / inventory_turnover_plan / cohort_retention_plan / work_queue_plan（計画のみ、個人情報なし。計132ツール）。候補221〜224は見送り

## 0.0.23 (2026-12-13)
- 候補205〜210: operations_calendar_plan / bundle_candidate_plan / repeat_interval_plan / markdown_clearance_plan / launch_readiness_checklist / shipping_capacity_plan（計画・予測のみ、個人情報なし。計126ツール）。候補211〜214は見送り

## 0.0.22 (2026-12-13)
- 候補195〜200: packing_slips_masked / sales_goal_gap / price_change_simulator / stock_allocation_plan / catalog_backup_manifest / item_copy_fix_preview（検出ではなく成果物・計画・シミュレーション、全て読み取り/生成のみ、個人情報なし。計120ツール）。候補201〜204は見送り

## 0.0.21 (2026-12-13)
- 候補185〜190: sold_out_visible_items / zero_price_items / empty_categories / variation_price_spread / hidden_with_stock / dispatch_checklist（全て読み取りのみ、自動修正・実行なし、個人情報なし。計110ツール）。候補191〜194は見送り

## 0.0.20 (2026-12-13)
- 候補175〜180: stocktake_sheet / duplicate_identifiers / uncategorized_items / price_outliers / variation_stock_gaps / safe_write_plan（全て読み取り/計画のみ、自動修正・実行なし。計108ツール）。候補181〜184は見送り

## 0.0.19 (2026-12-13)
- 候補165〜170: reorder_suggestions / slow_moving_items / export_orders_masked / bulk_price_adjust_preview / item_health_check / duplicate_variation_names（全て読み取りのみ、個人情報なし）

## 0.0.18 (2026-12-13)
- 候補153〜160実装：BASE_ACCESS_TOKEN_FILE、--print-config対応クライアント追加、--self-test、import_item_csv_drafts、diff_catalog_preview、picking_list、BASE_MCP_PROTECTED_CATEGORY_IDS、BASE_MCP_MAX_RESULT_CHARS（計96ツール）。候補161〜164は見送り

## 0.0.17 (2026-12-13)
- 候補141〜148実装（分析の水増しではなく実用・安全・導入）：`--doctor`（設定診断・環境変数タイプミス検出・トークン非表示）、`--print-config`（クライアント別読み取り専用設定JSON）、`export_catalog`（JSON/CSV書き出し・数式インジェクション対策）、`clone_item_draft`（非公開複製・在庫既定0・商品コード非複製）、`adjust_stock`（expected_stock照合・競合/マイナス防止）、`validate_item_csv`（登録前CSV検証）、`BASE_MCP_PROTECTED_ITEM_IDS`（保護商品）、`BASE_MCP_MAX_WRITES_PER_SESSION`（書き込み上限）、`clear_cache`、`--verify-audit`（計93ツール）
- 候補149〜152は秘密情報・副作用・供給網リスクで見送り

## 0.0.16 (2026-12-13)
- 候補131〜136実装：stock_level_distribution/price_ending_analysis/shipping_by_subtotal_band/inventory_by_visibility/variation_stock_distribution/title_keyword_frequency（計88ツール）。候補137〜140は公式API不在・個人情報面で見送り。

## 0.0.15 (2026-12-13)
- 候補121〜126実装：order_status_breakdown/cancellation_analysis/item_visibility_summary/image_coverage/title_length_distribution/variation_coverage（計82ツール）。候補127〜130は公式API不在・個人情報面で見送り。

## 0.0.14 (2026-12-13)
- 候補111〜116実装：order_value_distribution/shipping_fee_analysis/order_item_count_distribution/variation_imbalance/stock_concentration/description_length_distribution（計76ツール）。候補117〜120は公式API不在等で見送り。

## 0.0.13 (2026-12-13)
- 候補101〜106実装：item_data_quality/inventory_valuation/duplicate_items/price_distribution/fulfillment_aging/search_items_local（計70ツール）

## 0.0.12 (2026-12-13)
- 安全性・信頼性の改善候補82〜100を番号順に実装
- プロファイル競合防止：呼び出し開始時にclient/profileを固定し、危険操作は実行直前に再照合して切替があれば中止
- 非冪等書き込みの自動再試行を禁止（再試行はGETと注文検索のみ、書き込み失敗は結果不明を明示）。API/Webhook送信タイムアウト、Retry-After上限60秒＋HTTP-date対応、非JSON応答のエラー化
- shop_overviewの注文取得をPOST /api/orders/searchへ修正し失敗を握り潰さない（取得上限を注記）。Resources/get_shopへマスキング・インジェクション防御を適用し、get_shopのメールは既定非表示
- notify_*はconfirm必須・dry_run既定trueにし、メンション無効化・長文分割・Webhook URLのhttps＋公式ホスト限定を追加
- マスキング強化（数値・配列・キー大文字小文字・name/prefecture等の個人文脈）、顧客ハッシュにプロセス内ランダム塩HMAC、エラー文・オブジェクトキーのインジェクション走査とexcerpt再掲廃止
- 未知CLI引数はfail-closed、環境変数フラグはtrue/1両対応、--version追加。DELETE後キャッシュ無効化とキャッシュ件数上限、日付引数の実在日付・期間検証、スケジューラのJST判定
- integration-test修正（orders/search・タイムアウト・本文検証・明示スキップ）、stdio起動テストをdist起動へ高速化、docs整合性チェック scripts/check-docs.mjs、SECURITY.md/CONTRIBUTING.md追加、server.jsonメタデータ完成（websiteUrl・環境変数全件、description100文字以内）
- 計64ツール＋Prompts8件＋Resources4件（ツール数変更なし）。npm公開済み、Node.js 20以上

## 0.0.11 (2026-12-13)
- 外部評価の改善指摘71〜81を取り込み：TTLキャッシュ（注文は鮮度優先で無効）、指数バックオフ＋ジッター、list_itemsのfields選択、差分返却、一括部分成功の明示、インジェクション誤検出/見逃しコーパステスト、実API統合テスト（読み取りのみ・opt-in）
- 新ツール3件：recommend_tools（自動選択補助）、server_metrics（可観測性）、shop_overview（統合実行）。新規ツールは{ok,data,meta}統一形式
- 計64ツール＋Prompts8件＋Resources4件、テスト113件。npm公開済み（v0.0.10〜）

## 0.0.10 (2026-12-13)
- 判定10の新規候補58〜70を処理（限界連続回数はリセット）：間接プロンプトインジェクション防御層（#60、全出力走査・隠し文字除去・命令文言検知と警告付与）と監査ログのハッシュチェーン化（#60、改竄検知検証付き）、時間駆動スケジュール自律実行 `--scheduler`（#61、ローカル実装・読み取りと集計のみ・書き込みと危険操作は設定時点で拒否）
- #64〜#70は理由を記録して見送り。計61ツール＋Prompts8件＋Resources4件、テスト107件。npm未公開

## 0.0.9 (2026-12-13)
- 判定7の新規候補53〜57を実装：業務別ツールプロファイル分割 `--profile=catalog|orders|analytics|marketing|readonly` とRead-Only安全モード `--readonly`（#53、プロファイル外・書き込み系は登録自体しない）、PII自動マスキング `--mask-pii`（#54、全出力対象・UNMASKより優先）、Webhook受信基盤 `--webhook-receiver`（#56、127.0.0.1のみ・重複排除・状態キャッシュ・任意HMAC署名。公式Webhook仕様は未確認と明記）
- 計61ツール＋Prompts8件＋Resources4件、テスト99件

## 0.0.8 (2026-12-13)
- 判定6の新規候補47〜52を実装：Resources 4件＋危険操作のElicitation確認（#47、非対応クライアントは従来確認で後方互換）、書き込み前スナップショット＆undo手順（#48、戻せない操作はundo不可と明記）、--mockモードと.mcpb用manifest（#49、実パックは未検証）、マルチショッププロファイル切替 `list_shop_profiles`／`switch_shop_profile` と書き込み時のconfirm_profile必須（#50）
- マルチMCP連携レシピ集 docs/recipes.md（#52、会計・法務・通知×各2件）
- 計61ツール＋Prompts8件＋Resources4件、テスト86件

## 0.0.7 (2026-12-13)
- 限界ループ候補46件を番号順に実装：セットアップ診断 `setup_diagnosis`＋対話式案内 docs/setup-guide.md（#1）、休眠顧客抽出 `dormant_customers`（#18）、告知文案材料 `draft_sns_post`（#34、投稿はしない）、画像一括 `bulk_add_item_images`（#35、ファイル送信は利用者側）
- 検証ショップで読み取り系8件を実測（#10、書き込み・危険操作は未実行）
- API仕様差分検知 scripts/check-api-spec.mjs（#36、公式37件と差分なしを確認）
- 計59ツール＋Prompts8件、テスト73件。npm公開（#3）はアカウント登録の本人ブラウザ経路待ち、公式レジストリ（#45）・下流掲載（#46）はnpm公開後、YouTube・X（#44）は見送り

## 0.0.6 (2026-12-13)
- 残り12エンドポイントを危険操作として実装し、公式全37件中37件に到達（計54ツール＋Prompts8件、テスト58件）
- 危険操作は既定で全て無効。実行にはグループ別フラグ（削除／公開切替／キャンセル・発送／個人情報更新）＋`BASE_MCP_ENABLE_WRITE=1`＋`confirm: true`＋`confirm_target_id` への対象IDの正確な再入力が必須。省略時は現在状態と差分・影響のプレビューだけ返す
- 注文系の入出力は常にマスキングし、監査ログ（時刻・ツール・グループ・対象ID・結果のみ）にも個人情報・伝票番号・コメントを残さない。204応答では再送せず状態確認を案内
- 設計書 `docs/design-dangerous-ops.md` を追加

## 0.0.5 (2026-12-13)
- 名前を `base-mcp-jp` に全部統一（リポジトリ・Pages・npm・レジストリ名）、SEO参照を新URLへ更新
- 種類・画像・カテゴリ編集を追加：`add_variation`・`update_variation`・`reorder_variations`・`create_upload_url`・`add_item_image`・`reorder_item_images`・`update_category`・`add_item_to_category`・`reorder_item`・`reorder_category`（全て要有効化＋confirm、dry-run既定）
- 一括操作を追加：`bulk_update_stock`（最大50件）・`bulk_create_item_drafts`（最大20件・非公開固定）。成否を個別に返す（計42ツール＋Prompts8件）
- 公式全37エンドポイント中、実装済みは25件に拡大。削除・公開切替・発送・キャンセル・個人情報更新は意図的未公開のまま
- 英語版README（README.en.md）とSEO記事2本（種類・画像管理／一括登録）を追加

## 0.0.4 (2026-12-13)
- 読み取りAPI追加：`get_order`（マスキング既定）・`list_item_images`・`list_item_variations`・`get_category`・`list_delivery_companies`（計30ツール＋Prompts8件）
- 安全な書き込み追加：`update_stock`・`update_item`・`create_category`・`set_shop_memo`（全て要有効化＋confirm、dry-run既定）
- 分析追加：`best_sellers`（売れ筋・死に筋）・`category_insights`・`campaign_report`・`seasonal_forecast`・`sales_report`（Markdown/CSV）・`competitor_price_check`
- 定期レポート `scripts/daily-report.mjs`（cron/GitHub Actions例付き）、デモGIF、活用事例テンプレート、全37エンドポイント対応表 `docs/api-coverage.md`

## 0.0.3 (2026-12-12)
- `notify_undispatched`（未発送アラート通知）・`notify_daily_sales`（売上レポート通知）を追加。通知系は dry_run 対応、個人情報を含めない
- `multi_shop_summary`（多店舗横断集計）を追加
- `suggest_item_copy`（商品説明・SEOタイトル補助）・`suggest_price`（価格提案）を追加
- `customer_insights`（リピーター分析、ハッシュ化IDのみ）を追加
- MCP Promptsに `undispatched_check` / `pricing_help` / `copy_help` を追加（計6件）

## 0.0.2 (2026-12-12)
- `shop_insights`（分析・改善提案）を追加
- `create_item_draft`（非公開固定・二段階確認）を追加
- `compact` 軽量出力（トークン節約）とJSON出力の圧縮
- MCP Promptsに `shop_improvement` を追加
- npm / MCPレジストリ公開準備（server.json、mcpName）
- Pages canonicalを `https://5himq.github.io/base-mcp-jp/` へ更新

## 0.0.1 (2026-12-12)
- 初版。読み取り専用7ツール、売上集計、在庫僅少抽出、マスキング既定
