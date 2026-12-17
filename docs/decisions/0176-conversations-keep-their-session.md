# 0176. 社員の会話は、どの経路でも前のセッションを引き継ぐ。それをテストで守る

- Status: Accepted
- Date: 2026-12-17
- Tasks: CO-166
- 実装の状態（2026-12-17）: テストだけを足しました。動き方は変えていません。再起動は要りません。
- 関係: [0112](0112-token-efficiency-first-steps.md)、[0113](0113-a-brief-that-stays-the-same-and-words-kept-once.md)、[0129](0129-every-turn-leaves-a-state.md)、[0146](0146-employee-codex-threads-archived.md)

## Context

社長（2026-12-16）：OpenCEO 経由で Claude Code を使うと、トークンをとても多く使っている気がする。本当かを確かめること。Mind Atlas のブリッジには、セッションを引き継いでコンテキストの読み直しを抑える仕組みがある。それが最近の Claude・Codex・DeepSeek の利用で使われているかを確かめること。外れないようにテストを足すこと。

### 実測（2026-12-10〜12-17、この PC の会社データ）

数えたのは、社員ごとの `usage-runs.jsonl`（484回）、Mind Atlas の run manifest、Claude Code のセッションログです。Claude の入力には、キャッシュから読んだ分と書いた分も入っています。

- OpenCEO 経由の入力: Anthropic 月額 515M、Anthropic API 226M、DeepSeek 979M、Codex 75M。同じ期間に、手で直接使った Claude（デスクトップ）は 583M でした。合計で見れば、多いのは本当です。
- 内訳: 仕事の回が 85.6%、会話が 13.5%、知らせが 0.9%。
- 月額の仕事の回: 69回で 442M。1回あたり平均 6.4M、モデル呼び出しは平均 58回。1回の呼び出しで読む文脈は、中央値で約 8.2万。そのうち 98% がキャッシュ読みです。
- 1回の呼び出しで読む文脈は、OpenCEO の会話で 12.3万、OpenCEO の仕事で 19.2万、直接使ったときで 25.3万でした。1回ずつが特に重いわけではありません。
- 始まりの文脈は、OpenCEO の会話で 5.1〜9.6万、仕事の回で約 6.8万、直接使ったときで 7.9〜10.8万です。新しいセッションでは、ここが毎回キャッシュへの書き込みになります。

重さの元は、1回ずつの太さではありません。社員が多く、仕事の回が長く、その回が毎回新しいセッションで始まることです。仕事の回を新しいセッションで始めるのは、設計どおりです（ADR 0112）。

### 引き継ぎ

- OpenCEO は、会話・知らせ・system の回で、保存してあるセッションを `sessionMode: "resume"` と `session` で頼みます。続ける条件は、同じ派遣元・同じ道具・heavy でないこと・続け方が `fresh` でないことです。引き継いだ回に送るのは、前の会話のあとに起きたことだけで、指示書の前置きと記憶は付けません（ADR 0113）。
- Mind Atlas は、Claude Code では `--resume <sessionId>`、Codex では `thread/resume` で続けます。DeepSeek は、Claude Code の接続先を差し替えたものなので、Claude と同じ経路です。
- 実データでは、OpenCEO が resume を頼んだ回はすべて、Mind Atlas の manifest で `action: resume`、`fellBack: false` でした。内訳は、月額 Claude が会話 81・知らせ 5、API Claude が会話 10・知らせ 3、DeepSeek が会話 23・知らせ 18・system 35、Codex が会話 21・知らせ 4 です。外れた回はありません（DeepSeek の system 35回は、残高不足の 402 で失敗した回です）。
- 引き継いだ会話は、1回あたり新しい会話より軽くなりました。月額 Claude で 70万 → 50万、DeepSeek で 240万 → 135万です。

それまで、引き継ぎを守るテストは Claude（月額）と Codex の会話だけでした。DeepSeek の経路と、ブリッジへ送る名前、ブリッジから読み戻す名前は守られていませんでした。

## Decision

`packages/integrations/company/src/session-carry.test.ts` で、次を守ります。

1. Claude Code（月額）、Claude Code（DeepSeek）、Codex のそれぞれで、2回目と3回目の会話は、1回目のセッションを `sessionMode: "resume"` で頼む。送る言葉は社長の言葉だけ。セッションは社員のものとして保存し、`usage-runs.jsonl` に `resume` と記録する。DeepSeek の回は、引き継いでも接続先を保つ。
2. `HttpBridge.startRun` は、`sessionMode` と `session`（Claude は `sessionId`、Codex は `threadId`）を、Mind Atlas が読む名前のまま送る。
3. `HttpBridge.describe` は、run の終わり（final）か manifest から、セッションを読み戻す。

確かめたこと: OpenCEO が resume を頼まないように変えたときと、すべての回を new で送るように変えたときに、これらのテストが赤になります。

## Consequences

- 日々の変更で会話の引き継ぎが外れると、gate で止まります。
- 動き方は変わりません。仕事の回は、これまでどおり新しいセッションです。
- Mind Atlas 側（`normalizeSessionMode`、各 adapter）の引き継ぎは、Mind Atlas 自身の `verify:agent-runtime` が守ります。このリポジトリからは変えません。
- トークンを減らすなら、効くのは仕事の回です。たとえば、1回の長さ、始まりの文脈、並べて走る数です。これは別の判断として、社長に出します。
