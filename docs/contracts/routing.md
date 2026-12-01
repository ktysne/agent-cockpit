# 経路設定の契約

## 正本と保存形式

経路設定の形式の正本は agent-cockpit です。
`routing.json` の実効値を書くのは `src/server/routing.js` の `RoutingState` です。
置き場は `cockpitHomeFromOptions` で決まる agent-cockpit のホームです。

形式は `{ "agents": <値>, "review": <値> }` です。
`agents` はサブエージェント、`review` はクロスレビューの経路を指定します。
どちらの値も `default`、`codex`、`claude` のいずれかです。

開発者が選んだ値は、同じホームの `routing-choice.json` に同じ形式で保存します。
初回にこのファイルが無いときは、既存の `routing.json` の値を選択値として引き継ぎます。
`routing.json` と `routing-choice.json` の値が違うとき、`routing.json` はアカウント設定を反映した実効値です。
フックと ai-cross-review は引き続き `routing.json` だけを読みます。

アカウントの切り替え、経路の選択、常駐サーバーの定期確認で見つけた bridge 定義の変化に応じて実効値を計算し直します。
実効値が変わったときだけ `routing.json` を書き換えます。
Codex の使用ホームを無効にした段は Claude、Claude を無効にした段は Codex を実効値にします。
Claude のホームと、同じ段が使う Codex ホームは両方を無効にできません。
アカウントの操作のたびに bridge 定義を読み直してから判定し、両方が無効な段とホームの組が増える操作を `409`(`last-route`)で拒否します。
既に両方が無効な組が残っていても、その組を増やさない操作は受け付けます。
保存済みの設定や定義の変更で両方が無効な段が残った場合は、実効値を Claude にします。
bridge 定義で Codex を停止した段は、Claude のホームを無効にしていてもラッパーが Codex を起動しないため Claude 側で処理します。
この停止状態はアカウントの有効・無効判定には使いません。
`POST /api/routing` は、アカウント条件を満たさない段、または段の bridge 定義がすべて Codex を停止している場合に `409` で拒否し、選択値を変えません。
連携ツールの未導入だけでは拒否せず、アカウント条件と bridge 定義の条件を満たせば選択値を保存します。

クロスレビューのアカウント判定には `codex-review` 定義の `codex_home` だけを使います。
ai-cross-review の修正付き実行(`--fix`)は `codex-subagent` 定義を使い、`--no-codex-agent` による直接起動は定義を経ないため、この判定に含めません。

`AtomicJsonWriter` は `JSON.stringify(value, null, 2)` の結果に LF を 1 つ加え、UTF-8、BOM なしで書きます。
キーの順は `agents`、`review`、インデントは 2 空白で、最後の `}` の後にも LF が付きます。
たとえば既定値の本文は次の文字列です（コードブロックの各改行は LF）。

```json
{
  "agents": "default",
  "review": "default"
}
```

## 読み込み時の正規化

`readRouting` と `readRoutingSync` は同じ本文のパーサーを使います。
キーが `agents` と `review` のちょうど 2 つで、どちらの値も許可された値のときだけ採用します。
キーの順序は問いません。
それ以外は全体を既定値 `{ agents: 'default', review: 'default' }` にします。
片方だけを採用することはありません。
配列と `null`、JSON の構文誤り、BOM 付きの本文も全体を既定値にします。

ファイルが無いときは、両方の読み取りが既定値を返します。
読み取りに失敗したときは、再試行後に非同期の `readRouting` は例外を送出し、同期の `readRoutingSync` は `null` を返します。
同期の呼び出し元は `null` のとき経路の指定を出しません。

## 検証データと互換性

検証データは `contracts/routing/` に置きます。
`read/*.json` は `{ description, input, expected }` で、`input` はファイル本文の文字列、ファイル無しは `null`、`expected` は正規化した `{ agents, review }` です。
BOM は入力文字列中の `\ufeff` で表します。
`write/*.json` は `{ description, start, set: { key, value }, expected }` で、`start` は保存前の設定、`set` は更新する設定、`expected` は書き込む本文の文字列です。
期待する本文は末尾 LF も含みます。
`test/routing-contract.test.js` で両方の読み取り結果と書き込みのバイト列を確かめます。
この検証データと `routing.json` の形式は変わりません。

ai-cross-review などのほかの読み手は、agent-cockpit の revision を固定して検証データを取り込み、自分の読み取りを確かめます。
形式を変えるときは、旧読取側との互換性と導入順を含む移行の手順を先に書きます。
