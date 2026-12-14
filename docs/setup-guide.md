# セットアップ案内（質問形式）

base-mcp-jp の導入で詰まる場所は、だいたい「トークンの発行」「スコープの選び方」「MCPクライアントへの設定」の3か所です。
この文書は質問に答えていく形で進めます。途中でエラーが出たら、AIに「セットアップ診断をして」と頼んでください。
`setup_diagnosis` ツールが、トークンの値や個人情報を一切出さずに、失敗理由を分類して次の一手を示します。

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）を利用しており、仕様は予告なく変わる場合があります。

## Q0. 必要なものはそろっていますか？

- BASEのショップ
- Node.js 20以上（ターミナルで `node --version` を実行して確認）
- MCPに対応したAI（対応したAIならどれでも使えます。AIサービス側の料金・利用条件は別途かかります）
- BASEのPersonal Access Token（Q3で発行します。モックだけ試す場合は不要です）
- 設定ファイルを編集できる環境

AIが読んだ商品・注文の要約は、利用するAIサービスへ渡ります。購入者情報は既定で伏せますが、AIサービスのデータ取扱いも確認してください。

## Q1. BASEのショップはありますか？

- **はい** → Q2へ。
- **いいえ** → まず [BASE](https://thebase.com) でショップを作成してください。このツールは既存ショップの運営支援用で、ショップ自体は作れません。

## Q2. AIに何をさせたいですか？（スコープ選び）

Personal Access Token のスコープは**発行後に変更できません**。足りなければ新しいトークンを発行し直すことになります。
最初は最小限から始めるのが安全です。

各行はその操作に必要なスコープだけを示します（上の行の累積ではありません）。読み取り系の多くは対象に応じた `items.read` / `orders.read` も併せて必要です。正確な組み合わせは各ツール説明の「必要なスコープ」を確認してください。READMEのスコープ表と同じ内容です。

| やりたいこと | 必要なスコープ |
|---|---|
| ショップ情報・商品・注文・売上の確認、分析（読み取りのみ） | `user.read` / `items.read` / `orders.read` |
| 商品下書き作成 | `items.create`（複製は `items.read` も） |
| 在庫・商品・種類・画像の編集 | `items.read` / `items.update` |
| カテゴリ作成・編集 | `items.read` / `item_categories.write` |
| 商品のカテゴリ付け | `items.read` / `items.update` |
| 画像アップロード先の発行 | `files.write`（発行のみ。ファイル送信自体はこのツールでは行いません。一括追加は `items.read` / `items.update` も） |
| 注文メモの更新 | `orders.read` / `orders.update` |
| 注文金額・メール・配送先・配送日時の更新（危険操作） | `orders.read` / `orders.update` |
| 商品削除（危険操作） | `items.read` / `items.delete` |
| カテゴリ削除（危険操作） | `items.read` / `item_categories.write` |
| 種類・画像削除、カテゴリから商品を外す（危険操作） | `items.read` / `items.update` |
| 公開／非公開切替（危険操作） | `items.read` / `items.publish` |
| 発送（危険操作） | `orders.read` / `orders.dispatch` |
| キャンセル（危険操作） | `orders.read` / `orders.cancel` |

迷ったら読み取り3スコープ（`user.read` / `items.read` / `orders.read`）で始めてください。
書き込みをしたくなった時点で、書き込みスコープ入りのトークンを発行し直せば十分です。

注意：スコープ（トークンの権限）と、後述の環境変数フラグ（このツールの安全装置）は別物です。
書き込みには**両方**が必要です。どちらか片方だけでは実行されません。

## Q3. トークンは発行しましたか？

- **まだ** →
  1. [BASE Developers](https://developers.thebase.com) にログインします。
  2. Personal Access Token を発行します。スコープはQ2の表から選び、有効期限もこのとき決まります（どちらも後から変更できません）。
  3. 発行されたトークンを控えます。**トークンをコード・Gitリポジトリ・チャットに書かないでください。** 漏れたら即座に失効させて発行し直してください。
- **発行済み** → Q4へ。

## Q4. MCPクライアントに設定しましたか？

お使いのクライアントの設定ファイルに、トークンを環境変数 `BASE_ACCESS_TOKEN` として渡します。設定ファイルにはトークンが平文で保存されるため、共有・公開しないでください。

まず、使うAIに合わせた設定を生成するのが確実です。

```bash
npx -y --ignore-scripts base-mcp-jp --print-config=claude-desktop
npx -y --ignore-scripts base-mcp-jp --print-config=cursor
```

対応クライアントは claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic です。表示された `_note` に、貼る場所と既存設定への追加方法が書かれています。形式はクライアントごとに異なります（codexはTOML文字列 `config_toml` の中身だけを `~/.codex/config.toml` へ、vscodeは `servers` キー、その他は `mcpServers` キー）。Windowsでは生成結果の形（`cmd /c npx ...`）を優先してください。既に他のMCP設定がある場合は、ファイル全体を置き換えず、バックアップを取ったうえで `base` の項目だけを追加してください。

以下は手で書く場合の例です。

### Claude Desktop（`claude_desktop_config.json`）

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--readonly"],
      "env": {
        "BASE_ACCESS_TOKEN": "ここに発行したトークン"
      }
    }
  }
}
```

### Cursor（`.cursor/mcp.json`）

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--readonly"],
      "env": {
        "BASE_ACCESS_TOKEN": "ここに発行したトークン"
      }
    }
  }
}
```

> npm公開済みです。通常は `npx -y --ignore-scripts base-mcp-jp` で導入できます。リポジトリから使う場合はcloneして `npm ci --ignore-scripts && npm run build` し、`command` に `node`、`args` に `dist/index.js` の絶対パスと推奨設定の `--readonly` を指定してください（例: `"args": ["/絶対パス/dist/index.js", "--readonly"]`）。clone経路のbuildには開発用Node.js（22.12以上（22系）・24系・26以上。`package.json` の `devEngines` と `.nvmrc` が正本）が必要です。実行だけならNode.js 20以上で足りますが、build・テストは開発用Node要件を満たしてください。

**版数の固定**：`npx -y --ignore-scripts base-mcp-jp`（版数なし）と `--print-config` の生成結果は、起動のたびにnpmの最新版を取得します。版数を固定したい場合は引数を `["-y", "--ignore-scripts", "base-mcp-jp@0.0.75", "--readonly"]` のように版数付きに書き換え、更新時に版数を手で上げてください。ただし固定できるのは本パッケージの版数で、依存パッケージは導入時に `package.json` の互換範囲（`^`）で解決されます（lockfileはtarballに同梱しません）。

**トークンファイル**：設定ファイルにトークン自体を書きたくない場合は、トークンだけを書いたファイルを別に置き、`env` に `BASE_ACCESS_TOKEN_FILE`（そのファイルのパス）を指定できます。優先順位は `BASE_ACCESS_TOKEN`（空でない場合）が先で、無い場合にファイルを読みます。ファイルは本人だけが読める権限（0600）にしてください。パスは**絶対パス**で指定してください（相対パスは起動時の作業ディレクトリで解決されるため、診断を実行したターミナルとAIクライアント起動時で別のファイルを指すことがあります。`--doctor` は相対パスの場合に警告します）。`--doctor` は権限が広い場合にも警告しますが起動は止めず、Windowsでは権限チェックを行いません。トークンファイルは既定トークン専用で、多店舗の店舗別トークンには使えません。

設定したら**クライアントを再起動**してください。設定ファイルの変更は、再起動しないと反映されないことがあります。

## Q5. 起動しましたか？

AIに「セットアップ診断をして」と頼んでください（`setup_diagnosis` が動きます）。

- **`ready_for_read: true` / `category: "ok"`** → 完了です。「ショップ情報を確認して」「今月の売上と未発送を教えて」と話しかけてみてください。
- **ツール自体が見当たらない／サーバーが起動しない** → 多くはトークン未設定です。起動時に既定トークン（`BASE_ACCESS_TOKEN`、または `BASE_ACCESS_TOKEN_FILE` のファイル）が無いとサーバーはエラーを出して終了します（この状態では診断ツールも動きません）。多店舗の店舗別トークンだけを設定しても起動しません（例外は、`BASE_MCP_PROFILES` で `default=<店舗別トークンの環境変数名>` と定義した場合で、その環境変数が既定トークンの実体として単独で起動できます。その場合トークンファイルは使えません）。Q4の設定（環境変数名の綴り、設定ファイルの場所、JSONのカンマ忘れ）と再起動を確認してください。モック（`--mock`）だけはトークンなしで起動します。
- **診断が失敗を返した** → Q6の切り分けへ。

## Q6. 診断の `category` は何ですか？（失敗時の切り分け）

`setup_diagnosis` は接続確認に読み取りAPI（`GET /api/user`）を1件だけ呼び、失敗理由を分類します。
レスポンス本文は破棄するので、ショップ名やメールアドレスが結果に出ることはありません。

| category | 意味 | 次の一手 |
|---|---|---|
| `ok` | 接続成功。`user.read` は確認済み | そのまま使えます。他スコープは未確認（下記） |
| `not_checked` | 接続確認を省略した（`check_connection: false`） | 既定（true）で再実行 |
| `token_missing` | トークンが渡っていない | Q3〜Q4をやり直し、クライアント再起動 |
| `unauthorized`（401） | 有効期限切れ・失効・貼り付けミスの可能性 | BASE Developers で状態確認。必要なら再発行して差し替え。前後の空白・引用符の混入も確認 |
| `forbidden_scope_possible`（403） | `user.read` スコープ不足の可能性 | スコープは変更不可。`user.read` 入りの新トークンを発行して差し替え |
| `rate_limited`（429） | レート制限。設定は正しい可能性が高い | しばらく待って再実行。短時間に繰り返さない |
| `api_error`（5xx） | BASE API側のエラー | 時間をおいて再実行。続く場合はBASEの障害情報を確認 |
| `network_error` | 応答なし（ネットワーク・プロキシ・DNS） | 接続環境を確認して再実行 |
| `unexpected_error` | 想定外の応答 | 時間をおいて再実行。続く場合は `get_shop` のエラー文で切り分け（トークンの値は共有しない） |

### 「okなのに特定のツールだけ403になる」場合

診断で確認できるのは `user.read` だけです（読み取りAPI 1件しか呼ばないため）。
`intended_scopes` に利用予定スコープを渡すと、未確認分が `scopes_not_verified` として返ります。
該当ツールで403が出たら、そのスコープが不足しています。スコープ入りの新しいトークンを発行してください。

## Q7. 書き込みも使いたいですか？

推奨設定の `--readonly` のままでは書き込み用ツール自体が出ません。書き込みを使う場合は、まず設定引数から `--readonly` を外してください（外しただけでは実行されません）。
書き込みは既定で無効です。有効化は次の2段階です。

1. トークンに書き込みスコープが含まれていること（Q2）。
2. MCPクライアント設定の `env` に `BASE_MCP_ENABLE_WRITE: "1"` を追加すること。

そのうえで、各ツールの実行には `confirm: true` が必要です。省略時はプレビュー（dry-run）だけが返ります。
まずプレビューで内容を確認し、問題なければ `confirm: true` で実行する流れが安全です。

削除・公開切替・発送・キャンセル・注文の個人情報更新（危険操作12件）は、上記2段階（書き込みスコープ＋`BASE_MCP_ENABLE_WRITE=1`）に加えて、さらにグループ別フラグ
（`BASE_MCP_ENABLE_DELETE` / `BASE_MCP_ENABLE_PUBLISH` / `BASE_MCP_ENABLE_DISPATCH_CANCEL` /
`BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE`）と、`confirm: true` と対象IDの明示一致確認（`confirm_target_id`）が必要です（グループ別フラグだけでは実行されません）。
使うときだけ有効化し、終わったら外してください。設計は [design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) を参照してください。

## Q8. その他の設定は必要ですか？（任意）

- **個人情報マスキング解除**：注文者情報は既定でマスキングされます。発送作業などで必要なときだけ `BASE_MCP_UNMASK: "1"` を設定し、ツール側でも `include_personal_info: true` を指定してください。終わったら外すのが安全です。
- **Slack / Discord通知**：通知ツールは読み取り専用ではないため、推奨設定の `--readonly` では出ません。使う場合は `--readonly` を外してください。`dry_run`（既定true）では送信せず本文だけ確認でき、その確認には Webhook URL（`BASE_MCP_WEBHOOK_URL`）は不要です（未設定でも本文を確認できます）。Webhook URL が必須なのは実送信のときだけです。Webhook URL自体が秘密情報なので、公開したり共有したりしないでください。実際に送信するには、設定済みの Webhook URL に加えて `confirm: true` と `dry_run: false` の両方が必要です（未設定・不正な場合は送信されずエラーになります）。
- **多店舗**：定義方法は2つあります。`BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"`（名前＝トークンを入れた環境変数名。トークンの値そのものは書かないでください）と、`BASE_MCP_SHOPS` に店舗エイリアスをカンマ区切りで並べ、各トークンを `BASE_MCP_TOKEN_<エイリアス大文字>` に設定する方法です。両方設定した場合は `BASE_MCP_PROFILES` が優先され、`BASE_MCP_SHOPS` は無視されます。`multi_shop_summary` で横断集計でき（読み取りのため `--readonly` でも使えます）、店舗プロファイルの切替（`switch_shop_profile`、確認必須）もできますが、切替ツールは `--readonly` では出ません。診断では未設定店舗の件数だけが返ります（店舗名と値は出ません）。
  - **起動には既定トークンが必須**：多店舗を設定しても、`BASE_ACCESS_TOKEN`（またはトークンファイル）が無いと起動しません。店舗別トークンだけでは起動しないため、既定店舗のトークンを必ず設定してください（例外は `BASE_MCP_PROFILES` で `default=<店舗別トークンの環境変数名>` と定義した場合で、その環境変数が既定トークンの実体になります。その場合トークンファイルは使えません。Q5参照）。
  - **横断集計には既定店舗も含まれます**：対象は「defaultプロファイルの店舗＋定義した店舗」です。defaultと同じ店舗を定義に含めると二重に数えます。定義に `default` という名前のプロファイルを含めた場合だけ、その定義が既定店舗として扱われます。
  - **名前の書式**：プロファイル名・エイリアスは英数字・ハイフン・アンダースコア（64文字以内）です。`BASE_MCP_SHOPS` では大文字化して環境変数名を作るため、`my-shop` と `my_shop` はどちらも `BASE_MCP_TOKEN_MY_SHOP` になり衝突エラーになります。名前の重複、同じトークン環境変数の使い回しもエラーです。`BASE_MCP_PROFILES` のトークン環境変数名は `BASE_ACCESS_TOKEN` か `BASE_MCP_TOKEN_` で始まる名前だけが許可されます。
  - **書き込み時の確認**：プロファイル定義時は、書き込み・通知送信の実行に `confirm_profile` への現在プロファイル名の明示一致が必須です。切替後は `list_shop_profiles` で操作対象を確認してから書き込んでください。

## 安全のための約束事

- トークンは環境変数（`BASE_ACCESS_TOKEN`・店舗別トークン環境変数）かトークンファイル（`BASE_ACCESS_TOKEN_FILE`、権限0600）でのみ渡し、コード・リポジトリ・チャット・スクリーンショットに含めないでください。`BASE_MCP_PROFILES` にはトークンの値ではなく環境変数名を書きます。
- 診断結果やエラー文を共有するときも、トークンの値は含めないでください（診断結果自体には含まれません）。
- 読み取りだけなら読み取りスコープのトークンを使うと、万一漏れても書き込みはできません。
- トークンの有効期限が切れたら、再発行して差し替え、クライアントを再起動してください。

## CLIフラグ・環境変数（全件・開発用含む）

通常の導入で必要なのは、推奨設定の `--readonly` と `BASE_ACCESS_TOKEN` だけです。以下は必要な場合だけ使ってください。詳しい使い方は `--help` でも確認できます。

- 起動・表示: `--mock`（架空データ）、`--profile=<名前>`（ツールの範囲）、`--readonly`（読み取り専用。値付き形式 `--readonly=1` / `--readonly=true`（有効）・`--readonly=0` / `--readonly=false`（無効）も可で、それ以外の値は起動エラー。CLIの明示指定は `BASE_MCP_READONLY` より優先されます）、`--mask-pii`（全出力で購入者情報などを伏せる）、`--help` / `-h`（使い方）、`--version` / `-v`（版数）。
- 診断・生成・検査: `--doctor`（設定診断）、`--print-config=<クライアント>`（読み取り専用設定を生成）、`--self-test`（自己検査）、`--verify-audit=<ファイル>`（監査ログの改変・末尾切り捨て検知）。
- 併走: `--webhook-receiver` / `--webhook-port=<番号>`（ローカルWebhook受信、開発者・運用者向け）、`--scheduler=<設定JSONファイル>`（読み取り・集計だけの定期実行）。
- 単発モードの排他: `--doctor` / `--self-test` / `--print-config=<クライアント>` / `--verify-audit=<ファイル>` / `--help` / `--version` は単発モードで、1つだけ指定できます（単発モード同士の併用はエラー）。`--doctor` 以外の単発モードはサーバー系フラグ（`--mock` / `--readonly` / `--mask-pii` / `--profile` / `--webhook-receiver` / `--scheduler`）とも併用できません。`--doctor` は `--mock` / `--readonly` / `--mask-pii` / `--profile` とは併用できますが、`--webhook-receiver` / `--scheduler` とは併用できません。
- トークンと送信先: `BASE_ACCESS_TOKEN`（既定トークン。起動に必須。モック時は不要。`default=<店舗別トークンの環境変数名>` 定義時はその環境変数が実体）、`BASE_ACCESS_TOKEN_FILE`（既定トークンのファイル指定。`BASE_ACCESS_TOKEN` が空でない場合はそちらが優先。権限0600推奨）、`BASE_API_BASE_URL`（公式ホスト `https://apiv2.thebase.com` のみ許可。localhostはモック用に許可）。
- 書き込みと危険操作: `BASE_MCP_ENABLE_WRITE=1`、`BASE_MCP_ENABLE_DELETE=1`、`BASE_MCP_ENABLE_PUBLISH=1`、`BASE_MCP_ENABLE_DISPATCH_CANCEL=1`、`BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE=1`。使うときだけ有効化し、終わったら外してください。
- 個人情報と通知: `BASE_MCP_UNMASK=1`（購入者情報の表示許可）、`BASE_MCP_MASK_PII=1`（全出力で伏せる）、`BASE_MCP_WEBHOOK_URL`（通知先URL、秘密情報）、`BASE_MCP_WEBHOOK_SECRET`（受信署名用、秘密情報）。
- 店舗・保護・表示範囲: `BASE_MCP_SHOPS`、`BASE_MCP_TOKEN_<店舗名の大文字>`、`BASE_MCP_PROFILES`、`BASE_MCP_PROTECTED_ITEM_IDS` / `BASE_MCP_PROTECTED_CATEGORY_IDS`（触らせたくない商品・カテゴリIDを正の整数でカンマ区切り。例 `BASE_MCP_PROTECTED_ITEM_IDS=123,456`。不正な値があると保護漏れ防止のため書き込みを実行しません）、`BASE_MCP_READONLY=1`、`BASE_MCP_TOOL_PROFILE`（`all` / `readonly` / `catalog` / `orders` / `analytics` / `marketing`。`--profile` 引数が優先）。
- 真偽系環境変数の値: `BASE_MCP_ENABLE_WRITE` / `BASE_MCP_ENABLE_DELETE` / `BASE_MCP_ENABLE_PUBLISH` / `BASE_MCP_ENABLE_DISPATCH_CANCEL` / `BASE_MCP_ENABLE_ORDER_PERSONAL_UPDATE` / `BASE_MCP_UNMASK` / `BASE_MCP_MASK_PII` / `BASE_MCP_READONLY` / `BASE_MCP_MOCK` / `BASE_MCP_CACHE` / `BASE_MCP_DISABLE_ELICITATION` は、`1` / `true`（大文字小文字不問）で有効、`0` / `false` で無効です。`yes` / `on` 等のそれ以外の値を設定すると、安全モードの無言無効化を防ぐため起動時にエラーで終了します（未設定・空文字は無効として扱います）。
- その他: `BASE_MCP_CACHE=0`（応答キャッシュ無効。既定は商品一覧30秒・カテゴリ／ショップ情報5分の短期キャッシュで、注文はキャッシュしません）、`BASE_MCP_DISABLE_ELICITATION=1`（危険操作の確認ダイアログ無効。対象ID再入力は維持）、`BASE_MCP_MAX_RESULT_CHARS`（1回のツール結果の文字数上限。1000〜1000000の整数、既定20000。不正値は無制限に倒さずエラー）、`BASE_MCP_MAX_WRITES_PER_SESSION`（1セッションの書き込み上限。1〜100000の整数。任意で、未設定では上限なし）、`BASE_MCP_AUDIT_LOG`（危険操作の監査ログの追記先ファイルパス。**絶対パス推奨**。相対パスは起動時の作業ディレクトリで解決され、別のファイルへ追記されることがあります。`--doctor` は相対パスの場合に警告します。未設定時は標準エラー出力のみ）、`BASE_MCP_AUDIT_HMAC_KEY`（監査ログ行ハッシュのHMAC鍵。16文字以上。設定時は検証にも同じ鍵が必要）、`BASE_MCP_MOCK=1`、`BASE_MCP_SCHEDULE_FILE`（スケジューラ設定JSONのパス）、`BASE_MCP_SHUTDOWN_TIMEOUT_MS`（終了時に実行中書き込みの完了を待つ上限ミリ秒。既定30000、最大300000。不正値は既定値として扱います）。
- スケジューラ記法の仕様: [security-scheduler.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/security-scheduler.md) の「スケジュール記法の仕様」を参照してください（`interval:` / `daily:` / `weekly:` の書式と上限）。
- 開発用（通常の導入では不要）: `BASE_API_REFERENCE_URL`（公式API仕様の追随確認 `scripts/check-api-spec.mjs` の取得先差し替え用。公式ホスト `apiv2.thebase.com`（ポートなし／443のみ）とlocalhost／127.0.0.1のみ許可され、それ以外は取得せずエラー終了します。空文字・空白だけの場合も未設定扱いにせずエラー終了します。サーバー本体は読みません）。
- 定期レポート: 同梱の `scripts/daily-report.mjs`（npm経由では `npx -y --ignore-scripts --package base-mcp-jp@0.0.75 base-mcp-jp-daily-report [--dry-run] [--days 7]`。`base-mcp-jp-daily-report` というコマンド名だけでは、グローバル導入していない環境のPATHに無く実行できません）で、cronやGitHub Actionsから売上・未発送・在庫僅少を定期通知できます。手順は [scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) を参照してください。

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
