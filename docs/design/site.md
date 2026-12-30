# 配布ページ

https://ktysne.info/agent-cockpit/ に置く紹介ページの構成と、画面の画像の作り方を決める。
見た目は、同じサイトの Windows アプリの紹介ページ(rec-studio、agent-limit-checker の `site/index.template.html`)の様式にそろえる。

## 方針

- **説明の正本は README と `docs/setup.md`**:ページには、README にある導入の依頼文と、README と手順書へのリンクだけを置く。導入の手順、連携ツールの設定、確認の方法をページに写すと、片方だけが直って食い違うためである。
- **ダウンロードの導線は置かない**:Agent Cockpit は zip で配らず、リポジトリを置いて AI に導入させる。ほかの紹介ページのダウンロードの欄は、導入の依頼文をコピーする欄に置き換える。
- **差し込むのはバージョンだけ**:バージョンごとに変わる値はバージョン 1 つなので、テンプレートを分けず、配信の時に `site/index.html` の `data-site-version` の要素へバージョンを入れて送る(「バージョンとタグ」を参照)。
- **ライセンス**:ほかのアプリと同じく、紹介ページの横に `license.html` を置き、本体のライセンスと、同梱する第三者のソフトウェアを書く。本体は MIT License で、`license.html` には、リポジトリ直下の `LICENSE` と同じ全文を載せる。利用者は公開リポジトリのソースを取得して使うので、利用、改変、再配布の許可をはっきりさせるためである。Agent Cockpit は外部パッケージを使わないので、同梱は無い。外部パッケージを足したら、このページに足す。開発用の依存である `basic-ftp` は配布物に含めないため、このページには載せない。
- **配色**:ダッシュボードのダークの配色トークン(`src/web/index.html` の `:root[data-theme="dark"]`)を使う。画面の画像がダークで撮られているためである。

## 構成

```
site/
├── index.html          紹介ページ
├── license.html        ライセンスのページ
├── assets/             アイコン(app-icon-256.png。assets/agent-cockpit_icon.png を縮小したもの)
├── shots/*.json        画面の画像の撮影の定義
└── img/<定義名>/       撮影した画像(.png)と部品の矩形(.json)。撮影が生成し、コミットする
```

撮影の定義と部品の矩形の `.json` は配信しない。
利用者向けマニュアル(`manual/`、設計は [manual.md](manual.md))も、紹介ページと一緒に配信先の `manual/` へ送る。
送る対象は「配信」の節にある。

## 画面の画像

ページには、幅 820px、倍率 1 で撮った画像を 2 枚載せる。
縦の長さは内容に合わせて伸ばす。
表示は種類別にし、欄の並びはアプリの既定の値のままにする。プロダクト別はセッションごとに欄を繰り返すので、縦に長くなりすぎるためである。
Claude Code のメインは Opus 5.5(`claude-opus-5-5`)、Codex のメインは GPT 6.1 Sol(`gpt-6.1-sol`)で動いている体裁にする。

撮影の仕組みはマニュアルと同じで、デモの常駐サーバーにシナリオを流し込んだ画面を撮る([manual.md](manual.md) の「デモ状態」と「スクリーンショットの撮影」)。
画像は撮影の定義とシナリオだけから決まり、時計も固定するので、同じコミットからは同じ画像ができる。

### 各画像が満たす条件

撮り直した後に、次の条件を満たしているかを目で確かめる。

| 定義 | シナリオ | 条件 |
|---|---|---|
| `review` | `site-review` | Claude Code と Codex のセッションがある。「あなたの判断が必要なこと」に、推奨つきの選択肢を 3 つ持つ Claude Code の判断事項がある。PR が 2 段のスタックで、1 段目はクロスレビュー中(2 往復目の結論待ち)、2 段目はレビュー済みで「下の段のマージ待ち」。今やっていることに「Claude Opus 5.5」と「Codex gpt-6.1-sol」のメインがある |
| `work` | `site-work` | Claude Code と Codex のセッションが、それぞれ完了条件つきのタスクを持つ。Claude Code のメインが作業中。サブエージェントが 2 つ稼働中で、1 つは Claude Sonnet 5.5 で動き、もう 1 つは Codex gpt-6-luna に委譲している |

条件を作っているシナリオの要点は次のとおりである。直すときに崩さない。

- **スタックの段の状態**:PR の段の関係は、偽の gh の定義の `base` で作る(2 段目の `base` が 1 段目の head)。段ごとのクロスレビューの状態は、プロダクトの `crossReview.state` にブランチ名ごとに書く。`lastTriage.outcome` が `fixing` ならクロスレビュー中、`converged` ならレビュー済みになる。
- **欄の中の並び**:今やっていることの欄は、最後に動いたセッションが上に並ぶ。上に見せたいセッションは、シナリオの最後のほうで動かす。
- **メインのモデル**:シナリオのセッションの `model` に書く。Codex のセッションは `provider: 'codex'` も書く。
- **表示の種類**:シナリオの最初に `/api/display` で `mode: 'kind'` を送り、撮影の定義でも種類別のボタンを押してから撮る。欄の並び(`sectionOrder`)は送らず、アプリの既定の値のままにする。

### 撮り直す手順

1. Edge か Chrome が入っていることを確かめる。撮影はヘッドレスのブラウザで行う。既定の場所に無いときは、環境変数 `MANUAL_BROWSER` にブラウザの実行ファイルを指定する。
2. 内容を直すときは、次を編集する。
   - 表示する内容(プロダクト名、セッションの題、タスク、判断事項、PR、モデル、時刻):シナリオ `tools/manual/demo/site-review.js` と `site-work.js`
   - 撮る範囲、ウィンドウの幅、倍率、配色:撮影の定義 `site/shots/<定義名>.json`
3. 画面を見ながら直したいときは、`node tools/manual/demo-server.js site-review` でデモのダッシュボードを起動し、表示された URL を開く。止めるには Ctrl+C を押す。
4. `npm run site:capture` で 2 枚を撮る。1 枚だけ撮るときは、`npm run site:capture -- review` のように定義名を足す。画像は `site/img/<定義名>/<定義名>.png` に書かれ、中身が前と同じか、差が描画の揺れの範囲なら書き換えない(docs/design/manual.md「撮影の実行」)。
5. 画像の大きさを `site/img/<定義名>/<定義名>.json` の `width` と `height` で確かめる。幅は 820 になる。大きさが変わったら、`site/index.html` の該当する `img` の `width` と `height` を合わせる。
6. 画像が「各画像が満たす条件」を満たしているかを目で確かめる。内容を変えたら、条件の表と `site/index.html` の画像の説明(`figcaption` と `alt`)も合わせる。
7. `npm test` を流す。撮影の定義の検査は、`site/shots/` の定義も対象にする。

## 配信

配信スクリプト `tools/site-deploy.js` が、FTPS で https://ktysne.info/agent-cockpit/ へ送る。
送る処理は agent-limit-checker の `tools/release-site.js` と同じで、`basic-ftp` を開発用の依存として使う。
開発用の依存は配信する人だけが入れるので、利用者が `npm install` をしなくてよい方針は変わらない。
配信には Node.js 22.15.0 以上が要る。npm のスクリプトが、OS の証明書を使う `--use-system-ca` を付けて起動するためである。

配信先の FTPS サーバーは、自分の証明書だけを送り、中間 CA の証明書を送らない。
Node は中間 CA を自分では取得しないので、`tools/site-deploy.js` は同梱の [`tools/certs/globalsign-gcc-r46-dv-tls-ca-2025.pem`](../../tools/certs/globalsign-gcc-r46-dv-tls-ca-2025.pem) を、Node の既定の CA に足して検証する。
設定の `secureOptions.ca` を指定したときは、その指定だけで検証する。
サーバーの証明書の発行元が変わると、`unable to verify the first certificate` で接続に失敗する。
そのときは、サーバーの証明書が指す発行元の証明書に差し替える。
`test/site-deploy.test.js` が確かめるルートと発行元の名前も合わせて直す。

リポジトリを公開するまでは配信しない。
ページの導入の依頼文、GitHub と README へのリンクは、非公開のリポジトリでは開けないためである。
初めての配信は、リポジトリを公開した後に行う。

### 送る手順

1. 初回だけ、`tools/deploy.config.example.json` を `tools/deploy.config.json` にコピーし、接続情報を書く。このファイルは認証情報を含むので、Git で管理しない。ファイルの代わりに、環境変数 `AGENT_COCKPIT_FTP_HOST`、`AGENT_COCKPIT_FTP_USER`、`AGENT_COCKPIT_FTP_PASSWORD`、`AGENT_COCKPIT_FTP_REMOTE_ROOT` でも設定できる。
2. `npm install` で開発用の依存を入れる。
3. リポジトリ直下の `deploy-site.bat` をダブルクリックする。送る前の検査と、送るファイルとリモートのパスの表示が済んだ後に、送るかを尋ねられるので、`y` を入力する。リリースに合わせてバージョンを入れて送るときは、`release.bat` を使う(「バージョンとタグ」を参照)。

`deploy-site.bat` は、Node.js のバージョン、`basic-ftp` の有無、コミットしていない変更が無いことを確かめてから送る。
main 以外のブランチでは警告を出す。
`deploy-site.bat --dry-run` は、コミットしていない変更があっても警告だけで進み、送らずに終わる。
bat を使わないときは、`npm run site:deploy:dry` で確かめてから `npm run site:deploy` で送る。

通常の配信では、配信先ルートの `upload-manifest.json` に記録した SHA-256 とサーバー上のファイルサイズを照合し、変わったファイルだけを送る。
一覧は FTP で読み、HTTP キャッシュを通さない。
`--full` を指定すると一覧を使わず、全ファイルを送る。
`--dry-run` はサーバーへ接続しないため、差分の判定は送信時に行う。

画像を撮り直した後も、同じ手順で送る。
サーバーは多くのファイルを送る途中で接続を切ることがあるので、スクリプトは接続が切れたら 3 秒待ってつなぎ直し、そのファイルから送り直す。
同じファイルで 4 回切れたときと、通信以外の理由で止まったときは、もう一度送れば揃う。
置き換えの途中で止まると、配信先に `.uploading` や `.previous` の付いたファイルが残ることがあるが、公開するファイルは次の配信で置かれる。

### バージョンとタグ

紹介ページの「AI に導入を頼む」ボタンの中の `data-site-version` の要素に、バージョンを入れて送る。
バージョンは `vX.Y.Z` の形式で、`tools/site-deploy.js` の `--version` で指定する。
指定が無いときは、`git ls-remote --tags origin` の正式なバージョンのタグの最大を使う。バージョンのタグが 1 つも無いときは、バージョンを空にして警告を出す。
リポジトリの `site/index.html` は書き換えず、送る内容だけを一時ファイルで置き換える。要素がちょうど 1 個でなければ、何も送らずに止まる。

`deploy-site.bat` は `--version` を渡さず、origin の最新のバージョンのタグを入れて、配信だけを行う。
バージョンを上げてタグを作る処理は、リポジトリ直下の `release.bat` が行う。
`release.bat` は、バージョンを尋ね、`tools/release.js plan <バージョン>` で残りの手順を表示し、確認の後に `tools/release.js run <バージョン>` を実行し、続けて `--version vX.Y.Z` を渡して配信する。

`tools/release.js` の手順は、次の 5 つである。

1. `test`: `npm test` を実行する。
2. `bump`: `package.json` と `package-lock.json` の `version` を上げてコミットする。
3. `push-commit`: `main` を origin へ push する。
4. `tag`: `vX.Y.Z` の注釈つきタグを作る。
5. `push-tag`: `vX.Y.Z` を origin へ push する。

`plan` と `run` は、同じ判定で今の git の状態から残りの手順を求める。`run` は手順の直前に状態を求め直し、予定した手順が残っているときだけ実行する。
実行の記録は持たないので、同じバージョンでもう一度実行すれば、済んだ手順を飛ばして続きから進む。

- ブランチが `main` でないとき、コミットしていない変更があるときは、止まる。
- `package.json` の `version` が指定のバージョンと違う新規のリリースでは、HEAD が `origin/main` と同じで、指定のバージョンが origin の最新のバージョンと現在のバージョンより新しいことを確かめる。残りは `test` から `push-tag` までのすべてである。
- 指定のバージョンと `version` が同じときは、再実行か、バージョンを手で上げた `main` として扱う。HEAD が `origin/main` の 1 コミット先で、そのコミットが `package.json` と `package-lock.json` だけを変えているなら、`push-commit` が残る。それ以外のずれは止まる。
- origin の同名タグが HEAD を指していれば、タグは済みとする。別のコミットを指していれば止まる。ローカルの同名タグが HEAD を指していれば `tag` は済みで、別のコミットを指していれば止まる。
- `test` は、タグがローカルにも origin にも無いときに必ず最初に実行する。未 push のコミットを誰が作ったかは git の状態から分からないためである。
- 未 push のコミットは、`package.json` と `package-lock.json` のバージョンの項目だけを変えたときに限って受け付ける。
- `bump` のコミットが失敗したら、バージョンのファイルを元に戻して止まる。書き換えたまま残すと、再実行が未コミットの変更で止まるためである。

`docs/update.md` に `### vX.Y.Z` の節が無いバージョンでは、追加作業の手順を先に書くよう案内を表示する。
`main` の ruleset で直接の push を拒否すると、`push-commit` が失敗する。

### 送る対象

送る対象はスクリプトが決める。
次の順に送る。
ページを後に送るのは、ページが参照する画像とアセットを先に揃えるためである。

1. `site/assets/` の直下のファイルを、配信先の `assets/` へ
2. `site/img/<定義名>/` の直下の `.png` を、配信先の `img/<定義名>/` へ
3. `manual/img/<定義名>/` の直下の `.png` を、配信先の `manual/img/<定義名>/` へ
4. `manual/dist/assets/` の直下のファイルを、配信先の `manual/assets/` へ
5. `manual/dist/` の直下の `.html` を、配信先の `manual/` へ
6. `site/license.html` と `site/index.html` を、配信先の直下へ

`site/shots/`、`.json`、マニュアルの原稿と撮影の定義は送らない。
配信スクリプトは送るファイルの相対パスと SHA-256 から `upload-manifest.json` を作り、ほかのファイルを送った後に配信先ルートへ置く。
送るファイルが 1 件でもあれば、送り始める前に配信先の一覧を消し、消せなければ何も送らずに止まる。
途中で配信が止まると一覧が無いまま残るので、次の配信は全ファイルを送る。
古い一覧が残ると、送り途中の内容がサーバーに残ったまま、元の内容へ戻したファイルを一致と判定してしまうためである。

送る前に、送る `.html` のすべてについて、`src` と `href` が指すローカルのファイルが送る対象に入っているかを、そのページの場所から解決して確かめる。
`/` で終わる参照は、その下の `index.html` を指すものとして確かめる。
入っていなければ、何も送らずに止まる。
外部の URL、`mailto:`、ページ内のリンク、`./` は確かめない。
