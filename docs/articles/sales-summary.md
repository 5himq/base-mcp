# BASEの売上集計をAIに日本語で頼む方法

公開用下書き。公開はしま確認後。

## 課題
BASE APIには分析系エンドポイントがないため、日別売上や決済手段別の集計は自前計算が必要になる。

## やり方
1. Personal Access Tokenを発行する（orders.read）。
2. AIに「今月の売上と未発送を教えて」と頼む。`sales_summary` がローカル計算で集計する。
3. `notify_daily_sales` でSlack / Discordへ売上レポートを通知できる。
4. 複数ショップは `multi_shop_summary` で横断集計できる。

## 安全面
集計結果に注文者情報は含まれない。リピーター分析（`customer_insights`）もハッシュ化IDのみで表示する。
