# base-mcp-jp — BASEショップをAIに日本語で頼める道具

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-5himq-base-mcp-jp-84508e58/badge.svg)](https://www.tensorblock.co/mcp/servers/github-5himq-base-mcp-jp-84508e58)

[![npm](https://img.shields.io/npm/v/base-mcp-jp)](https://www.npmjs.com/package/base-mcp-jp)
[![CI](https://github.com/5himq/base-mcp-jp/actions/workflows/ci.yml/badge.svg)](https://github.com/5himq/base-mcp-jp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

**v0.0.76・138ツール＋Prompts最大8件＋Resources最大3件＋テンプレート1件／npm公開済み／無料（MIT）**

管理画面を開いて、未発送を数えて、在庫を目で追って、売上を電卓で足す。その作業を、AIに日本語で一言頼むだけに変える道具です。

> 「今月の売上は？　未発送は残ってる？　在庫が少ない商品は？」
>
> ——と聞けば、答えが返ってきます。コードを書く必要はありませんが、Node.js 20以上の用意、設定ファイルの編集、Personal Access Tokenの発行と入力は必要です。

BASEのショップ運営を、**MCPに対応したAIならどれでも**、日本語で話しかけて頼めるようにするMCPサーバーです。すごいのは大きく3つです。

1. **公式APIを全部入りで、しかもその先まで**：BASE公式APIの37エンドポイントを37件すべて実装したうえで、APIには無い「売上集計・未発送の滞留チェック・商品ページの健康診断・発注候補・価格試算」といった運営の実務をローカル計算で補い、全138ツールにしました。朝の確認は `shop_overview` 1回で、ショップ・在庫僅少・未発送・直近売上がまとめて返ります。
2. **怖くない設計が既定**：推奨設定（`--readonly`）では書き込み用ツール自体を出しません。付けない場合も、書き込みは明示的に有効化するまで実行されません。購入者の氏名・住所・電話・メールは既定で伏せて返します。削除・公開切替・発送・キャンセルは既定で無効で、有効化しても対象IDの再入力と確認がそろわないと動きません。「AIが勝手に消したり公開したりしないか」という一番の心配に、既定値で答えています。
3. **導入の前提が明確**：必要なのはBASEのショップ、MCPに対応したAI、Node.js 20以上、Personal Access Tokenです。OAuthアプリ申請は不要で、設定を生成して既存設定へ追加すれば使えます（生成結果の `_note` 除去・トークン置換・既存設定へのマージ・バックアップ推奨。クライアントにより設定形式が異なる場合があります）。このサーバーがトークンを送る先はBASE APIのoriginだけです（開発用のlocalhostモック上書きを除く）。ただし設定ファイルには平文で保存され、AIクライアント側の同期や外部実行環境で動かす場合は保管先もその環境になります。また、AIが読んだ商品・注文の要約は、利用するAIサービスへ渡ります。購入者情報は既定で伏せますが、AIサービスのデータ取扱いも確認してください。トークンなしで試せるモックモードもあります。

**実測済みです。** 公式APIの全37エンドポイントを実装し、うち29件は実トークンで実ショップに対して正常応答を確認済みです（書き込み・削除を含む。残り8件は注文系で、実注文がないと測れないため未実測と明記しています）。公式MCPレジストリにも掲載済みです。検証の内訳は [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) にあります。

**30秒で試す（トークンなし）**：AIクライアントの設定に次を登録し、「ショップの状態を教えて」と話しかけてください。架空データで雰囲気が分かります。

```json
{
  "mcpServers": {
    "base-mcp-jp": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--mock", "--readonly"]
    }
  }
}
```

同人・クリエイターのショップから、複数店舗を回す運営まで想定しています。イベント前の在庫チェック、未発送の見落とし防止、売れ筋と死に筋の把握、告知文の下書き——管理画面で何画面も開いていた確認を、会話に置き換えてください。

> **非公式ツールです。** BASE株式会社の公式・提携・推奨を受けたものではありません。BASE API v2（β）を利用しており、β版のため仕様は予告なく変わる場合があります。重要な操作の前後には、BASEの管理画面でも状態を確認してください。
> English: [README.en.md](README.en.md)

## AIに渡す用リンク（コピペで使えます）

導入をAIに手伝わせたいときは、次の文をそのままAIに貼ってください。AIが入口ファイル（llms.txt）から手順と安全設計を読んで案内します。

```text
次のllms.txtを読んで、base-mcp-jpの導入を手伝ってください。
https://5himq.github.io/base-mcp-jp/llms.txt
トークンの値は聞かないでください。発行と設定ファイルへの入力は私がやります。
まずは読み取り専用（--readonly）で始めたいです。
```

| 用途 | リンク |
|---|---|
| AI向け入口（llms.txt） | https://5himq.github.io/base-mcp-jp/llms.txt |
| 紹介ページ（GitHub Pages） | https://5himq.github.io/base-mcp-jp/ |
| npm（導入は `npx -y --ignore-scripts base-mcp-jp`） | https://www.npmjs.com/package/base-mcp-jp |
| GitHubリポジトリ | https://github.com/5himq/base-mcp-jp |
| 全ツール一覧 | [docs/tools.md](docs/tools.md) |
| セットアップ案内（質問形式） | [docs/setup-guide.md](docs/setup-guide.md) |
| 質問・不具合報告 | https://github.com/5himq/base-mcp-jp/issues |
| サポート案内 | [SUPPORT.md](SUPPORT.md) |

**配布状態**：正規の導入経路はnpm（`npx -y --ignore-scripts base-mcp-jp`）です。公式MCPレジストリにも掲載済みです（`server.json` 同梱）。導入経路はnpm経由が正規です。.mcpb版は `manifest.json` と作成手順（[docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md)）を用意し、v0.0.49で実パックと同梱物検証まで確認済みですが（実測した版数は [docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md) に明記）、完成した `.mcpb` ファイルの配布はまだ行っておらず、ホストアプリへの実機インストールも未検証です。

**文書リンクの方針**：npm tarballに同梱される文書（全ツール一覧 `docs/tools.md`・セットアップ案内 `docs/setup-guide.md`・文書索引 `docs/README.md`・`README.en.md`・`SUPPORT.md`・`SECURITY.md`・`CHANGELOG.md`・`LICENSE`）へのリンクは相対リンクで、同梱版（導入した版と一致する文書）を指します。全ツール一覧（`docs/tools.md`）とセットアップ案内（`docs/setup-guide.md`）はnpm tarballにも同梱しており、同梱版は導入した版と一致します。同梱されていない文書（レシピ・定期レポート・設計文書等）へのリンクはGitHubの `main` ブランチ（最新）へのリンクのため、版数を固定して導入した場合（`base-mcp-jp@0.0.76` 等）は、そちらの文書の方が新しく、使っている版に無い機能や手順が書かれていることがあります。その場合は、AIの設定の引数にある版数表記（`base-mcp-jp@<版数>`）で手元の版数を確認し（版数なしの `npx -y --ignore-scripts base-mcp-jp --version` は最新版を表示するため、手元の版数の確認にはなりません）、[CHANGELOG.md](CHANGELOG.md) でその版の変更内容を確認してください。

## 目次

- [何ができるか](#何ができるか)
- [まず試す（トークンなし）](#まず試すトークンなし)
- [導入（前提と手順）](#導入前提と手順)
- [話しかけ例](#話しかけ例)
- [安全設計](#安全設計)
- [代表ツール](#代表ツール)
- [通知・多店舗・定期レポート](#通知多店舗定期レポート)
- [FAQ](#faq)
- [ドキュメント案内](#ドキュメント案内)
- [開発者向け](#開発者向け)
- [検証の限界](#検証の限界)
- [ライセンス](#ライセンス)

## 何ができるか

| やりたいこと | 例 |
|---|---|
| 今日の状態を一目で見る | ショップ・在庫僅少・未発送・直近売上を1回でまとめて取得 |
| 売上を知る | 今月／期間別の売上合計・件数・平均単価・日別推移・決済手段別 |
| 発送漏れを防ぐ | 未発送を古い順に一覧、滞留日数、ピッキングリスト、梱包明細 |
| 在庫を守る | 在庫僅少・売り切れ抽出、発注候補、棚卸し表、滞留在庫 |
| 商品ページを直す | 説明文なし・画像なし・価格の桁ミス疑い・カテゴリ未設定などを点検 |
| 売れ筋を知る | 商品別ランキング、死に筋候補、カテゴリ別・キャンペーン別分析、リピーター率 |
| 商品を登録・編集する | 非公開の下書き作成、CSV一括登録、在庫・価格・種類・画像の編集 |
| 通知する | 在庫・未発送・売上をSlack／Discordへ通知、多店舗の横断集計 |
| 文章と価格を考える | 商品説明・SEOタイトル・SNS告知の下書き、原価と利益率からの価格候補 |
| 先の計画を試算する | 売上目標に必要なペース、発送完了見込み、送料無料ライン候補、段階値下げ案 |
| 記録を残す・比べる | カタログ書き出しと差分プレビュー、棚卸し表、完全性目録（SHA-256） |

公式APIの37エンドポイントをすべて実装したうえで、APIにない集計・点検・計画系をローカル計算で補っています。
**全138ツールのカテゴリ別一覧は [docs/tools.md](docs/tools.md)** にあります。どれを使えばいいか分からなくても大丈夫です。AIが説明文を読んで選びますし、迷ったら「やりたいこと」を渡すと候補を返す `recommend_tools` もあります。よく使う頼み方の雛形（Prompts最大8件）と、ショップ状態の読み取り専用スナップショット（Resources最大3件＋テンプレート1件）も登録されます（業務別プロファイルでは件数が減ります。代表ツールの表を参照）。

## まず試す（トークンなし）

実ショップにつなぐ前に、架空データで雰囲気だけ確かめられます。モックモードもMCPサーバーなので、ターミナルで単体起動しても操作画面は出ません。AIクライアントの設定で、トークンの代わりに引数へ `--mock` を付けて登録し、AIへ「ショップの状態を教えて」と話しかけてください。終了はAIクライアント側でサーバーを止めるか、設定を外して再起動します。

まず設定の形だけ見たい場合は、次を実行してください。どちらも表示して終了します。

```bash
npx -y --ignore-scripts base-mcp-jp --print-config="<クライアント>"   # <クライアント> を使うAIの生成先名へ置き換えて実行
npx -y --ignore-scripts base-mcp-jp --doctor                # このターミナルの設定を診断（トークンの値は表示しません）
```

`--doctor` はトークンが無いと「未設定」と表示してエラー終了しますが、モックを試す前なら異常ではありません。設定生成は `--print-config=<クライアント>` 形式で、生成する設定は読み取り専用（`--readonly`）です。対応クライアントの全一覧と形式差は導入節・FAQにあります。形式はクライアントごとに異なるため、生成結果の `_note` の案内どおりに貼ってください。

## 導入（前提と手順）

必要なのは、BASEのショップ、**Node.js 20以上**、MCPに対応したAI、そしてBASEのPersonal Access Tokenです。OAuthアプリ申請は不要です。先にターミナルで `node --version` を実行し、20以上と表示されるか確認してください。AIサービス側の料金・利用条件は別途かかります。

1. [BASE Developers](https://developers.thebase.com) でPersonal Access Tokenを発行します。スコープは最小限の `user.read` / `items.read` / `orders.read` がおすすめです（発行後に変更できません）。
2. 使っているAI向けの設定を生成するのが確実です。対応する生成先は claude-desktop / cursor / vscode / codex / gemini-cli / cline / windsurf / generic で、形式はクライアントごとに異なります（codexはTOML文字列、vscodeは `servers` キー、その他は `mcpServers` キー）。たとえばClaude Desktopなら `npx -y --ignore-scripts base-mcp-jp --print-config=claude-desktop`、Cursorなら `--print-config=cursor` を実行し、表示された `_note` の案内に従ってください。Windowsでは生成結果の形（`cmd /c npx ...`）を優先してください。既に他のMCP設定がある場合は、ファイル全体を置き換えず、バックアップを取ったうえで `base` の項目だけを追加してください。下は手で書く場合の例です（Claude Desktopは `claude_desktop_config.json`、Cursorは `.cursor/mcp.json`）。

```json
{
  "mcpServers": {
    "base": {
      "command": "npx",
      "args": ["-y", "--ignore-scripts", "base-mcp-jp", "--readonly"],
      "env": { "BASE_ACCESS_TOKEN": "ここに発行したトークン" }
    }
  }
}
```

3. AIを再起動して、「ショップ情報を確認して」と話しかけてください。うまくいかないときは「セットアップを診断して」（`setup_diagnosis`）と頼むと、トークンの値や個人情報を出さずに、失敗理由を分類して次の一手を示します。

導入時の `npx -y --ignore-scripts` は、依存パッケージのinstall scriptを実行せずに取得・起動する形です（本パッケージの起動にinstall scriptは不要です）。`--print-config` の生成結果と定期レポートの案内も同じ形です。上の設定は読み取り専用（`--readonly`）が既定です。まずこれで始め、書き込みが必要になったら `--readonly` を外してください（外しても書き込みは有効化フラグ＋確認がそろうまで実行されません）。`--print-config` で生成する設定も同じ読み取り専用です。

**版数の固定について**：上の `npx -y --ignore-scripts base-mcp-jp`（版数なし）は、起動のたびにnpmの最新版を取得します。自動で新しくなる反面、意図しない更新で挙動が変わることもあります。版数を固定したい場合は、設定の引数を `["-y", "--ignore-scripts", "base-mcp-jp@0.0.76", "--readonly"]` のように版数付きにしてください（`--print-config` の生成結果も版数なしなので、固定する場合は生成後に書き換えます）。固定した場合は、更新時に版数を手で上げてください。ただし固定できるのは本パッケージの版数で、依存パッケージは導入時に `package.json` の互換範囲（`^`）で解決されます（lockfileはtarballに同梱しません）。定期レポートのGitHub Actions例は、無人実行で挙動が変わらないよう版数固定が既定です。現在使っている版数は、AIの設定の引数の版数表記（`base-mcp-jp@<版数>`）で確認してください。版数なしの `npx -y --ignore-scripts base-mcp-jp --version` は最新版を表示するだけです。実行ファイルの版数を確かめる場合は、設定と同じ版数を付けた `npx -y --ignore-scripts base-mcp-jp@<設定の版数> --version` を使ってください。


### スコープの選び方

トークンのスコープは発行後に変更できません。足りなければ新しいトークンを発行し直すことになります。最初は最小限から始めるのが安全です。

各行はその操作に必要なスコープだけを示します（上の行の累積ではありません）。読み取り系の多くは対象に応じた `items.read` / `orders.read` も併せて必要です。正確な組み合わせは各ツール説明の「必要なスコープ」を確認してください。

| やりたいこと | 必要なスコープ |
|---|---|
| ショップ情報・商品・注文・売上の確認、分析（読み取りのみ） | `user.read` / `items.read` / `orders.read` |
| 商品下書き作成 | `items.create`（複製は `items.read` も） |
| 在庫・商品・種類・画像の編集 | `items.read` / `items.update` |
| カテゴリ作成・編集 | `items.read` / `item_categories.write` |
| 商品のカテゴリ付け | `items.read` / `items.update` |
| 画像アップロード先の発行 | `files.write`（発行のみ。ファイル送信自体はこのツールでは行いません。一括追加は `items.read` / `items.update` も） |
| 注文メモの更新 | `orders.read` / `orders.update` |
| 注文金額・メール・配送先・配送日時の更新（危険操作） | `orders.read` / `orders.update` |
| 商品削除（危険操作） | `items.read` / `items.delete` |
| カテゴリ削除（危険操作） | `items.read` / `item_categories.write` |
| 種類・画像削除、カテゴリから商品を外す（危険操作） | `items.read` / `items.update` |
| 公開／非公開切替（危険操作） | `items.read` / `items.publish` |
| 発送（危険操作） | `orders.read` / `orders.dispatch` |
| キャンセル（危険操作） | `orders.read` / `orders.cancel` |

迷ったら読み取り3スコープで始めてください。書き込みをしたくなった時点で、書き込みスコープ入りのトークンを発行し直せば十分です。なお、スコープ（トークンの権限）と環境変数フラグ（このツールの安全装置）は別物で、書き込みには**両方**が必要です。詳しい切り分けは [docs/setup-guide.md](docs/setup-guide.md) にあります。

トークンはコード・Gitリポジトリ・チャットに書かないでください。漏れたら即座に失効させて発行し直してください。

## 話しかけ例

そのままコピーして使えます。ただし通知送信と商品登録・編集の例は、推奨設定の `--readonly` ではツール自体が出ないため、そのままでは実行できません。使う場合は設定引数から `--readonly` を外してください（書き込みは有効化フラグ＋確認、通知は確認＋`dry_run: false` が別途必要です）。

- 「ショップの今の状態をまとめて教えて」
- 「今月の売上と、未発送の注文を古い順に教えて」
- 「在庫が5個以下の商品を一覧にして。イベント前に補充したい」
- 「売れ筋トップ10と、最近売れていない公開中の商品を教えて」
- 「説明文や画像が足りない商品ページを、直すべき順に教えて」
- 「この商品の説明文の下書きを作って。事実はこれだけ使って」
- 「原価500円、目標利益率30%で価格候補を出して」
- 「未発送をSlackに通知して。送る前に内容を見せて」

場面別にもう少し挙げます。

- **朝の確認**：「未発送で3日以上滞留している注文はある？　発送チェックリストも作って」
- **イベント前**：「在庫が少ない順に一覧にして。棚卸し表（CSV）も出して」
- **月末**：「今月の売上レポートをMarkdownで作って。日別推移と決済手段別も入れて」
- **商品登録**：「このCSVを検証して、問題なければ非公開の下書きとして登録して。公開はしないで」
- **価格相談**：「送料込みで利益率30%を守れる価格候補と、送料無料ラインの候補を出して」
- **改善点検**：「公開中なのに在庫0の商品と、価格の桁ミスが疑わしい商品を洗い出して」

## 安全設計

店主が一番心配なのは「AIが勝手に消したり、公開したり、購入者にメールを送ったりしないか」だと思います。BASE側データを変える書き込みと危険操作は、既定では実行できないように止めてあります（例外は下の1項目めにある通知送信・店舗切替・キャッシュ消去で、いずれも確認条件付きです）。

- **書き込みは既定無効（読み取り専用設定を推奨）**：BASE側データを変える書き込みは環境変数 `BASE_MCP_ENABLE_WRITE=1` を付け、さらに1回ごとに `confirm: true` を付けたときだけ実行されます。どちらか欠けると、現在状態と影響の**プレビューだけ**が返ります。例外は、通知送信（`notify_*`。`confirm: true`＋`dry_run: false` が必要で、書き込み有効化フラグは不要）、店舗プロファイル切替（`switch_shop_profile`。確認必須、BASE側データは変えません）、ローカルキャッシュ消去（`clear_cache`。確認不要、BASE側データは変えません）です。
- **危険操作は既定無効**：削除・公開／非公開の切替・発送・キャンセル・注文の個人情報更新（12件）は、`BASE_MCP_ENABLE_WRITE=1`（書き込み有効化）に加えてグループ別フラグ＋確認＋**対象IDの正確な再入力**がそろったときだけ動きます（グループ別フラグだけでは実行されません）。実行は監査ログ（危険操作12件のみ。時刻・ツール・グループ・対象ID・結果・プロファイル名で、個人情報とトークンは含みません。既定は標準エラー出力で、`BASE_MCP_AUDIT_LOG` を設定した場合だけファイルへ追記し、連番とハッシュチェーンも付けます。通常の書き込みは監査対象外です）に残ります。ハッシュチェーンは改変を「検知」するためのもので、書き換え自体を防ぐ不変の記録ではありません。ファイルと末尾アンカーを丸ごと差し替えられた場合は検知できないため、監査ファイルは別途保管してください。`BASE_MCP_AUDIT_HMAC_KEY`（16文字以上）を設定すると行ハッシュがHMAC-SHA256になり、鍵なしではチェーンを再計算できません（検証にも同じ鍵が必要です）。
- **購入者情報は伏せて返す**：注文の氏名・住所・電話・メールは既定でマスキングされます。発送作業で必要なときだけ、許可の環境変数と明示指定の両方を付けます。顧客分析はハッシュ化IDだけで行います。
- **トークンの送信先はBASE API originだけ**：通常のローカル実行（stdio）では、このサーバーはトークンをBASE API以外へ送らず（localhostモック上書きを除く）、ログ・エラー・戻り値にも含めません。設定ファイルは平文で、クライアント同期・外部実行環境では保管先がその環境になります。一方、AIが読んだ商品・注文の要約は利用するAIサービスへ渡ります。通知を有効にすれば、通知文は設定した通知先へ送られます。定期レポートを外部の実行環境で動かす場合は、トークンの保管先もその環境になります。
- **危険操作の本人確認（対応クライアントのみ）**：AIクライアントが確認ダイアログ（Elicitation）に対応している場合、危険操作の実行直前に、利用者本人へ対象IDの再入力と確認チェックを求めます。対応していないクライアントではこの確認は出ず、対象ID再入力（`confirm_target_id`）の一致確認のみで判定します。ダイアログが誤動作する場合は環境変数 `BASE_MCP_DISABLE_ELICITATION=1` で無効化できます（対象ID再入力は維持されます）。
- **二重実行を防ぐ**：書き込みは自動再試行しません。結果が分からない失敗では「結果不明」と明示するので、状態を確認してからやり直せます（実行されなかったことが分かるエラーでは、その旨を返します）。商品作成直後は非公開の下書きです。公開切替は危険操作として既定無効で、有効化と対象ID再入力が必要です。
- **上限と保護**：触らせたくない商品ID（`BASE_MCP_PROTECTED_ITEM_IDS`。明細にその商品を含む注文の発送・キャンセル・金額変更・メモ更新等の注文操作も止めます）とカテゴリID（`BASE_MCP_PROTECTED_CATEGORY_IDS`）の保護、1セッションの書き込み上限（任意。環境変数 `BASE_MCP_MAX_WRITES_PER_SESSION` を設定した場合のみ有効で、未設定では上限なし）、業務別にツールだけを出すプロファイル（`--profile=catalog|orders|analytics|marketing`）、読み取り専用モード（`--readonly`）があります。
- **最小権限が効く**：読み取りスコープだけのトークンなら、万一漏れても書き込みはできません。

詳しくは [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) と [SECURITY.md](SECURITY.md) を参照してください。

## 代表ツール

138件の内訳は、接続確認9・商品/在庫の閲覧12・注文/発送の閲覧11・売上/顧客分析10・分析/点検36・計画/試算19・通知3・書き込み22・文章/価格補助4・危険操作12です。公式APIの37エンドポイントに、APIにない集計・点検・計画をローカル計算で足したため件数が多くなっています。全部を覚える必要はなく、日常で使うのは下の表に名前を挙げた代表35件です（危険操作の行は代表4件＋「ほか8件」で、残り8件まで含めると43件になります）。全件は [docs/tools.md](docs/tools.md) にあります。

ツールが多すぎてAIが選びにくい場合は、業務別プロファイルで出す範囲を絞れます（共通8件を含む件数）。既定は全件（`all`）ですが、普段の業務が決まっているなら該当プロファイルの指定がおすすめです。引数に `--profile=orders` のように足すか、環境変数 `BASE_MCP_TOOL_PROFILE` で指定します。`--readonly` と併用できます。

PromptsとResourcesも、対応するツールが出るプロファイルでのみ登録されます（プロファイル外のツールを指示する雛形を出さないため）。件数は次のとおりです。

| プロファイル | ツール | `--readonly` 併用時 | Prompts | Resources | 向いている業務 |
|---|---:|---:|---:|---|---|
| `all`（既定） | 138 | 100 | 8 | 3＋テンプレート1 | 全業務を1つの設定で使う |
| `catalog` | 66 | 38 | 3 | 3＋テンプレート1 | 商品登録・在庫・カテゴリ |
| `orders` | 30 | 20 | 1 | 1（`base://shop` のみ） | 注文確認・発送 |
| `analytics` | 58 | 54 | 5 | 1（`base://shop` のみ） | 売上・在庫・顧客の分析 |
| `marketing` | 15 | 13 | 3 | 2＋テンプレート1 | 告知文・商品説明・価格相談 |
| `readonly` | 100 | 100 | 8 | 3＋テンプレート1 | 読み取り専用のみ。まず安全に試す（`--readonly` と同等） |

| 分類 | 代表ツール |
|---|---|
| まず使う | `shop_overview`（総合概要）、`get_shop`（接続確認）、`setup_diagnosis`（診断）、`recommend_tools`（ツール推薦） |
| 商品・在庫 | `list_items`、`get_item`、`low_stock_items`、`stocktake_sheet`（棚卸し表）、`export_catalog` |
| 注文・発送 | `search_orders`、`get_order`、`picking_list`、`fulfillment_aging`（未発送滞留） |
| 売上・分析 | `sales_summary`、`best_sellers`、`shop_insights`（改善提案）、`customer_insights`、`sales_report` |
| 点検 | `item_health_check`、`price_outliers`（桁ミス疑い）、`uncategorized_items`、`duplicate_items` |
| 通知・多店舗 | `notify_low_stock`、`notify_undispatched`、`notify_daily_sales`、`multi_shop_summary` |
| 書き込み（要有効化） | `create_item_draft`、`import_item_csv_drafts`、`update_stock`、`adjust_stock`、`update_item` |
| 危険操作（既定無効） | `delete_item`、`set_item_visibility`、`dispatch_order`、`cancel_order` ほか8件 |

## 通知・多店舗・定期レポート

- **Slack／Discord通知**：通知ツールは `--readonly` では出ません（使う場合は外してください）。本文のプレビュー確認（`dry_run`、既定）には Webhook URL は不要で、未設定でも在庫・未発送・売上の通知本文を確認できます。Webhook URL（環境変数 `BASE_MCP_WEBHOOK_URL`）が必須なのは実送信のときだけです。Webhook URL自体が秘密情報なので、公開したり共有したりしないでください。本文に購入者情報は含みません。実際に送信するには、設定済みの Webhook URL に加えて確認と `dry_run: false` の両方が必要です（未設定・不正な場合は送信されずエラーになります）。
- **多店舗**：`BASE_MCP_SHOPS` に店舗名を並べ、各トークンを `BASE_MCP_TOKEN_<店舗名の大文字>` に置くと、`multi_shop_summary` で横断集計できます（`--readonly` でも可）。店舗プロファイルの切替もできます（切替は確認必須。`--readonly` では切替ツールは出ません）。呼び出し開始時に操作対象を固定し、途中の切替の影響を受けにくくしていますが、書き込み前には対象プロファイルの確認をお願いします。注意が3つあります。(1) 多店舗を設定しても、起動には既定トークン（`BASE_ACCESS_TOKEN`、またはトークンファイル）が必要です（`default=<店舗別トークンの環境変数名>` で別envを定義した場合を除く）。それ以外では店舗別トークンだけでは起動しません。(2) 横断集計の対象は「defaultプロファイルの店舗＋定義した店舗」で、default店舗も含まれます。defaultと同じ店舗を定義に含めると二重に数えます。(3) 店舗名は英数字・ハイフン・アンダースコア（64文字以内）で、大文字化して環境変数名を作るため、`my-shop` と `my_shop` のような名前は衝突してエラーになります。名前とトークン環境変数を明示したい場合は `BASE_MCP_PROFILES="main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"` 形式も使えます（こちらが優先され、`BASE_MCP_SHOPS` は無視されます）。詳しくは [docs/setup-guide.md](docs/setup-guide.md) のQ8を参照してください。
- **定期レポート**：同梱の `scripts/daily-report.mjs`（npm経由では `npx -y --ignore-scripts --package base-mcp-jp@0.0.76 base-mcp-jp-daily-report`）で、cronやGitHub Actionsから売上・未発送・在庫僅少を定期通知できます。対象はdefaultプロファイルの1店舗のみで（`default=` で別envを定義した場合はその店舗）、多店舗の横断集計には対応していません。手順は [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md)。
- **他のMCPとの連携**：月次売上を会計系へ下書き連携する、商品表示のチェック材料を集める、といったレシピを [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) にまとめています。

## FAQ

### プログラミングができなくても使えますか？
はい。コードを書く必要はありません。ただし、Node.js 20以上とMCPに対応したAIの用意、トークンの発行、設定ファイルへの貼り付けは必要です。あとは日本語で話しかけます。設定自体も、冒頭の「AIに渡す用リンク」をAIに貼れば手伝わせられます（トークンの入力だけはご自身で）。

### AIが勝手に商品を消したり公開したりしませんか？
既定の設定ではしません。削除・公開切替・発送・キャンセルは既定で無効で、`BASE_MCP_ENABLE_WRITE=1` とグループ別フラグの両方で有効化しても、対象IDの再入力と確認がそろわないと実行されません。書き込み全般も、許可の環境変数と確認の両方が必要です。例外として、通知送信（確認＋`dry_run: false`）、店舗プロファイル切替（確認必須）、キャッシュ消去（確認不要）は書き込み有効化フラグなしで動きますが、BASE側の商品・注文データは変えません。

### 購入者の住所やメールがAIに渡りませんか？
既定では伏せて返します。発送作業などで必要なときだけ、あなたが許可を設定して明示した場合に表示されます。画面共有用に全出力を伏せる `--mask-pii` もあります。なお、伏せた後の商品・注文の要約はAIサービスへ渡るため、そのサービスのデータ取扱いも確認してください。

### トークンはどこに保存されますか？
通常の導入では、あなたのPCの設定ファイルの中です（平文で保存されます）。このサーバーがトークンを送る先はBASE APIのoriginのみです（localhostモック上書きを除く）。AIクライアントの同期機能や外部実行環境（定期レポート等）を使う場合は、トークンの保管先もその環境になる点に注意してください。設定ファイルを共有・公開したり、コードやGitリポジトリに書いたりしないでください。

設定ファイルにトークン自体を書きたくない場合は、トークンだけを書いたファイルを別に置き、環境変数 `BASE_ACCESS_TOKEN_FILE` にそのパスを指定できます。読み取りの優先順位は `BASE_ACCESS_TOKEN`（空でない場合）が先で、無い場合にトークンファイルを読みます。ファイルは本人だけが読める権限（0600）にし、パスは絶対パスで指定してください（相対パスは起動時の作業ディレクトリで解決されるため、別のファイルを指すことがあります。監査ログの `BASE_MCP_AUDIT_LOG` も同じ理由で絶対パス推奨です。`--doctor` は相対パスや権限が広い場合に警告しますが、起動自体は止めません。Windowsでは権限チェックを行わないため、ファイルのアクセス制御を自分で確認してください）。トークンファイルは既定トークン専用で、多店舗の店舗別トークンには使えません。

### 同人・クリエイターのショップでも使えますか？
はい。イベント前の在庫チェック、未発送の見落とし防止、告知文の下書きを想定して作っています。

### 対応しているAIは？
MCPに対応したAIならどれでも使えます。設定の生成はClaude Desktop、Cursor、VS Code、Codex、Gemini CLI、Cline、Windsurfに対応しています（形式はクライアントごとに異なります。codexはTOML文字列、vscodeは `servers` キー、その他は `mcpServers` キー）。ただし、表示できるツール数やPrompts／Resourcesへの対応はクライアントごとに異なります。ツールが多すぎる場合は業務別プロファイルで絞ってください。

### うまく動かないときは？
`npx -y --ignore-scripts base-mcp-jp --doctor` はそのターミナルの環境変数だけを診断します（接続確認はしません。MCPクライアント設定内のenvは読みません）。版数を固定して導入している場合は、版数なしの `--doctor` は最新版の診断になり手元の版とずれるため、固定した版数を付けた `npx -y --ignore-scripts base-mcp-jp@<設定の版数> --doctor` を実行してください。接続・スコープの確認は、起動後にAIへ「セットアップを診断して」（setup_diagnosis）と頼んでください。診断結果の読み方は [docs/setup-guide.md](docs/setup-guide.md) のQ6にあります。それでも解決しない場合は [Issues](https://github.com/5himq/base-mcp-jp/issues) へどうぞ（トークンの値は含めないでください）。

### 売上集計の数字は、そのまま会計に使えますか？
いいえ。売上集計は、キャンセル注文を除いた注文合計額を注文日（日本時間）で足した運営確認用の数字です。入金日、送料・割引・手数料の会計上の扱いとは一致しない場合があります。取得上限に達した場合は途中集計と表示されるので、その表示も確認してください。申告や確定入力の前に、管理画面や会計記録と照合してください。

### 料金はかかりますか？
このツールは無料（MITライセンス）です。BASE API v2（β）の料金・発行条件はBASE側の公式案内で最新情報を確認してください。AI側の利用料は各サービスによります。

### ツールが138件もあると、AIが選び間違えませんか？
各ツールの説明文はAIが選べるよう日本語で具体的に書いてあり、迷ったとき用の `recommend_tools` もあります。それでも多いと感じる場合は、業務別プロファイル（`--profile=orders` など）で出す範囲を絞れます。

### 書き込みを使い始めるには？
トークンに書き込みスコープが含まれていることと、環境変数 `BASE_MCP_ENABLE_WRITE=1` の両方が必要です。そのうえで各実行に `confirm: true` が要り、省略時はプレビューだけが返ります。まずプレビューで内容を確認し、問題なければ実行する流れが安全です。

## ドキュメント案内

| 資料 | 内容 |
|---|---|
| [docs/tools.md](docs/tools.md) | 全138ツールのカテゴリ別一覧 |
| [docs/setup-guide.md](docs/setup-guide.md) | セットアップ案内（質問形式・診断の切り分け） |
| [docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md) | 公式API 37エンドポイント対応表（37件中37件） |
| [docs/design-dangerous-ops.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/design-dangerous-ops.md) | 危険操作の設計と安全ゲート |
| [docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md) | 活用レシピ（会計・法務・通知系MCPとの連携） |
| [docs/scheduled-report.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/scheduled-report.md) | 定期レポート（cron／GitHub Actions） |
| [SECURITY.md](SECURITY.md) | セキュリティポリシー |
| [CHANGELOG.md](CHANGELOG.md) | 変更履歴 |
| [docs/README.md](docs/README.md) | ドキュメント索引 |
| [docs/security-scheduler.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/security-scheduler.md) | 定期実行の安全設計 |
| [docs/webhook-receiver.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/webhook-receiver.md) | Webhook受信（開発者向け） |
| [docs/mcpb-and-mock.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/mcpb-and-mock.md) | .mcpbパッケージとモックモード |
| [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md) | 実ショップ実測の記録（範囲・時期・未実測） |
| [CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md) | コントリビューション手順 |
| [llms.txt](https://5himq.github.io/base-mcp-jp/llms.txt) | AIに渡す用の入口ファイル |
| [SUPPORT.md](SUPPORT.md) | サポート案内（質問・不具合報告の前に） |

## 開発者向け

開発・テストにはNode.js 22.12以上（22系）・24系・26以上が必要です（23/25はvitestのengines対象外。利用だけなら20以上で可）。

```bash
git clone https://github.com/5himq/base-mcp-jp.git
cd base-mcp-jp
npm ci --ignore-scripts            # lockfileどおりに依存関係を導入
npm test          # build後にモックテスト（実APIには接続しません）
npm run typecheck
npm run check-docs   # 版数・ツール数・文書整合性のチェック
npm run build
node dist/index.js --version
node dist/index.js --mock   # トークンなし・架空データで起動（MCPクライアントから接続）
```

- 公式API対応状況：[docs/api-coverage.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/api-coverage.md)（37エンドポイント中37件）
- セットアップ詳細：[docs/setup-guide.md](docs/setup-guide.md)
- 活用レシピ：[docs/recipes.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/recipes.md)
- コントリビューション：[CONTRIBUTING.md](https://github.com/5himq/base-mcp-jp/blob/main/CONTRIBUTING.md)

## 検証の限界

- テストはモック中心です。実APIの実測は、2026-12-14に自前の検証用ショップ（非公開、初期状態はテスト商品1件・注文0件・カテゴリ0件）に対して全37エンドポイント中29件を実トークンで実行し、全て正常応答を確認しました（読み取り9件・安全な書き込み14件・危険操作6件。書き込みと削除・公開切替は自作の検証用エンティティに対してのみ実行し、最後に削除して初期状態へ戻しています）。注文詳細1件は存在しないキーでの404エラー応答形状の確認までで、注文系書き込みの残り7件は注文が無いため未実測です（記録は [docs/verification-log.md](https://github.com/5himq/base-mcp-jp/blob/main/docs/verification-log.md)）。MCP経由の全ツール呼び出しや、注文者情報マスキングの実データ確認は含みません。
- 危険操作は既定無効＋対象ID再入力＋プレビューで守っています。発送・キャンセル等の注文系危険操作は実注文が無いため未実測です。
- CIで検証しているのはUbuntu（Linux）上のNode.js 22系最新（開発・テスト）・開発用Node下限（`.nvmrc` の値でのbuild・型検査・テスト）とNode.js 20系最新（実行時スモークとtarball導入。20.0.0ちょうどの下限や、Node.js 20でのbuild・テストは検証範囲外）だけです。Windows向け案内（生成結果の `cmd /c npx ...` 形式・トークンファイル権限チェックなし）は生成形式と仕様に基づくもので、Windows/macOS実機・Node.js 24/26でのCI検証は未実施です。
- 初めて使う場合は、読み取りスコープだけのトークン＋`--readonly` から始めてください。トークンは設定ファイルに平文で保存されるため、ファイルの共有・コミットはしないでください。

## ライセンス

MITライセンスです。全文は [LICENSE](LICENSE) を参照してください。無保証であり、利用によって生じた損害について作者は責任を負いません。
