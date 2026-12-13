# コントリビューションガイド

base-mcp-jp への貢献を歓迎します。本プロジェクトは非公式ツールです
（BASE株式会社とは関係がありません）。

## 開発環境

- Node.js 20以上
- `npm install` で依存関係を入れます

```bash
npm test                          # build後にモックテスト（実APIには接続しません）
npm run build                     # dist/ へビルド
npm run typecheck                 # 型検査
node scripts/check-docs.mjs       # 版数・ツール数・ツール名のdocs整合性チェック
node dist/index.js --mock         # トークンなし・架空データで起動
node dist/index.js --version      # バージョン表示
BASE_ACCESS_TOKEN=... node scripts/integration-test.mjs  # 実API統合テスト（読み取りのみ・opt-in）
```

## 守ってほしいこと

- **実トークン・実在の個人情報をコミットしない**でください。
  テストはモック（`test/mock.ts` / `--mock`）だけで完結させます。
- **安全ゲートを弱めない**でください。書き込みは有効化フラグ＋
  `confirm: true`、危険操作はグループ別フラグ＋`confirm_target_id` 一致が
  必須です。個人情報マスキング既定、通知のconfirm必須も同様です。
- **書き込みを自動再試行しない**でください（再試行はGETと注文検索のみ）。
  失敗時は結果不明であることを明示します。
- ツールを追加・変更したら、README.md / README.en.md のツール一覧と
  ツール数、CHANGELOG.md を更新し、`node scripts/check-docs.mjs` を通してください。
- 版数を上げる場合は package.json / src/server.ts / manifest.json /
  server.json / README日英 / index.html / CHANGELOG.md の全箇所をそろえてください
  （check-docsが照合します）。server.json の description は100文字以内です。
- 改善候補は docs/limit-loop.md に番号付きで記録してから、番号順に実装します。

## 脆弱性の報告

公開Issueではなく [SECURITY.md](SECURITY.md) の手順で非公開に報告してください。

## ライセンス

MIT（[LICENSE](LICENSE)）。貢献したコードも同ライセンスで公開されることに同意したものとみなします。
