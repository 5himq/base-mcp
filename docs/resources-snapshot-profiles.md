# Resources／Elicitation・スナップショット＆undo・マルチショッププロファイル（#47・#48・#50）

## #47 MCP Resources（読み取りのみ）

ツールとは別に、参照用リソースを登録しています。いずれも読み取りのみで、個人情報は含みません。現在のプロファイル（後述）のショップが対象です。

| URI | 内容 |
| --- | --- |
| `base://shop` | ショップ名・公開URLのみ（アカウントのメールアドレス等は含めない） |
| `base://items` | 商品一覧（最大100件、説明文・画像等を落とした軽量版） |
| `base://categories` | カテゴリ一覧 |
| `base://items/{item_id}` | 商品詳細（軽量版）。例: `base://items/101` |

出力には `active_profile` と `mock_mode` が含まれ、どのショップの・実データかどうかが分かるようになっています。

## #47 Elicitation（危険操作の実行直前確認）

`@modelcontextprotocol/sdk` 1.32.2 は Elicitation に対応しており（`server.elicitInput`、form モード）、本サーバーでは危険操作12件の実行直前確認に使っています。

- クライアントが `elicitation` capability を宣言している場合: 既存のゲート（グループ別フラグ＋`confirm:true`＋`confirm_target_id` 一致）を全て通過した後、実行直前に利用者本人へ「対象IDの再入力」と「取り消し可否の理解チェック」を求めます。承認・一致するまで実行しません（fail-closed）。キャンセル・拒否・不一致・Elicitation 自体のエラーでは実行しません。
- クライアントが非対応の場合: 従来どおり `confirm_target_id` の明示一致のみで実行します（後方互換。代替手段は既存の対象ID一致確認です）。
- 誤動作するクライアント向けに、環境変数 `BASE_MCP_DISABLE_ELICITATION=1` で無効化できます。その場合も `confirm_target_id` 一致は必須のままです。
- 確認メッセージには対象ID・プロファイル名・undo可否を含めます。個人情報は含めません。

## #48 書き込み前自動スナップショット＆undo

書き込み系ツールは、実行前に現在状態を取得し、結果に `snapshot`（変更前状態・undo可否・戻し用ツール呼び出し `undo_tool_call`）と `undo_instructions`（戻し方）を含めます。dry-run プレビューにも原則含めます（取得失敗時は `snapshot_error` を添えてプレビュー自体は返します。実行時は取得失敗で書き込み自体を中止します）。

戻せる操作の例:

- `update_item`（価格含む）: 変更項目の現在値と、戻し用 `update_item` 引数。ただし価格変更で解除されたセール割引は、価格を戻しても復元されません（注意書き付き）。
- `update_stock` / `bulk_update_stock`: 変更前在庫（種類別含む）と戻し用引数。在庫は絶対値設定のため、その間に注文で在庫が動いた場合は戻す前に再確認が必要です。
- `update_category` / `update_variation` / `reorder_variations` / `reorder_item_images` / `set_shop_memo` / `add_item_to_category`: 変更前値・並び順・所属有無と戻し手順。`add_item_to_category` の戻しは危険操作 `remove_item_from_category` が必要です。
- 作成系（`create_item_draft` / `create_category` / `add_variation` / `add_item_image` / 一括作成）: 「作成前は存在しなかった」ことと、消す場合の削除ツール（危険操作・既定無効）を案内します。
- `set_item_visibility` / `remove_item_from_category`（危険操作だが可逆）: `undoable: true`。

戻せない操作は `undoable: false` と「undo不可」を明記します:

- 削除系（商品・カテゴリ・種類・画像）、`dispatch_order`、`cancel_order`: 完全に戻せません。`snapshot.before` は変更前状態の記録としてのみ使えます。
- 注文金額・メール・配送先・配送希望日時の更新: 値は再設定できても、購入者へ送られた通知メールや決済金額の変更は取り消せません（「undo不可（一部のみ戻せます）」と明記）。
- 注文系スナップショットはマスキング済みの現在状態だけを含み、個人情報は含みません。

`undo_tool_call` には `confirm` を含めていません。戻すときも通常どおり dry-run → `confirm=true`（プロファイル定義時は `confirm_profile` も）の手順を踏んでください。

## #50 マルチショッププロファイル

複数ショップを「名前 → トークンを入れた環境変数名」の対応で定義し、操作対象を切り替えます。トークンの値自体は保持も表示もしません（一覧では有無のみ）。

定義方法（優先順）:

```bash
# 形式1: 明示定義
BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"
BASE_MCP_TOKEN_SUB=<subショップのトークン>

# 形式2: 既存の多店舗設定（multi_shop_summary と共通）
BASE_MCP_SHOPS="main,sub"
BASE_MCP_TOKEN_MAIN=<mainのトークン>
BASE_MCP_TOKEN_SUB=<subのトークン>
```

- 未定義時は既定トークン（`BASE_ACCESS_TOKEN`）の `default` のみです。
- `list_shop_profiles`: 定義一覧・現在の操作対象（active）・トークン有無を返します。
- `switch_shop_profile`: 操作対象を切り替えます。`confirm=true` がない限りプレビューだけで切り替えません。切替後は全ツールと Resources が切替先ショップを対象にします。`default` で既定トークンへ戻れます。
- `multi_shop_summary` は同じ定義を使います（`BASE_MCP_PROFILES` 優先、無ければ `BASE_MCP_SHOPS`）。

### 誤爆防止の安全策

プロファイル切替は「意図しないショップへ書き込む」事故の温床になるため、次の対策を入れています。

1. 切替自体に `confirm=true` が必須（プレビューで現在地と切替先を表示）。
2. プロファイルが定義されている場合、全ての書き込み実行（通常の書き込み・一括・危険操作）に `confirm_profile` への現在プロファイル名の明示一致が必須です。一致しない場合は実行せず、現在のプロファイル名を案内します。単一ショップ（未定義）では従来どおり要求しません。
3. 危険操作のプレビュー・実行結果、Resources、`multi_shop_summary`、`setup_diagnosis` に `active_profile` を含め、常に対象ショップを確認できます。
4. Elicitation 対応クライアントでは、危険操作の確認メッセージにもプロファイル名が表示されます。

書き込み前には `list_shop_profiles` で active を確認する運用を推奨します。
