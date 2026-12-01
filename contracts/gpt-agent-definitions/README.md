# GPT 側定義の検証データ

このディレクトリには、GPT 側定義を読む連携ツール向けの契約ケースを 1 ケース 1 JSON ファイルで置く。
各ファイルの `description` は確認する内容を示し、`definition` はフロントマターと本文を含む定義ファイル全体を表す。
各 JSON には `description`、`definition`、`expected` を置き、`expected` には `status`、`reason`、`codex_home` を置く。
`expected.status` と `expected.reason` は、プロジェクト側の定義が無く `codex` が PATH にある環境で `codex-agent.sh --describe` が返す値である。
`expected.codex_home` はコメントと外側の引用符を除いた値を表し、ホーム記法は展開せず、キーが無いか値が空なら `null` とする。
検証対象はユーザー側の GPT 側定義であり、プロジェクト側の上書きは含まない。
連携ツールはこのリポジトリの revision を固定して検証データを取り込み、自分の定義読み取り結果を全ケースで照合する。
定義の読み方を変えるときは、連携ツールの読み取りを変える前に検証データを更新する。

取り込み元: [claude-codex-bridge](https://github.com/ktysne/claude-codex-bridge) の `contracts/gpt-agent-definitions/`(コミット 3604391f5f8b6114a406f963c16678e4c894cff6)。
この写しは直接書き換えず、取り込み元を直してから写し直す。
