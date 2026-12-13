# BASEの売上集計をAIに日本語で頼む方法

> **状態：Hydrogen添削待ち・未公開。** v0.0.6時点の事実（base-mcp-jp、54ツール＋Prompts 8件、公式エンドポイント37件中37件実装、危険操作12件は既定無効、npm未公開）に基づく下書きです。npm未公開のため、現時点の導入はリポジトリのcloneとビルドによります。


## 課題
BASE APIには分析系エンドポイントがないため、日別売上や決済手段別の集計は自前計算が必要になる。

## やり方
1. Personal Access Tokenを発行する（orders.read）。
2. AIに「今月の売上と未発送を教えて」と頼む。`sales_summary` がローカル計算で集計する。
3. `notify_daily_sales` でWebhook通知先へ売上レポートを通知できる。
4. 複数ショップは `multi_shop_summary` で横断集計できる。

## 安全面
集計結果に注文者情報は含まれない。リピーター分析（`customer_insights`）もハッシュ化IDのみで表示する。
