# 定期レポート（cron / GitHub Actions）

`scripts/daily-report.mjs`（npm経由では `npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report`）は、売上・未発送・在庫僅少を集計し、標準出力と任意でSlack/Discord Webhookへ通知します。購入者の氏名・住所・電話・メールは含みません。対象はdefaultプロファイルの1店舗のみで、多店舗の横断集計はしません。ただしdefaultの解決のためだけに `BASE_MCP_PROFILES` / `BASE_MCP_SHOPS` を読みます（下記）。

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。

## まず見本を表示する

```bash
node scripts/daily-report.mjs --dry-run
# npm経由（PATHにコマンドが無くても実行できます）
npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report --dry-run
```

見本表示では、トークンがあっても実APIへ接続せず、通知も送りません。トークンファイルも読みません。使い方と版数は `--help` / `--version`（いずれも単独指定）で確認できます。

## 実データで実行する

トークンとWebhook URLは、どちらも秘密情報です。コマンド履歴、crontab、リポジトリ、共有文書へ値を直書きしないでください。実行環境のシークレット管理や、権限を絞った環境変数ファイルから渡してください。

```bash
# 環境変数 BASE_ACCESS_TOKEN（または BASE_ACCESS_TOKEN_FILE）と、
# 必要な場合だけ BASE_MCP_WEBHOOK_URL をシークレット管理側で
# 設定した状態で実行します。
node scripts/daily-report.mjs --days 7
# npm経由の場合
npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report --days 7
```

- トークンは `BASE_ACCESS_TOKEN` が優先で、無い場合に `BASE_ACCESS_TOKEN_FILE` のファイルを読みます（本体と同じ解決順序）。ファイルは本人だけが読める権限（0600）にしてください。
- 例外: `BASE_MCP_PROFILES` に `default=<店舗別トークンの環境変数名>`（例 `default=BASE_MCP_TOKEN_SUB`）と定義した場合、または `BASE_MCP_SHOPS` に `default` を含めた場合（`BASE_MCP_TOKEN_DEFAULT`）は、その環境変数のトークンで集計します。この構成ではトークンファイルは使えません（既定トークン専用のため）。その環境変数が未設定でも `BASE_ACCESS_TOKEN` へは倒れず、エラーで終了します（別ショップの集計防止）。
- `--days` は今日を含む直近の日数で、既定は7、1〜365の整数です（`--days 7` と `--days=7` のどちらの形式でも指定できます）。日付は日本時間で判定します。
- **部分日の警告**: `--days 1` は「昨日1日分」ではなく、実行時点までの**今日の途中経過**（日本時間の当日0時から実行時刻まで）です。例えば日本時間09:00に `--days 1` で実行すると、集計対象は当日の0:00〜09:00の注文だけで、前日の売上は含まれません。1日分を丸ごと見たい場合は、日付が変わった直後ではなく翌日の集計に含める（`--days 2` は前日＋当日の途中経過で、前日だけにはなりません）か、実行時刻と対象日のずれを理解したうえで使ってください。
- 未発送件数は、直近 `--days` 日に注文された注文の中の未発送だけを数えます。期間より前に注文された未発送は含みません（出力にも「直近N日に注文分。期間より前の未発送は含みません」と明記します）。古い未発送の滞留確認には、AIへ未発送チェックを頼むか、期間を長くしてください。
- 注文は最大200件、商品は先頭100件までを取得します。件数が多いショップでは途中集計になるため、出力の「途中集計」「先頭100商品」という表示を確認し、会計の確定値には使わないでください。売上はキャンセル注文を除いた注文合計額の集計で、会計の確定値ではありません。
- Webhook URLを設定した場合だけ通知します（Slack／Discord公式ホストのhttpsのみ許可）。通知先と本文は、最初に手動実行して確認してください。
- 失敗時は標準エラーへ理由を1行で出して終了コード1で終わります（未知の引数の値は表示しません。API応答の形式が想定と違う場合は、0件として集計せず形式異常で終了します）。失敗自体を通知する仕組みはないため、cronやGitHub Actions側で失敗を検知できるようにしてください（Actionsの失敗通知、cronのメール等）。標準出力には売上額が含まれるため、ログの保管先と閲覧範囲にも注意してください。

## cronで毎日実行する

cron自体は、実行時刻とコマンドだけを書きます。秘密情報は、所有者だけが読める別ファイルやシークレット管理から読み込む小さな実行用スクリプトへ分離してください。

**時刻のタイムゾーンに注意してください。** cronの時刻は、通常は実行環境（サーバー・PC）のローカル時刻で解釈されます。次の例の `0 9 * * *` が日本時間09:00になるのは、実行環境のタイムゾーンが `Asia/Tokyo` の場合だけです。実行環境がUTCの場合は日本時間09:00は `0 0 * * *` になります。対応するcronでは `CRON_TZ=Asia/Tokyo` をcrontabの先頭に書いてタイムゾーンを明示できます（対応していないcronもあるため、自分の環境で確認してください）。なお、レポートの日付判定自体は実行環境によらず日本時間で行われます。

```cron
CRON_TZ=Asia/Tokyo
0 9 * * * /path/to/run-base-daily-report.sh
```

この例は日本時間09:00に `--days 1`（下記の実行用スクリプト）で実行するため、集計は当日の0:00〜09:00の途中経過であり、前日1日分ではありません（上記「部分日の警告」参照）。

実行用スクリプトは、先頭行にshebang（`#!/bin/sh`）を書き、実行権限を付けてください（shebangと実行権限が無いと、cronから直接実行できません）。

```sh
#!/bin/sh
set -eu
# 秘密情報は所有者だけが読める別ファイルから読み込みます
# （このスクリプト自体へトークンやWebhook URLを直書きしないでください）
# 秘密情報ファイルは `BASE_ACCESS_TOKEN=<値>` のような代入行だけを書きます。
# 代入だけでは子プロセスへ渡らないため、set -a で export を有効にしてから
# 読み込みます（export を各行へ書く形でも構いません）。
set -a
. /path/to/base-daily-report.env
set +a
exec npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report --days 1
```

```bash
chmod 700 /path/to/run-base-daily-report.sh   # 実行権限（所有者のみ）
chmod 600 /path/to/base-daily-report.env      # 秘密情報ファイル（所有者のみ）
```

実行用スクリプトでは、秘密情報を読み込んでから `npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report --days 1` を呼びます（定期レポートのコマンド自体はPATHに無くても実行できる形ですが、`npx`（Node.js）自体はcronのPATHで見つかる必要があります。cronのPATHは通常のログインシェルより狭いため、`command -v npx` で確認し、見つからない場合はスクリプト内の `npx` を絶対パスに書き換えてください。版数を固定しているため、更新時はこの版数を上げてください）。スクリプトと秘密情報ファイルはリポジトリへ入れず、ファイル権限を所有者のみに絞ってください。PCやサーバーが止まっている間は実行されません。

## GitHub Actionsで実行する

[examples/github-actions-daily-report.yml](examples/github-actions-daily-report.yml) を参照してください。コピー先リポジトリの**デフォルトブランチ**へ置いてください（`schedule` はデフォルトブランチ上のworkflowでのみ定期実行され、それ以外のブランチでは手動実行しかできません。fork先では定期実行が無効になっている場合があるため、Actionsタブで有効化されているか確認してください）。Secretsに `BASE_ACCESS_TOKEN` と、通知する場合だけ `BASE_MCP_WEBHOOK_URL` を登録します。例の `env` はSecret未登録だと空文字になります。空文字のまま正常終了するのは `BASE_MCP_WEBHOOK_URL` 側だけ（通知せず正常終了します）で、`BASE_ACCESS_TOKEN` が空文字・未登録の場合は未設定エラーで終了します（通知漏れに気づけないため、通知する場合はSecret登録後に手動実行して通知が届くことを確認してください。通知しない場合は例の `BASE_MCP_WEBHOOK_URL` の行自体を削除してください）。この方法ではトークンを外部の実行環境へ預けることになるため、その保管と権限の条件を確認してから使ってください。例では無人実行で挙動が変わらないよう版数を固定しています（`base-mcp-jp@0.0.76`）。更新時は版数を上げ、最初に手動実行（workflow_dispatch）で通知内容を確認してください。GitHub Actionsの定期実行は、混雑時などに遅延・欠落する場合があります。例のcron時刻はUTCで書きます（`0 0 * * *` が日本時間09:00）。また例は `--days 1` のため、日本時間09:00時点の当日の途中経過（0:00〜09:00）が対象で、前日1日分ではありません（上記「部分日の警告」参照）。遅延して実行された場合は、その実行時刻までの途中経過になります。

---

文書案内: [docs索引](README.md)／[日本語README](../README.md)／[セットアップ案内](setup-guide.md)／[全ツール一覧](tools.md)／[質問・不具合報告](https://github.com/5himq/base-mcp-jp/issues)
