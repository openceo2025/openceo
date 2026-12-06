# 0087. Claude の月額プランの使用量を、/usage と同じところから読む

- Status: Accepted
- Date: 2026-10-18
- Relates to: [0085](0085-the-owners-notes-of-10-17.md)、[0086](0086-api-models-and-the-projects-folder.md)

## Context

[0086](0086-api-models-and-the-projects-folder.md) で、Claude の5時間枠と週の枠の割合を、いつでも正確に出す方法を調べました。次の3案を示し、社長は B を選びました。

- A：ステータスラインを使う
- B：Claude Code の対話画面の `/usage` が使っている、公開されていない取り出し先から読む
- C：今のまま

B のよいところと、気をつけることは次のとおりです。

- **よいところ：** 社員が働いていなくても、枠の割合が正確に分かります。
- **気をつけること：**
  - 社長がログインしている Claude Code の合言葉（OAuth のアクセストークン）を読みます。
  - 取り出し先には公開された説明がないので、予告なく変わったり使えなくなったりすることがあります。

## Decision

- Mind Atlas のブリッジに `scripts/agent-runtime/claude-plan-usage.mjs` を足しました。
  - Claude Code の資格情報のファイル（`~/.claude/.credentials.json`、または `CLAUDE_CONFIG_DIR` の下）から、アクセストークンを読みます。
  - そのトークンで `https://api.anthropic.com/api/oauth/usage` を読みます。ヘッダーは Claude Code と同じ `anthropic-beta: oauth-2025-04-20` です。
  - 答えの `five_hour` と `seven_day` の使用率（%）を残りの割合に直し、`resets_at` を戻る時刻にして、使用量の表示に渡します。
- トークンの扱い：
  - 書き込まず、ログにも答えにも入れません。
  - 更新（refresh）もしません。更新すると Claude Code 自身の資格情報が入れ替わるからです。期限が切れていたら「分からない」とし、Claude Code が次に動いて更新するのを待ちます。
- 取り出し先に聞くのは、1分に1回までです。
- 読めないとき（トークンがない・期限切れ・断られた・思った形の答えでない）は、[0085](0085-the-owners-notes-of-10-17.md) の表示に戻ります。つまり、社員の実行に届く知らせから「余裕あり」か「◯%」を出します。推し量った数は出しません。
- オフィスの説明には、「Claude Code の /usage と同じところから読んだ残り（1分ごと）」と出します。

## Consequences

- 5時間枠と週の枠が、いつも正確な割合で出ます。ただし、Claude Code にログインしていて、トークンが期限内のときだけです。
- 取り出し先が変わると、表示は前の出し方に戻ります。壊れて変な数が出ることはありません。
- ブリッジが、社長の Claude のトークンを読むようになりました。読むのはこの PC の中だけで、送り先は Anthropic だけです。

## Verification

- `mind_atlas` の `verify-agent-runtime.mjs`（325/325）: 次のことを確かめています。
  - 答えを残りの割合と戻る時刻に直すこと
  - 思った形でない答えは使わないこと
  - トークンを Claude Code と同じ形で送り、結果には含めないこと
  - 聞くのは1分に1回までであること
  - 期限切れのトークンは使わず、更新もしないこと
  - 断られたら「分からない」にすること
- `usage.test.ts`: この出どころの割合に、その説明が付くこと
- 2026-10-18 時点で、社長の PC の Claude Code のログインは期限切れでした。取り出し先は 401 を返しました。ログインし直したあとで、実際の値を確かめます。
