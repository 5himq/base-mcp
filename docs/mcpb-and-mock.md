# .mcpb パッケージ化と --mock モード

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）を利用しており、仕様は予告なく変わる場合があります。

## --mock モード（実装済み）

実APIなし・トークン不要で架空データを使って試せるモックモードです。出るツールの範囲は通常起動と同じで、`--readonly` 併用時は読み取り専用ツールのみ、業務別プロファイルではその範囲のみです（通知の実送信はモックでは拒否されます）。

AIクライアントの設定引数へ `--mock` を付けて登録してください。ターミナルで単体起動しても操作画面は出ません。コマンドで起動する場合は次の形です。

```bash
npx -y --ignore-scripts base-mcp-jp --mock
# または
BASE_MCP_MOCK=1 npx -y --ignore-scripts base-mcp-jp
```

- 返るデータは全て架空のサンプルです。ショップ名は「モックショップ（実データではありません）」と明示され、起動ログ（標準エラー）にもモックモードであることが出ます。
- 個人情報マスキング、書き込みゲート（`BASE_MCP_ENABLE_WRITE=1` と `confirm=true`）、危険操作のグループ別フラグ・対象ID一致確認は、モックでも通常どおり維持されます。実行してもモック応答が返るだけで、実APIには一切接続しません。通知ツール（`notify_*`）の実送信（`confirm: true`＋`dry_run: false`）もモックでは拒否され、実Webhookへは送信しません（本文プレビューは確認できます）。モックの危険操作は実監査ログにも記録されません。
- 店舗プロファイルを切り替えても切替先はモックに固定され、実APIへは出ません。ただし切替先プロファイルのトークン環境変数が未設定の場合は、通常時と同じく切替自体がエラーになります（値は使われませんが、有無は確認されます）。
- `setup_diagnosis` と `list_shop_profiles` の出力に `mock_mode: true` が含まれます。
- `--help` で使い方を表示します。

## .mcpb パッケージ（manifest 検証・v0.0.49で実パック済み、ホストアプリ実機は未検証）

現時点では、完成した `.mcpb` ファイルを配布しているわけではありません。リポジトリ直下に、その材料となる `manifest.json` を追加しています。MCPB（旧DXT）仕様のうち、公開情報で確認できた範囲で書いています。

確認できた仕様（2026-12-13 時点、公開ガイド類より）:

- `.mcpb` は ZIP アーカイブで、`manifest.json` が唯一の必須ファイル。Node 製サーバーは `dist/` と `node_modules/` を同梱する。
- manifest の必須項目は `manifest_version`（現行 0.3 系）、`name`、`version`（semver）、`description`、`author`（name 必須）、`server`。
- `server.type` は `node` / `python` / `binary` 等、`server.entry_point` はエントリファイル、`server.mcp_config` はクライアント設定と同形式のコマンド・引数・環境変数。`${__dirname}` は展開先フォルダに置換される。
- `user_config` でホストアプリのUIから設定を受け取り、`${user_config.<key>}` で引数・環境変数へ差し込める。トークン類は `sensitive: true` でマスク・安全保管される。

本リポジトリの `manifest.json` の方針:

- `server.entry_point` は `dist/index.js`、`mcp_config` は `node ${__dirname}/dist/index.js --readonly`。実行には Node.js 20以上が必要です（manifest の `compatibility.runtimes.node` に `>=20` と宣言し、説明文にも明記しています。ホストアプリ側の Node.js が20未満の場合は起動しません）。
- `user_config` は `base_access_token`（sensitive・必須（トークンなしでは起動しません。モックはnpm経由の--mock））だけに絞り、`BASE_ACCESS_TOKEN` へ渡します。書き込み・危険操作の有効化フラグは意図的に含めていません（.mcpb 経由の導入は読み取り専用デフォルトを守るため。有効化したい場合は通常の MCP クライアント設定を使ってください）。
- アイコンは `icon.png`（512×512 PNG）を同梱し、manifest の `icon` で参照します。`llms.txt`（AIに渡す用入口）と `scripts/daily-report.mjs`（定期レポート）も同梱します。ただし .mcpb 版の起動は読み取り専用固定で、定期レポートは .mcpb の起動経路には含まれません（ホストアプリの中から定期レポートを実行する手段はありません）。定期レポートを使う場合は、npm版のコマンドが正規の到達手段です: `npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report --dry-run`（手順は [scheduled-report.md](scheduled-report.md)）。
- 同梱ファイル自体を使う場合（自前でパックした場合など）は、`.mcpb` がZIPアーカイブであることを使って取り出します。`scripts/daily-report.mjs` と `package.json` を相対配置を保って展開してください（`--version` が隣の `package.json` を読みます）:

  展開先は固定パスにしないでください（予測可能なパスは、別プロセスが
  先回りしてシンボリックリンク等を置く余地があります）。`mktemp -d` で
  その都度作り、終わったら消してください:

  ```bash
  work="$(mktemp -d)"
  mkdir -p "$work/scripts"
  unzip -p /path/to/base-mcp-jp.mcpb scripts/daily-report.mjs > "$work/scripts/daily-report.mjs"
  unzip -p /path/to/base-mcp-jp.mcpb package.json > "$work/package.json"
  node "$work/scripts/daily-report.mjs" --dry-run
  rm -rf "$work"
  ```

  ホストアプリへインストールされた後の展開先パスはホストアプリ依存で保証されないため、そちらを探して実行する形には頼らないでください。また、.mcpb の `user_config` で渡したトークンは取り出したスクリプトへは渡りません。実データで実行する場合は、環境変数 `BASE_ACCESS_TOKEN`、または `BASE_ACCESS_TOKEN_FILE` のトークンファイルから別途渡してください。

作成手順（開発用 Node.js 22.12以上（22系）・24系・26以上が必要です。実行時の20以上とは別で、`package.json` の `devEngines` と `.nvmrc` が正本です）。前提として、リポジトリをcloneし、依存関係を `npm ci --ignore-scripts` で導入済みであることが必要です（`npm run pack:mcpb` はbuildとstaging側の本番依存導入を行いますが、cloneと開発用依存の導入は行いません）:

```bash
git clone https://github.com/5himq/base-mcp-jp.git
cd base-mcp-jp
npm ci --ignore-scripts              # lockfileどおりに開発用依存も導入（前提）
npm run pack:mcpb   # build→stagingへ許可リスト複写→本番依存のみ導入→validate→pack→同梱物検証
```

再現性のため、`scripts/pack-mcpb.mjs` は mcpb CLI を版数固定（`@anthropic-ai/mcpb@2.1.2`）で呼び、同梱物の検証は python3 に依存せず Node.js だけでZIP中央ディレクトリを読んで行います。依存関係は `package-lock.json` から本番依存だけを導入します。ただし生成物のバイト列まで完全一致は保証しません（ZIPの時刻等が入り得るため）。素の `mcpb pack .` は使わないでください。`node_modules` が無くても成功してしまい、
依存欠落で起動しない束ができます（2026-12-13 実測）。逆に開発用 `node_modules`
ごと詰めると巨大化します。`scripts/pack-mcpb.mjs` が staging 方式でこれを防ぎ、
依存（SDK・zod）の同梱と `.env`・`test/`・`src/` の非同梱を機械検証します。
実測（v0.0.49、llms.txt・icon.png同梱後）: `mcpb validate` 合格、生成物約4.0MB・2,400ファイル、展開して
`node dist/index.js --version` が `base-mcp-jp 0.0.49` を返すことまで確認済みです。

未確認・未実施の点（正直な明記）:

- `mcpb` CLI での `validate` / `pack` は実行済みです（上記）。ただし完成した `.mcpb` の配布（Release添付等）はまだ行っていません。
- ホストアプリへ実際にインストールして起動確認も未実施です。
- `.mcpbignore` に `test/`・`docs/`・`src/`・`.env`・`*.log`・監査ログの `.anchor`/`.lock`・`.github/` 等を記載しています。`pack:mcpb` は許可リスト複写＋同梱物検証を行うため、`.mcpbignore` の書式に依存しません。
- `user_config` の boolean 型等で有効化フラグを受け取る方法は、環境変数への差し込み形式が未確認のため採用していません。
- manifest の `version` は現在の `package.json`（0.0.76）に合わせてあります。リリース時に両方を更新してください。
- .mcpb版は `manifest.json` の引数で `--readonly` 固定です。書き込み・通知・店舗切替・キャッシュ消去ツールは出ません。トークンは `user_config` の必須項目で、トークンファイルや多店舗の店舗別トークンは使えません（既定トークンの1店舗のみ）。版数はパッケージに固定され、自動更新はしません。書き込みを使う場合はnpm版（`npx -y --ignore-scripts base-mcp-jp`）で `--readonly` を外し、有効化フラグと確認をそろえてください。

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
