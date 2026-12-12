# BASEの在庫アラートをSlack / Discordに流す方法

公開用下書き。公開はしま確認後。

## 課題
イベント前やセール中に売り切れ・在庫僅少へ気づくのが遅れると、機会損失と売り越しの両方が起きる。

## やり方
1. Personal Access Tokenを発行する（items.read）。
2. Slack / DiscordのIncoming Webhook URLを環境変数 BASE_MCP_WEBHOOK_URL に設定する。
3. AIに「在庫5以下を通知して」と頼む（`notify_low_stock`）。dry_runで本文だけ先に確認できる。

## ポイント
種類（バリエーション）単位の在庫僅少も抽出されるため、柄・サイズ単位の欠品に気づける。
