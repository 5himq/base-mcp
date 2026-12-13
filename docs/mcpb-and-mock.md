# .mcpb パッケージ化と --mock モード（#49）

## --mock モード（実装済み）

実APIなし・トークン不要で全ツールを試せるモックモードです。

```bash
npx base-mcp-jp --mock
# または
BASE_MCP_MOCK=1 npx base-mcp-jp
```

- 返るデータは全て架空のサンプルです。ショップ名は「モックショップ（実データではありません）」と明示され、起動ログ（標準エラー）にもモックモードであることが出ます。
- 個人情報マスキング、書き込みゲート（`BASE_MCP_ENABLE_WRITE=1` と `confirm=true`）、危険操作のグループ別フラグ・対象ID一致確認は、モックでも通常どおり維持されます。実行してもモック応答が返るだけで、実APIには一切接続しません。
- プロファイルを切り替えても切替先はモックに固定され、実APIへは出ません。
- `setup_diagnosis` と `list_shop_profiles` の出力に `mock_mode: true` が含まれます。
- `--help` で使い方を表示します。

## .mcpb パッケージ（manifest 追加済み、実パックは未検証）

リポジトリ直下に `manifest.json` を追加しました。MCPB（旧DXT）仕様のうち、公開情報で確認できた範囲で書いています。

確認できた仕様（2026-12-13 時点、公開ガイド類より）:

- `.mcpb` は ZIP アーカイブで、`manifest.json` が唯一の必須ファイル。Node 製サーバーは `dist/` と `node_modules/` を同梱する。
- manifest の必須項目は `manifest_version`（現行 0.3 系）、`name`、`version`（semver）、`description`、`author`（name 必須）、`server`。
- `server.type` は `node` / `python` / `binary` 等、`server.entry_point` はエントリファイル、`server.mcp_config` はクライアント設定と同形式のコマンド・引数・環境変数。`${__dirname}` は展開先フォルダに置換される。
- `user_config` でホストアプリのUIから設定を受け取り、`${user_config.<key>}` で引数・環境変数へ差し込める。トークン類は `sensitive: true` でマスク・安全保管される。

本リポジトリの `manifest.json` の方針:

- `server.entry_point` は `dist/index.js`、`mcp_config` は `node ${__dirname}/dist/index.js`。
- `user_config` は `base_access_token`（sensitive・必須）だけに絞り、`BASE_ACCESS_TOKEN` へ渡します。書き込み・危険操作の有効化フラグは意図的に含めていません（.mcpb 経由の導入は読み取り専用デフォルトを守るため。有効化したい場合は通常の MCP クライアント設定を使ってください）。
- アイコン（`icon.png`）は未同梱です（任意項目）。

作成手順（想定）:

```bash
npm ci              # 開発依存含め用意（buildにtypescriptが必要）
npm run build       # dist/ を生成
npm prune --omit=dev # 同梱前に開発依存を除く
npm install -g @anthropic-ai/mcpb
mcpb validate .     # manifest を仕様に対して検証
mcpb pack .         # .mcpb アーカイブを生成
```

未確認・未実施の点（正直な明記）:

- `mcpb` CLI での `validate` / `pack` は未実行です（CLI 未導入のため）。manifest が現行スキーマに完全適合するかは未検証です。
- Claude Desktop 等のホストアプリへ実際にインストールして起動確認も未実施です。
- パック時に除外すべきファイル（`test/`、`docs/`、`src/` 等）の指定方法（`.mcpbignore` 等の有無・書式）は未確認のため、除外設定ファイルは置いていません。そのまま pack すると不要ファイルも同梱される可能性があります。
- `user_config` の boolean 型等で有効化フラグを受け取る方法は、環境変数への差し込み形式が未確認のため採用していません。
- manifest の `version` は現在の `package.json`（0.0.40）に合わせてあります。リリース時に両方を更新してください。
