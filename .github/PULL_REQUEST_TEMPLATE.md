## 変わったこと

<!-- 利用者の言葉で、最大3点。安全・正確さに関わる変更は影響する操作名を明記 -->

## 互換性

- 破壊的変更: なし／あり（ある場合は移行手順と影響範囲）
- 設定・環境変数の追加/変更: なし／<名前と既定値>

## 検証

- [ ] `npm test` 合格（件数: <実測>件）
- [ ] `npm run check-docs` 合格
- [ ] `npm run typecheck` 合格
- [ ] ツール・プロファイル・環境変数・CLIフラグを変えた場合、文書側（docs/tools.md、README日英、docs/setup-guide.md、llms.txt、server.json）まで同じPRで追随した
- [ ] ツール数・版数を変えた場合、index.html meta件数・og-image.png生成元テキストとの一致（件数は画像に入れない）・package.json/server.json/manifest.json説明文内件数・docs/api-coverage.md・sitemap.xml lastmod までそろえた
- [ ] 配布物（package.json files・manifest.json・server.json・scripts/pack-mcpb.mjs等）を変えた場合、`npm run verify:distribution` 合格
- [ ] 実トークン・実在の個人情報を含めていない（テストはモックのみ）
- [ ] 安全ゲート（有効化フラグ＋confirm、危険操作の対象ID再入力、マスキング既定）を弱めていない

## 既知の限界

<!-- 実ショップ未実測の範囲など、正直に書く -->
