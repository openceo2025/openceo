# 0160. 作業の回は、Claude の裏の作業が終わるまで閉じない

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-148
- 実装の状態（2026-12-14）: 実装済みです。OpenCEO（`service.ts`）と Mind Atlas のブリッジ（`scripts/agent-runtime/claude-adapter.mjs`）の両方が変わるので、反映は OpenCEO の再起動（ブリッジも立ち上がり直る）のあとです。
- 関係: [0155](0155-stalled-work-starts-again.md)（CO-143）の「まだしていないこと」を埋めます。

## Context

ネイティブの Claude Code では、裏で動かした作業（`run_in_background` の生成やビルド）が終わると、その知らせで続きが始まります。OpenCEO 経由では、社員が「終わるのを待ちます」でターンを終えると、OpenCEO はそこで回を終わったものとして記録していました（[0155](0155-stalled-work-starts-again.md) の 1）。

ブリッジは `result` を受けると、すぐに回を終え、Claude Code の入力（stdin）を閉じていました。0155 で見たとおり、プロセスはそのあと裏の作業の知らせで起きて続きをすることがありますが、その出力はだれも受け取りません。Publisher の道具は「いま動いている社員の仕事から」で断られ、社員が `assign_work` で自分に回したときだけ、次の回として始まりました（0155 で直したこと）。

2026-12-14 に、この PC の Claude Code 2.1.341 で確かめました（`claude -p --input-format stream-json --output-format stream-json`、プランのログイン、haiku）。

- 裏の作業を始めると `system/background_tasks_changed`（その時点で生きている裏の作業の全部）が出て、ターンは `result` で終わります。
- **入力を開けたままにしておくと**、裏の作業が終わったときに `task_notification` と `background_tasks_changed`（0件）が出て、Claude Code は**自分で次のターンを始め**（`system/init`）、2つ目の `result` を出します。
- `total_cost_usd` はプロセス全体の累計、`usage` と `num_turns` はそのターンの分です。

Agent SDK の型（0.3.346）でも、`background_tasks_changed` は「生きている裏の作業の全部（置き換え）」、`ambient: true` は作業として数えない見張りです。

## Decision

1. **作業の回は、裏の作業のあいだ閉じない。** OpenCEO は、作業（プロジェクトのある回）の Claude の実行に `waitForBackground: "true"` を付けます。会話には付けません。社長や同僚が返事を待っているので、これまでどおりすぐ答えます（0155 の自分への仕事が受け皿です）。
2. **ブリッジは、裏の作業が生きているあいだ、`result` で回を終えない。** `background_tasks_changed` から `ambient` でない裏の作業を数え、ターンが成功で終わったときに1つでも残っていれば、その結果を預かり、入力を開けたまま待ちます。`warning`（`claude_waiting_for_background`、裏の作業の説明）を残します。Claude が次のターンを始めて `result` を出し、そのとき裏の作業が残っていなければ、その結果で回を終えます。返事は最後のターンのものです。
3. **待つのには限りがある。**
   - 裏の作業がなくなったのに2分たっても次のターンが始まらなければ（作業が止められた、古い CLI）、預かった結果で回を終えます。
   - 最初に待ち始めてから2時間10分（Claude Code が裏のコマンドに付ける上限の2時間に余裕を足したもの）で、`warning`（`claude_background_hold_ended`）を残して回を終えます。
   - 待っているあいだに社長が止めたら、これまでどおり「途中で止まりました」です。失敗で終わったターンは、待たずにそのまま失敗です。
4. **使った量は、回の全部のターンの合計。** 待った回の `usage_updated` は、入力・キャッシュ・出力のトークン、`num_turns`、時間をターンごとに足したものにします。費用はもともとプロセスの累計なので、そのまま使います。会社の台帳の記録（回ごとに1つ）は変わりません。

## しないこと

- Codex の裏の作業は対象にしません（app-server の扱いを別に確かめてからです）。
- 会話の回は待ちません。0155 の「回が終わってから自分に回した仕事は、キューに預けて1分ほどで始める」は、そのまま受け皿として残ります。

## Consequences

- 作業の中で裏に回した生成やビルドが終わると、同じ回の中で続きが始まり、Publisher などの「いま動いている仕事から」の道具もそのまま使えます。
- 待っているあいだ、その社員は作業中のままです。キューの言葉は、回が終わってから渡ります。同時に1人の基盤（R10 など）を持っているなら、持ったままです。
- 再起動のあとで効きます。
- テスト: OpenCEO `service.test.ts` — 作業（慎重・標準・信頼）は `waitForBackground` を付け、会話は付けない。Mind Atlas `npm run verify:agent-runtime` — 裏の作業が残るターンでは回が running のまま、`ambient` を除いた説明、次のターンが同じ回になる、使った量の合計、付けていない回は最初の結果で終わる、次のターンが来ないとき、いちばん長い待ちのあと。
