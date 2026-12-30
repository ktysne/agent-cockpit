# agent-cockpit の開発

agent-cockpit 自体を開発するときの入口です。利用者向けの導入は [setup.md](setup.md)、画面と機能は、利用者向けマニュアル(https://ktysne.info/agent-cockpit/manual/)にあります。

## 最初に読むもの

| 文書 | 内容 |
|---|---|
| [CLAUDE.md](../CLAUDE.md) / [AGENTS.md](../AGENTS.md) | 開発で守ること(待ち受けと照合、秘匿、マージの条件、モックとの整合など)。2 つは同じ内容に保つ |
| [mock/index.html](../mock/index.html) | 開発者と合意した最終形の見た目と機能の正本。実装はモックにそろえる |
| [docs/handover/ の各資料](handover/) | 実装の計画、決定済みの判断、対応順序、判断待ち、落とし穴 |
| [docs/design/server.md](design/server.md) | 常駐サーバー、フック、画面の設計 |
| [docs/design/doctor.md](design/doctor.md) | 導入の整合の診断の設計。期待値の正本、項目、出力と対処の形 |
| [docs/contracts/routing.md](contracts/routing.md) | 経路設定の共有データの契約 |
| [docs/design/manual.md](design/manual.md) | 利用者向けマニュアルの構成、デモ状態、画面の撮影、配信、検査の設計 |
| [docs/architecture.html](architecture.html) / [docs/architecture-detail.html](architecture-detail.html) | 構成要素と通信経路の図。回答の届け方、PR の登録からマージまでの流れ |
| [docs/poc-results.md](poc-results.md) | PoC で確かめたことと、分かった制約。再現の一式は固定参照 8c701b1 の [`poc/`](https://github.com/ktysne/agent-cockpit/tree/8c701b1e8a5718eccff69f84775f21171b6663d0/poc) にある |
| [docs/cross-review.md](cross-review.md) / [.cross-review.md](../.cross-review.md) | AI クロスレビューの手順と、このリポジトリのレビュー観点 |
| [docs/testing.md](testing.md) | テストを書く、直す、消す基準。何を対象にし、何を書かないか |
| [docs/japanese-guard.md](japanese-guard.md) | 開発者に見える文を日本語に保つフック(クラウドセッション向け) |

## ディレクトリの構成

| 場所 | 中身 |
|---|---|
| `src/server/` | 常駐サーバー。状態の組み立て、保存、PR の取得とマージ、経路の設定 |
| `src/client/` | 導入の点検と適用、常駐サーバーの再起動など、利用者が実行するコマンド |
| `src/hooks/` | Claude Code のフック。`event.js`(イベント送信と常駐サーバーの起動)、`away.js`(離席中の質問待ち)、`answer.js`(回答の配信)、`route.js`(サブエージェントの経路) |
| `src/mcp/` | タスクと判断事項を書き込む MCP サーバー |
| `src/web/` | ダッシュボードの骨格(`index.html`)と診断画面の CSS、HTML、JS の部品。起動時に 1 つの HTML へ合成する |
| `src/shared/` | フック、常駐サーバー、コマンドで共有する定義と解析。`integration-manifest.js`、`review-evaluation.js`、`shell-commands.js` など |
| `src/tray/` | Windows のタスクトレイとショートカットの作成 |
| `src/dev/` | 開発用のイベント再生 |
| `skills/codex/agent-cockpit/` | Codex 向けのスキル |
| `manual/` | 利用者向けマニュアルの原稿、撮影の定義、撮った画像、組み立てた結果(`dist/`) |
| `tools/manual/` | マニュアルの組み立て、検査、デモ状態、撮影 |
| `docs/contracts/` | ツール間で共有するデータの契約 |
| `skills/agent-cockpit/` | メインセッションが読むスキル |
| `skills/update-tools/` | agent-cockpit、ai-cross-review、claude-codex-bridge の更新を確かめて反映するスキル。Claude と Codex で共通 |
| `test/` | テスト |

## 共有データの読み取り

クロスレビュー状態ファイルの本文は `src/server/cross-review-state.js` の `parseCrossReviewState` で正規化します。
ファイルの有無と読み取り失敗、取得不能にする診断の範囲、古い記録かどうかの判断は、`src/server/pull-requests.js` の `readCrossReviewState` が担います。
経路設定は `src/server/routing.js` の `readRouting` と `readRoutingSync` で読み、[経路設定の契約](contracts/routing.md)に従います。
シェルのコマンドは `src/shared/shell-commands.js` の `commandSegmentParts` や `commandWords` で解析します。
`src/` から `tools/` の実装を読み込まないようにします。

新しい経路は、入口の入力を共通処理が受け取る形へ変換し、共通処理へ接続してから、用途固有の方針を適用する順で追加します。
本文の解釈を入口ごとに複製しないためです。
共通処理の迂回は `test/shared-input-boundaries.test.js` で、対象と名前を限定した依存の検査を行います。
この検査は JavaScript 全体の意味解析ではありません。
`pull-request-utils.js` の先頭の `cd … &&` のパス推測だけは、引用符の種類と生のエスケープが必要なため、行の内容を固定した許可リストに残しています。

### 上流の検証データの写し直し

ai-cross-review の状態ファイルの検証データは、上流の checkout と完全な SHA を指定して写し直します。
ネットワークは使わず、`git ls-tree` と `git show` で固定した revision を読みます。
上流の checkout は書き換えません。

```powershell
node tools/import-cross-review-contract.js --checkout D:/Desktop/Develop/ai-cross-review --revision 8f1d5eefeb1a309d55ffe336b3a90f279d6cb9e5
node --test test/cross-review-state-contract.test.js test/routing-contract.test.js test/shared-input-boundaries.test.js test/pull-requests.test.js
```

取り込み先の `test/fixtures/cross-review-state/` は丸ごと置き換わり、`SOURCE.json` に取得元の revision を記録します。
写し直した後は、契約テストと読み手の入口のテストを実行し、期待値を自動修正せずに差分を確認します。

## 画面の骨格と部品

常駐サーバーは `src/web/index.html` にある行全体の印を、同じディレクトリの部品のバイト列で置き換えます。
CSS は `<style>` 内の `/* cockpit:include diagnostics.css */`、HTML は `<!-- cockpit:include diagnostics.html -->`、JS は `<script>` 内の `// cockpit:include diagnostics.js` を使います。

部品を増やすときは `src/web/` にファイルを作り、骨格の挿入したい位置に印を 1 行置きます。
ファイル名は英小文字、数字、ハイフンと `.css`、`.html`、`.js` のいずれかの拡張子だけで構成します。
合成順は骨格の印の位置で決まり、部品内の印は展開しません。
印の行全体(改行を含む)を部品で置き換えるため、必要な末尾改行も部品に含めます。
合成時に改行や文字コードを変換しません。
印が指す部品が無い場合は起動に失敗します。

本番では起動時に合成した HTML を配信し続けます。
骨格と部品の更新時刻と大きさを確認し、合成結果が変わった場合は画面に「再起動が必要」と表示します。
`--dev` では取得のたびに合成し直すため、部品の変更も再起動せずに反映されます。

## テスト

```powershell
npm test
```

- Node.js 22.15.0 以上が必要です。配信スクリプトのテストが、この版で加わった `tls.getCACertificates` を使います。
- テストは `AGENT_COCKPIT_HOME` を一時ディレクトリに設定します。サーバーの単体テストはポート `0` で起動します。
- `ensure-server.js` のテストは空きポートを `AGENT_COCKPIT_PORT` に設定し、ポート `47821` を使いません。
- 開発機の `~/.agent-cockpit` と通常のポートには接続しません。

子プロセスを起動できない環境(Codex の Windows サンドボックスなど)では、`npm test` が `spawn EPERM` で止まります。その環境では、テストファイルを 1 つのプロセスで流す次のコマンドを使います。

```powershell
npm run test:inprocess
```

`test/ensure-server.test.js` は常駐サーバーを子プロセスで起動するので、この環境では失敗します。報告では、その失敗を「子プロセスを起動できないため未確認」と書き、ほかのテストの合否と分けます。

## リリース

実行前に `npm install` を済ませ、`node_modules\basic-ftp` があることを確かめます。
Node.js 22.15.0 以上が必要です。
リリースは、リポジトリ直下の `release.bat` を 1 回実行すれば終わります。
追加作業があるバージョンでは、先に [更新手順](update.md) の「バージョンごとの追加作業」に `### vX.Y.Z` の節で手順を書き、`main` に入れておきます。

1. `main` ブランチで `release.bat` を実行し、リリースするバージョンを `X.Y.Z` か `vX.Y.Z` の形で入力します。
2. 表示された手順を確かめ、`y` を入力します。

`release.bat` は、次の順に進めます。

1. `npm test` を実行します。
2. `package.json` と `package-lock.json` の `version` を上げてコミットし、`main` を origin へ push します。
3. 注釈つきの `vX.Y.Z` タグを作って push します。
4. 紹介ページにバージョンを入れて配信します。

常駐サーバーは GitHub の `vX.Y.Z` タグを見て、利用者に更新を知らせます。
途中で失敗したら、同じバージョンで `release.bat` をもう一度実行します。
git の状態から済んだ手順を読み取り、続きから進みます。
タグを push した後で配信だけが失敗したときは、`deploy-site.bat` でも配信だけをやり直せます。
配信の手順は [docs/design/site.md](design/site.md) の「配信」にあります。

`main` の ruleset を有効にして直接の push を拒否すると、`release.bat` はバージョンのコミットを push できず、この手順は使えません。
その場合は、バージョンを上げるコミットを PR で `main` に入れてから、`release.bat` を同じバージョンで実行します。
この場合も、残りの手順(テスト、タグ、配信)は `release.bat` が進めます。

## 開発用の起動

普段使いの保存先と分けるため、一時保存先と別のポートで起動します。`--dev` を付けると、受信した項目名と通知の種類を `GET /api/dev/fields` で確かめられます。
`--dev` では画面の HTML を取得のたびに骨格と部品をディスクから読み直して合成します。
本番では起動時の HTML を配信し続けるため、配置済みの画面へ切り替えるには常駐サーバーの再起動が必要です。

```powershell
$env:AGENT_COCKPIT_HOME = Join-Path $env:TEMP 'agent-cockpit-dev'
npm start -- --port 48377 --dev
```

## イベントの再生

別の端末で一時保存先を設定してサーバーを起動します。

```powershell
$env:AGENT_COCKPIT_HOME = Join-Path $env:TEMP 'agent-cockpit-replay'
npm start -- --port 48377 --dev
```

もう一つの端末でも同じ保存先を設定し、イベントを再生します。

```powershell
$env:AGENT_COCKPIT_HOME = Join-Path $env:TEMP 'agent-cockpit-replay'
node src/dev/replay.js
Invoke-RestMethod http://127.0.0.1:48377/api/state | ConvertTo-Json -Depth 8
```

状態には、許可待ちの開始と解消、終了したサブエージェント、codex-agent の監査行、稼働中のサブエージェントと `Stop` による待機が含まれます。
`SessionEnd` を送った再生用セッションは一覧から消えます。

## マニュアル

設計は [docs/design/manual.md](design/manual.md) にあります。

| コマンド | すること |
|---|---|
| `npm run manual:build` | 原稿から `manual/dist/` を組み立て直す。原稿を直したら実行して、結果もコミットする |
| `npm run lint:manual` | 組み立ての結果、画面の文言、画像、リンクを検査する。`npm test` からも走る |
| `npm run manual:capture -- [定義名...]` | デモ状態の常駐サーバーと Edge(または Chrome)のヘッドレスで画面を撮り、`manual/img/` を更新する。画面を変えたら実行する |
| `npm run manual:demo -- [シナリオ名] [--port N] [--fixed]` | デモ状態の常駐サーバーを起動したままにする。原稿を書くときに画面を見ながら確かめる |

撮影とデモは、一時ディレクトリの保存先と偽の `gh` を使います。普段の `~/.agent-cockpit/`、`~/.claude/`、ポート `47821` の常駐サーバーには触れません。
ブラウザは環境変数 `MANUAL_BROWSER` で指定でき、無ければ Edge と Chrome の既定の場所を探します。

配布ページの画像の撮影と配信は、[docs/design/site.md](design/site.md) を参照してください。
配信はリポジトリ直下の `deploy-site.bat` で行います。
配信もリリースと同じく、`npm install` で入れる `basic-ftp` と Node.js 22.15.0 以上が要ります。

## アプリアイコン

元画像は `assets/agent-cockpit_icon.png` にあります。64×64 の画面用画像は次のコマンドで作り直せます。ショートカット用の ICO は、インストール時に元画像から生成されます。

```powershell
powershell.exe -NoProfile -File ".\tools\make-icons.ps1"
```

画面のアイコンは、`src/web/index.html` と `mock/index.html` にこの 64×64 の画像を data URI で埋め込んでいます(タブのアイコンとタイトルの左の 2 か所ずつ)。元画像を差し替えたら、作り直した画像の base64 でこの 4 か所も書き換えてください。

## Codex の実機検証

Codex のフックと MCP の挙動は、通常の `~/.codex` を書き換えずに確かめます。
`tools/codex-probe/launch.js` は、検証用のフックを `-c` の設定の上書きでその起動だけに渡し、`--dangerously-bypass-hook-trust` で信頼の確認を省いて Codex を起動します。

```bash
node tools/codex-probe/launch.js --exec -- "Run pwd, then reply with OK only."
```

- `--exec` を付けると `codex exec`(読み取り専用、保存しない)を、付けないと対話の画面(TUI)を起動します。
- `--hook <イベント名>=<スクリプト>` で渡すフックを選びます。指定しなければ、`tools/codex-probe/record.js` を主なイベントに渡します。
- `record.js` は、`--out` のディレクトリ(既定は `tools/codex-probe/out/`)の `hooks.jsonl` に、入力の項目名と型、識別子と状態の値だけを書きます。会話の本文とツールの入出力は残しません。
- TUI は Claude Code のターミナルの道具で起動でき、画面を読み、Ctrl+C を送れます。起動した後に文字を打ち足すことと Esc を押すことはできません。

守ること:

- `--dangerously-bypass-hook-trust` は、`-c` で渡したフックに加えて、有効なフックをすべて信頼の確認なしで動かします。渡すフックは、`tools/codex-probe/` のものか、そのセッションで書いて中身を確かめたものに限ります。`launch.js` は、通常の設定、プロジェクト(`.codex/hooks.json` と `.codex/config.toml`)、有効なプラグイン(`hooks/hooks.json` と manifest の `hooks`)のフックに信頼の記録が無いものや、解釈できない定義があると、起動せずに一覧を出して止まります。Codex に同梱されたプラグイン(`openai-bundled`)は Codex 本体の一部として扱い、検査しません。信頼した後に定義が変わったかまでは確かめられません。
- Codex のアカウントは、通常の `~/.codex` を使います。`~/.codex-subagent` は委譲した実装の用途なので使いません。
- `/hooks` の信頼の操作のように、`~/.codex` を書き換えないと確かめられないことは、開発者の承認を得てから行います。書き換えるときはバックアップを取り、作業後に sha256 で照合して戻します。

## 文書を直すとき

- 導入の手順(フック、MCP サーバー、スキル、連携ツールごとの設定と確認)を変えたら [setup.md](setup.md) を直します。
- 画面や機能の挙動を変えたら、マニュアルの原稿(`manual/pages/`)と [design/server.md](design/server.md) を直します。画面の見た目が変わるときは、撮影し直して `manual/dist/` も組み立て直します(上の「マニュアル」)。
- 連携ツールや概要が変わったら [README.md](../README.md) を直します。
