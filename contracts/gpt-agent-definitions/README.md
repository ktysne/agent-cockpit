# GPT 側定義の検証データ

このディレクトリには、GPT 側定義を読む連携ツール向けの契約ケースを 1 ケース 1 JSON ファイルで置く。
各ファイルの `description` は確認する内容を示し、`definition` はフロントマターと本文を含む定義ファイル全体を表す。
各 JSON には `description`、`definition`、`expected` を置き、`expected` には `status`、`reason`、`codex_home`、`home_relative` を置く。
`expected.status` と `expected.reason` は、プロジェクト側の定義が無く、`codex` が PATH にあり、`codex_home` のディレクトリが存在する環境で `codex-agent.sh --describe` が返す値である。
`expected.codex_home` はコメントと外側の引用符を除いた値を表し、ホーム記法は展開せず、キーが無いか値が空なら `null` とする。
`expected.home_relative` は、`codex_home` を展開した位置を、ユーザーホームからの相対パスで表す。`codex_home` が `null` なら `null` とする。
検証対象はユーザー側の GPT 側定義であり、プロジェクト側の上書きは含まない。

## `codex_home` の展開

連携ツールは、`codex_home` を次の順で展開してから、検出した認証ホームと比べる。

1. `\` を `/` に置き換える。
2. 値が `~` ならユーザーホーム、`~/` で始まるならユーザーホームの下のパスにする。
3. `$USERPROFILE` と `%USERPROFILE%` をユーザーホームに置き換える。
4. Windows では、`/<ドライブ文字>/` で始まる値(Git Bash の表記)を `<ドライブ文字>:/` で始まる値に置き換える。

展開した結果が絶対パスでない値は、どの認証ホームとも対応づけない。
4 の表記は、展開後の位置がテストの置き場に依存するので、検証データには含めない。連携ツールは自分のテストで確かめる。

## 取り込み

連携ツールはこのリポジトリの revision を固定して検証データを取り込み、自分の定義読み取り結果を全ケースで照合する。
定義の読み方を変えるときは、連携ツールの読み取りを変える前に検証データを更新する。

取り込み元: [claude-codex-bridge](https://github.com/ktysne/claude-codex-bridge) の `contracts/gpt-agent-definitions/`(コミット 8163be2720505a99caf8c2914743a44e0420a519)。
この写しは直接書き換えず、取り込み元を直してから写し直す。
