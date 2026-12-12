# 公開チェックリスト（npm / MCPレジストリ / SEO）

公開操作はしまの確認を得てから実施する。ここは準備済みの手順書。

## 前提・決定事項

- GitHubリポジトリは `5himq/base-mcp`、Pagesは https://5himq.github.io/base-mcp/
- npmパッケージ名は `base-mcp-jp` を維持する。`base-mcp` は別プロジェクト（Baseチェーン向け）が使用中のため使えない。
- 表記は「BASE」のみ。カタカナ表記は使わない。
- バージョンは package.json / server.json / src/server.ts で一致させる（現在 0.3.0）。

## 1. npm公開（しま確認後）

1. npmアカウントでログインできるか確認する（アカウント要否・2FA要否はしま確認事項）。
2. `npm pack --dry-run` で同梱物（dist / README.md / LICENSE）を確認する。
3. `npm publish --access public`（prepublishOnlyで build + test が走る）。
4. 公開後 `npx -y base-mcp-jp` が起動するか、別環境相当で確認する。
5. READMEの「npm公開準備中」注記を外す。

## 2. 公式MCPレジストリ登録（npm公開後）

1. `server.json`（リポジトリ直下、準備済み）と package.json の `mcpName: io.github.5himq/base-mcp` が一致していることを確認する。
2. mcp-publisher CLIで GitHub認証（namespace `io.github.5himq/`）する。認証はしま本人の操作。
3. `mcp-publisher publish` で登録する。
4. 登録後、Glama等の下流ディレクトリへの自動掲載を確認し、必要ならclaimする。
5. Smithery / PulseMCP / mcp.so / Awesome-MCP-Servers への掲載は、公式レジストリ登録後に個別確認する。

## 3. SEO再送信（改名追随）

- Pages canonical / og / 構造化データ / GitHubリンクは `base-mcp` へ更新済み（index.html）。
- Brave Searchへ新URLを再送信する：https://5himq.github.io/base-mcp/ と https://github.com/5himq/base-mcp
  （送信フォーム操作はブラウザ作業。旧URLは301リダイレクトされるため緊急ではない。）
- IndexNowキー設置済みのため、Pages更新後にIndexNowへ新URLを送信する。
- Bingは所有権確認ができないためPages＋IndexNow経由で拾わせる。

## 4. 記事

- Zenn記事下書き：docs/zenn-article-draft.md（公開はしま確認後、Zennアカウント要否も確認事項）。
- note記事はZenn公開後に転載可否を判断する。
- 記事量産下書きと比較ページ：docs/articles/（未発送・在庫アラート・売上・イベント前チェック・説明/価格・比較）。公開はしま確認後。

## 5. 公開前チェック

- [ ] テストpass（npm test）
- [ ] ビルド成功（npm run build）
- [ ] READMEのツール表・安全設計が現行仕様と一致
- [ ] トークン・個人情報がリポジトリに含まれていない
- [ ] 他サービス名を公開物に出していない
