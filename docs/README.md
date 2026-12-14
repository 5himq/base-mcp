# docs案内

利用者向けドキュメントの一覧です。店主の方は、まず [setup-guide.md](setup-guide.md) と [tools.md](tools.md) を読んでください。設計・受信・スケジューラの文書は、必要な場合だけ読む開発者・運用者向けです。

npm tarballにはこの索引と [tools.md](tools.md)・[setup-guide.md](setup-guide.md) が同梱され、同梱版は導入した版と一致します。同梱されていない文書へのリンクはGitHubの `main`（最新）へのリンクのため、版数を固定して導入した場合は文書の方が新しいことがあります。

出口（配布・質問先）:

- npm（正規の導入経路）: https://www.npmjs.com/package/base-mcp-jp
- 紹介ページ（GitHub Pages）: https://5himq.github.io/base-mcp-jp/
- AIに渡す用入口（llms.txt）: https://5himq.github.io/base-mcp-jp/llms.txt
- 質問・不具合報告: https://github.com/5himq/base-mcp-jp/issues （まず [../SUPPORT.md](../SUPPORT.md) を確認してください）
- GitHub Actions例の実物: [examples/github-actions-daily-report.yml](https://github.com/5himq/base-mcp-jp/blob/main/docs/examples/github-actions-daily-report.yml)

> **非公式ツールです。** 本プロジェクトはBASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）を利用しており、仕様は予告なく変わる場合があります。

- [tools.md](tools.md) — 全ツール一覧
- [setup-guide.md](setup-guide.md) — セットアップ案内
- [recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) — 活用レシピ
- [api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) — 公式API全37エンドポイント対応表
- [design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) — 危険操作の設計と安全ゲート
- [security-scheduler.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/security-scheduler.md) — インジェクション防御・監査証跡・スケジューラ
- [webhook-receiver.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/webhook-receiver.md) — Webhook受信
- [scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) — 定期レポート
- [mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md) — .mcpbパッケージ化と --mock モード
- [verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) — 実ショップ実測の記録（範囲・時期・未実測）
- [examples/github-actions-daily-report.yml](https://github.com/5himq/base-mcp-jp/blob/main/docs/examples/github-actions-daily-report.yml) — 定期レポートのGitHub Actions例（実物）
- [../SUPPORT.md](../SUPPORT.md) — サポート案内
- [../SECURITY.md](../SECURITY.md) — セキュリティポリシー
- [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md) — コントリビューション案内
- [../CHANGELOG.md](../CHANGELOG.md) — 変更履歴（版固定利用者は同梱tarball内のCHANGELOG.mdで該当版を確認）
- [../README.md](../README.md) — 日本語README（正本）
- [../README.en.md](../README.en.md) — English README
- [../server.json](../server.json) — 公式MCPレジストリ用メタデータ
- [../manifest.json](../manifest.json) — .mcpb用マニフェスト

開発に参加する場合は、まず [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md)（開発環境・検証手順・版数更新の全箇所）を読んでください。脆弱性の報告は公開Issueではなく [../SECURITY.md](../SECURITY.md) の手順で非公開に連絡してください。

開発・運営に関する内部資料はこのリポジトリには置きません。
