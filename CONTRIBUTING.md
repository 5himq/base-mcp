# コントリビューションガイド

base-mcp-jp への貢献を歓迎します。本プロジェクトは非公式ツールです
（BASE株式会社とは関係がありません）。

## 開発環境

- Node.js 22.12以上（22系）・24系・26以上（開発・テスト用。vitestのengines `^22.12.0 || ^24.0.0 || >=26.0.0` 準拠で23/25は不可。実行時の利用者は20以上で可）。許容範囲の正本は `package.json` の `devEngines` で、`.nvmrc` は開発用の下限 `22.12.0` を固定しています（nvm利用者は `nvm use` でそろえられます）
- 依存関係は `npm ci --ignore-scripts` でlockfileどおりに入れます（依存関係自体を更新する場合だけ `npm install` を使い、package-lock.jsonの差分を確認してください）。使うnpmの版数は `package.json` の `packageManager` 宣言が正本です
- 型検査（`npm run typecheck`）の範囲は `src/`（`tsconfig.json`、strict）と `scripts/*.mjs`（`tsconfig.scripts.json`、checkJs）です。`test/` は型検査の範囲外です（vitestが変換して実行します。分離tsconfigでのcheckは既存テストの型エラー解消が前提のため、範囲へ入れる場合はその解消とセットで行ってください）

```bash
git clone https://github.com/5himq/base-mcp-jp.git
cd base-mcp-jp
npm ci --ignore-scripts                            # lockfileどおりに依存関係を導入
npm test                          # build後にモックテスト（実APIには接続しません）
npm run build                     # dist/ へビルド
npm run typecheck                 # 型検査
npm run check-docs                # 版数・ツール数・文書整合性チェック
node dist/index.js --mock         # トークンなし・架空データで起動（MCPクライアントから接続）
node dist/index.js --version      # バージョン表示
node dist/index.js --self-test    # 実API・トークンなしの自己診断
```

実ショップで試す場合は、読み取りスコープだけのトークン＋`--readonly` から始めてください。トークンは環境変数かトークンファイル（`BASE_ACCESS_TOKEN_FILE`、権限0600）で渡し、コマンド履歴・コード・Issue・PRに値を書かないでください。

実API統合テスト（読み取りのみ・opt-in）は `scripts/integration-test.mjs` です。CIではトークンなしでSKIP表示の正常終了だけを確認しており、実APIへは接続しません。手元で実行する場合は、読み取りスコープだけのトークンを使い、値がシェル履歴に残らない渡し方にしてください（コマンド行へ `BASE_ACCESS_TOKEN=<値>` と直書きしないでください）:

```bash
read -r -s BASE_ACCESS_TOKEN   # 入力は画面に表示されません。貼り付けてEnter
export BASE_ACCESS_TOKEN
node scripts/integration-test.mjs
unset BASE_ACCESS_TOKEN
```

送信先（`BASE_API_BASE_URL`）は公式ホスト `https://apiv2.thebase.com`（ポートなし／443のみ）と、ローカル確認用の `localhost`／`127.0.0.1` だけを許可し、それ以外はトークンを送らずにエラー終了します。出力は件数と成否のみで、個人情報とトークンの値は出しません。

## 変更の進め方

1. 改善候補・不具合は、まずGitHub Issueに記録します（再現手順と期待する挙動。トークンや個人情報は含めないでください）。脆弱性は公開Issueではなく [SECURITY.md](SECURITY.md) の手順で非公開に報告してください。
2. ブランチを切って変更し、検証手順（下記）を通してからPRを出します。文書だけの変更でも `npm run check-docs` は通してください。
3. ツール・プロファイル・環境変数・CLIフラグを変えた場合は、文書側の追随（docs/tools.md、README日英の件数とプロファイル表、docs/setup-guide.md、llms.txt、server.jsonの環境変数説明）までを同じPRに含めてください。check-docsが検出できるのは一部だけです。

## 守ってほしいこと

- **実トークン・実在の個人情報をコミットしない**でください。
  テストはモック（`test/mock.ts` / `--mock`）だけで完結させます。
- **安全ゲートを弱めない**でください。書き込みは有効化フラグ＋
  `confirm: true`、危険操作はそれに加えてグループ別フラグ＋`confirm: true`＋
  `confirm_target_id` 一致が必須です（グループ別フラグだけでは実行されません）。個人情報マスキング既定、通知のconfirm必須も同様です。
- **書き込みを自動再試行しない**でください（再試行はGETと注文検索のみ）。
  結果が分からない失敗では結果不明であることを明示します（実行されなかったことが分かるエラーではその旨を返します）。
- ツールを追加・変更したら、docs/tools.md の全件一覧、tool-profiles の
  プロファイル割当、README.md / README.en.md のツール数とプロファイル別件数
  （ツール／Prompts／Resources）、index.html の meta
  （description／og:description／twitter:description）の件数、og-image.png
  （生成元テキスト `scripts/og-image-source.txt` と画像をそろえて再生成。
  件数・版数は画像に入れないため陳腐化しません）、package.json / server.json / manifest.json の
  説明文内の件数（readonly件数含む）、docs/api-coverage.md のツール数、
  llms.txt の件数、CHANGELOG.md を更新し、
  `npm run check-docs` を通してください（未割当・未記載・件数不一致は
  check-docsが検出します）。
- 版数を上げる場合は次の全箇所をそろえてください（大半はcheck-docsが照合します。test/ の版数アサーションはテスト実行で確認してください）:
  package.json / package-lock.json（2箇所）/ src/server.ts の
  SERVER_VERSION / manifest.json / server.json（2箇所）/ README.md /
  README.en.md / index.html（JSON-LDと本文）/ llms.txt / docs/tools.md /
  docs/setup-guide.md（版数固定の例）/ docs/scheduled-report.md（版数固定の例）/
  docs/mcpb-and-mock.md / docs/examples/github-actions-daily-report.yml の
  `base-mcp-jp@<版数>` 固定 / .github/ISSUE_TEMPLATE/bug_report.yml / .github/ISSUE_TEMPLATE/question.yml
  （placeholderの版数）/ test/ の版数アサーション /
  CHANGELOG.md（新節追加。旧節見出しは変えない）。
  ツール数を変えた場合は上記の件数箇所（index.html meta・
  package.json / server.json / manifest.json 説明文・docs/api-coverage.md・
  llms.txt）もそろえてください（og-image.png には件数を入れないため
  再生成は不要です）。紹介ページ（index.html）や llms.txt を更新したら
  sitemap.xml の該当URLの lastmod を更新日（日本時間、YYYY-MM-DD）へ
  上げてください（check-docsが最新CHANGELOG節の日付以上であることを
  照合します）。icon.png は512×512、og-image.png は
  1200×630（index.html の og:image:width/height と一致）を維持します
  （寸法・lastmod形式・旧版数/旧ツール数の残存はcheck-docsが照合します）。
  server.json と package.json の description は100文字以内です。
- 版数固定の方針: 利用者向けの通常導入（README・--print-config生成結果）は
  版数なしの `npx -y --ignore-scripts base-mcp-jp` で最新版を取得する形を既定とし、固定したい
  利用者向けに `base-mcp-jp@<版数>` の書き方を案内します。無人実行
  （定期レポートのGitHub Actions例）とRelease文の導入例は版数固定が既定です。
  server.json（レジストリ）と manifest.json（.mcpb）は版数を固定して配布します。
  この方針を変える場合は、README日英・setup-guide・llms.txt・index.html・
  scheduled-report.md の案内をそろえて更新してください。
- server.json の `packageArguments` は読み取り専用既定（`--readonly`）だけを
  宣言します。`--profile=<名前>` のような値付き引数や `--mask-pii` のような
  真偽フラグを宣言すると、レジストリ経由の導入で全利用者に値入力を促したり、
  値を付けた形（`--mask-pii=true`）がCLIに拒否されたりするため、検討のうえ
  宣言しません。必要な利用者はクライアント設定へ直接足してください。
  多店舗トークンは環境変数名が店舗ごとに変わるため、server.json には
  宣言しません（環境変数は必須・安全系の最小集合だけを宣言し、全件は
  docs/setup-guide.md が正本です）。`BASE_MCP_PROFILES` も宣言しないため、
  説明文で触れる場合は「レジストリUIからは設定できず、クライアント設定へ
  手動で追加する」旨を必ず併記してください（check-docs /
  check-server-json が照合します）。
- 検証手順: `npm test`（build込み）→ `npm run typecheck` → `npm run check-docs` →
  `npm run build` → `node dist/index.js --version`（`base-mcp-jp <版数>`）→
  `node dist/index.js --self-test` → `npm run verify:distribution`
  （server.json検証＋npm tarball同梱物の必須/余分混入アサート＋.mcpb実パック＋
  配布物実行スモーク（tarballを一時導入して両binの
  --version/--self-test/daily-report --dry-run を実行し、.mcpbを展開して
  node dist/index.js --version/--self-test を実行する。ネットワーク不使用）の4点）。
  `verify:distribution` はCIのdistributionジョブと同等ではありません。
  ビルドはcheck-packのprepackで1回だけ行い、.mcpb実パックはその成果物を
  再利用します（`pack:mcpb:prebuilt`）。CIのtest／distributionジョブも
  先に1回buildして `test:prebuilt`／`check-pack:prebuilt`／
  `pack:mcpb:prebuilt` で成果物を再利用し、同じdistを繰り返し作りません。
  `prepublishOnly` はビルドを1回だけ行い、成果物を再利用します
  （`test:prebuilt`・`check-pack --prebuilt`・`pack:mcpb:prebuilt`。
  重複ビルド段数はcheck-docsが検査します）。`npm publish` 時に続けて走る
  `prepack`（`scripts/prepack.mjs`）も publish 時は再ビルドせず、
  検証済みのdistをそのまま公開します（`npm pack` 時だけbuildします）。
  ただし `.mcpb` 実パックは
  外部CLI取得と本番依存導入のためネットワークが必要です（下記
  「外部CLIの固定と定期確認」）。CIは
  上記4点に加えて、daily-reportのdry-run／help／version、--print-configの
  全クライアント分スモーク、integration-testの導線確認（トークンなしSKIP）を
  実行し、別ジョブでNode 20実行時のversion／self-test／daily-report dry-runも
  確認します。`npm publish` 時の `prepublishOnly`（作業ツリー清浄・HEAD一致検査・
  build 1回・test:prebuilt・check-docs・
  verify:distribution:prebuilt）にも、これらのCI追加確認は含まれません。公開前は
  `prepublishOnly` だけに頼らず、CIの全ジョブ合格を確認してください。
  公開操作（npm publish・Release・Pages反映）は検証とは別に、明示の指示が
  ある場合だけ行います。
- 改善候補はGitHub Issueに記録してから実装します（上記「変更の進め方」）。

## 公開手順（順序）

公開は次の順序を守ります（順序を入れ替えると、CIで検証していない内容や
版数の食い違う配布物が出るためです）。

1. **版上げ**: 上記「版数を上げる場合は次の全箇所」の全箇所をそろえ、
   CHANGELOGに新節を追加してコミットし、pushします。
2. **CI**: pushしたHEADでCIの全ジョブ合格を確認します（結論の確認は下記 `check-clean-tree` がGitHub APIで機械確認します。ghの導入は前提にしません）。
3. **公開**: 作業ツリーが清浄でHEADがupstreamと一致する状態で
   `npm publish` します（`prepublishOnly` の先頭で
   `scripts/check-clean-tree.mjs` が機械検査します。作業ツリー清浄・
   HEADとupstream／実リモートの一致に加え、同梱ファイル
   （`package.json` の `files`＋`docs/README.md`）がHEAD追跡済みで
   内容一致すること（無視された未追跡ファイルの混入防止。`dist/`
   配下はsrc対応の `.js` 以外を拒否）、ブランチが `main` で
   `origin` URLが正規リポジトリであること、HEADに対するCI
   （push）の結論が成功であること（GitHub APIで確認）まで含みます。
   git管理外・detached HEAD・upstream未設定／古いupstream・
   CI未完了／失敗／確認不能では既定で失敗します。
   警告してスキップするのはローカル検証用に `--allow-skip` を明示した
   場合だけであり、公開時はこのフラグを付けず、必ずリポジトリの
   作業ツリーから行ってください）。
4. **Release**: 下記テンプレートでGitHub Releaseを作成します
   （テスト件数は実測値を書きます）。
5. **レジストリ**: 公式MCPレジストリへ `server.json` を登録／更新します
   （npm公開とReleaseの後に行い、レジストリが指す版数が実在する状態に
   してから登録します）。

公開操作（npm publish・Release・レジストリ登録・Pages反映）は検証とは
別に、明示の指示がある場合だけ行います。

## CHANGELOGの型

各版の新節には、変更点に加えて次の2行を必ず含めます（check-docsが
最新節で検査します）。

- 互換性: 破壊的変更の有無（ある場合は移行手順と影響範囲）
- 利用者影響: 設定・環境変数・導入手順への影響（無い場合は「なし」と明記）

この型を導入した版より前の旧節は形式が異なる場合があります（互換性・
利用者影響の行が無い節を含みます）。旧節の見出しと本文は履歴として書き換えず、
形式差はCHANGELOG冒頭の注記で案内します。

## 外部CLIの固定と定期確認

`.mcpb` 実パックで使う外部CLIは `scripts/pack-mcpb.mjs` 内に
名前@版数の文字列で固定します（未固定の取得は実行ごとに結果が変わる
ため禁止。固定形式はcheck-docsが走査します）。この文字列は
Dependabotの対象外のため、月次で上流の新版を確認し、上げる場合は
実パックと同梱物検証を通してから版数を変更してください。開発依存化は
lockfileと配布物への影響確認が別途必要なため採用せず、固定文字列＋
定期確認で運用します。GitHub Actionsの `uses:` はDependabot
（github-actions、グループ化して1つのPRで全件）で追随しますが、実体の挙動変化はCI全ジョブ合格で
確認します。`docs/examples/github-actions-daily-report.yml` の
`setup-node` はDependabot対象外のため、同じPRで手動でそろえてください
（check-docsがCIと例のメジャー不一致を検出します。版数自体は
check-docsへ直書きせず、全Actions同一メジャー・下限以上で検査します）。

## CI検証範囲

CIで検証しているのはUbuntu（Linux）上のNode.js 22系最新（開発・テスト）、
開発用Node下限（`.nvmrc` の値。build・型検査・テスト）と
Node.js 20系最新（実行時スモークとtarball導入。20.0.0ちょうどの下限や
Node.js 20でのbuild・テストは範囲外）だけです。pushイベントのCIは
`main` だけを対象とし、ブランチの検証はpull_requestで行います
（同じコミットの二重実行防止）。開発用Node.jsの許容範囲
（22.12以上・24系・26以上）とWindows向け案内は、engines・生成形式・
仕様に基づくもので、Windows/macOS実機・Node.js 24/26でのCI検証は
未実施です。CIのOS・Node範囲を変えたら、README日英の検証の限界と
本節を同じPRで更新してください（対応はcheck-docsが照合します）。

## 紹介ページ（GitHub Pages）の公開範囲と更新手順

公開対象はリポジトリ直下の `index.html`・`llms.txt`・`icon.png`・
`og-image.png`・`sitemap.xml`・`robots.txt` の6ファイルだけです
（`robots.txt` はプロジェクト配下のため主要クローラには読まれず、
Sitemap宣言も効きません）。対象外はルートの `_config.yml` の
`exclude` で全て除外し、check-docs がルート実物と照合して除外漏れを
検出します。更新手順は次のとおりです。

1. `index.html` / `llms.txt` を変更したら、`sitemap.xml` の該当URLの
   lastmod を更新日（日本時間）へ上げます。
2. OG画像の文言を変える場合は `scripts/og-image-source.txt`（生成元
   テキスト）を先に直し、`python3 scripts/make-og-image.py` で
   `og-image.png`（1200×630）を再生成します。画像には件数・版数を
   入れません（陳腐化防止）。再生成にはPillowと日本語フォント
   （LinuxのNoto Sans/Serif CJK、macOSのヒラギノ、Windowsの游ゴシック／メイリオ等の標準配置を探索します）が必要です。
3. `npm run check-docs` で版数・件数・JSON-LD・sitemap鮮度・
   OG生成元との一致（生成元ハッシュをPNGテキストチャンクへ埋め込み
   照合）・Pages公開範囲の除外漏れを確認します。Pagesへの反映
   （公開操作）は検証とは別に、明示の指示がある場合だけ行います。
4. 反映後は対象6ファイルのURLが表示できることと、対象外の
   `package.json`・`README.md`・`src/server.ts` 等のURLが
   404になることを確認します。対象外が表示できる場合は
   `_config.yml` の `exclude` を直してから再反映してください
   （公開範囲を6ファイルだけに保つための確認です）。

## Release文テンプレート

各版のReleaseは下の型で書きます。候補番号だけの文面にしません。変更点は利用者の言葉で3点以内にまとめ、内部の候補番号・監査用語はCHANGELOGに回します。テスト件数は実測値を書き、推測で書きません。`--print-config` の生成結果の引数は版数なしの `base-mcp-jp` です。Release文へ生成結果を貼る場合は、引数の `base-mcp-jp` を版付きの `base-mcp-jp@<版数>` へ書き換えてください（TOML形式の生成結果も同様です。生成結果をそのまま貼ると、Releaseの版数と導入される版数が食い違う場合があります）。

```markdown
## v<版数> — <利用者に伝わる一言>

### 変わったこと
- <何ができるようになった／何が直ったか。利用者の言葉で最大3点>
- <安全・正確さに関わる変更は、影響する操作名を明記>

### 互換性
- 破壊的変更: なし／あり（ある場合は移行手順と影響範囲を具体的に）
- 設定・環境変数の追加/変更: なし／<名前と既定値>

### 検証
- テスト <実測件数>件合格（モック中心、実APIには接続しない）
- check-docs 合格（版数 v<版数> / <ツール数>ツール）
- 実ショップ実測: 読み取り系のみ／未実施（範囲を正直に書く）

### 既知の限界
- 書き込み・危険操作（削除・公開切替・発送・キャンセル）は実ショップで実行していない。危険操作は既定無効＋対象ID再入力＋プレビュー。
- BASE API v2（β）の仕様変更で動かなくなる場合がある。

### 導入・更新
設定生成は `npx -y --ignore-scripts base-mcp-jp@<版数> --print-config=<クライアント>` で行い、生成された読み取り専用設定（`--readonly`）をAIクライアント設定へ追加してください（ターミナルで `npx -y --ignore-scripts base-mcp-jp@<版数> --readonly` と単体起動しても操作画面は出ません。書き込みを使う場合は設定引数から `--readonly` を外し、有効化フラグと確認をそろえる）
詳細: CHANGELOG の <版数> 節
```

npm説明文は検索結果で切れないよう前半に用途（在庫・未発送・売上集計）、後半に安全条件（書き込み既定無効・読み取り専用設定推奨・マスキング）を置き100文字以内にします。キーワードは英語と日本語（在庫管理・未発送・売上集計・ネットショップ等）の両方を入れ、表記は「BASE」のみとし他サービス名・旧称由来の語は入れません（check-docsが検査します）。

## 脆弱性の報告

公開Issueではなく [SECURITY.md](SECURITY.md) の手順で非公開に報告してください。

## ライセンス

MIT（[LICENSE](LICENSE)）。貢献したコードも同ライセンスで公開されることに同意したものとみなします。
