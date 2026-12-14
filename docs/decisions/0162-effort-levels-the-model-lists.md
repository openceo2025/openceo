# 0162. 社員が選べる本気度を、モデルが選べる段階にそろえる

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-150
- 実装の状態（2026-12-14）: 実装済みです。社員の道具と指示書が変わるので、反映は OpenCEO の再起動のあとです。

## Context

2026-12-14 の週の点検（③の4）で、社長は「set_my_effort に max を足し、Codex の ultra・persistent をモデルが対応していれば出す。本気度を明示していない Codex 社員の実際の既定を確かめて記録する」と頼みました。

確かめたこと（2026-12-14）:

- **社長の画面はすでにそろっている。** 社員の設定の「考える深さ」は、モデルを選ぶ画面と同じブリッジの一覧から、そのモデルが選べる段階を出しています（`effortsFor`、一覧にないときは low〜max）。動いている OpenCEO に聞くと、Codex の GPT-6.3-Astra は `low, medium, high, xhigh, max, ultra, persistent`、GPT-6.2-Sol・GPT-6.1-Terra などは `… max, ultra`、GPT-6-Luna・GPT-5.6-Luna は `… max` まででした。
- **社員の道具だけが古かった。** `set_my_effort` は low・medium・high・xhigh の4つに決め打ちで、max も ultra も断っていました。指示書の説明も同じ4つでした。
- **雇うときも決め打ちだった。** 雇う画面はモデルの一覧から段階を出すのに、サーバーは low〜max 以外を断っていました（ultra を選ぶと雇えない）。
- **本気度を決めていない Codex の社員。** いまは1人（もる発信、GPT-6.1-Sol）です。OpenCEO は空のときブリッジに本気度を渡さず、ブリッジも Codex の `turn/start` に `effort` を付けません。Codex は、この PC の `~/.codex/config.toml` の `model_reasoning_effort = "xhigh"` を使います。もる発信の最後の実行（2026-11-21、run 7eb71529）のセッションの記録は `"effort":"xhigh"` でした。点検の報告で書いた「既定が low で軽く動いているかもしれない」は、この PC では当たりませんでした。ただし、社長がネイティブの Codex の設定を変えると、本気度を決めていない社員も一緒に変わります。

## Decision

1. **`set_my_effort` は、そのモデルが選べる段階を受け付ける。** 社長の画面と同じ `effortsFor` で確かめます。max、Codex のモデルによっては ultra・persistent も選べます。選べない段階は、選べるものを並べて断ります。道具の説明は決め打ちの選択肢をやめ、断られたら選べるものが分かることを書きます。
2. **雇うときも同じ。** 雇う画面で選んだ段階を、選んだモデルの一覧で確かめます（モデルを選ばないときは、その派遣元の既定の一覧で）。
3. **指示書の説明を直す。** 「low、medium、high、xhigh、max。Codex のモデルによっては ultra・persistent も。あなたのモデルが選べない段階は断られます」とします。
4. **本気度を決めていない Codex の社員は、変えない。** 実際の本気度（いまは xhigh）を、この ADR と Mind Atlas に記録します。社長の画面で「既定」のままにするか、段階を決めるかは、社長が選べます。

## しないこと

- Claude の ultracode（Claude Code の別の設定）は対象にしません。
- 本気度を決めていない社員に、OpenCEO が段階を決めて入れることはしません。

## Consequences

- 社員は難しい仕事で max（Codex なら ultra・persistent も）を自分で選べます。重い段階は利用枠を多く使います。
- 再起動のあとで効きます（道具の説明と指示書は、会話の始めに作り直されます）。
- テスト: `service.test.ts` — Claude の社員が max を選べ、一覧にない ultra は選べるものを並べて断られる／Codex の社員と雇うときは、モデルの一覧にある ultra を受け付け、ない persistent を断る。
