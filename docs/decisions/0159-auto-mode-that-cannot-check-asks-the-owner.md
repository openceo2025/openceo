# 0159. auto モードが確かめられない操作は、社長の承認カードに回す

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-147
- 実装の状態（2026-12-14）: 実装済みです。OpenCEO（`service.ts`・`work.ts`）と Mind Atlas のブリッジ（`scripts/agent-runtime/claude-adapter.mjs`）の両方が変わるので、反映は OpenCEO の再起動（ブリッジも立ち上がり直る）のあとです。
- 関係: [0064](0064-real-work-with-approvals.md)、[0078](0078-the-owners-list.md)、[0142](0142-approvals-wait-for-the-owner-in-openceo.md)、[0147](0147-owner-auto-approve-switch.md)

## Context

OpenCEO の「標準」の権限は、作業（プロジェクトの仕事）で Claude Code を `--permission-mode auto` で動かします（`service.ts` の `CLAUDE_MODE`、[0078](0078-the-owners-list.md)）。会話は「慎重」と同じ `default` のままです。

一次情報（2026-12-14 に確認）:

- Claude Code の CHANGELOG 2.1.337: 「Changed `claude -p` and SDK runs to end with `is_error: true` and exit 1 when auto mode could not check an action; set `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` to opt out」
- 同 2.1.339: auto モードの手元の安全チェックが終わり、サーバー側のチェックに替わると告知。安全チェックが動かないとき、拒む代わりに聞く場面を増やした。
- Agent SDK（TypeScript）の CHANGELOG 0.3.337: `permission_denials` の項目に `auto_mode_unchecked` が付く。0.3.339: `askWhenAutoModeCannotCheck` を追加。「where auto mode's safety check isn't available, actions go to `canUseTool` instead of being refused. Set it only if a person answers」
- Agent SDK 0.3.346 の型（`sdk.d.ts`）: この設定は `initialize` の control request の欄で、`can_use_tool` の要求には `auto_mode_unchecked: true` が付く。`auto_mode_unchecked` の値は `no_check_in_session`・`no_verdict`・`nobody_to_ask`。チェックが失敗・時間切れのときと、auto モードの拒否の決まりに当たるときは、この設定があっても拒まれる。結果は `subtype: "success"`・`is_error: true` で、`result` には Claude の最後の文が入る。
- この PC の Claude Code 2.1.341 に、`-p --input-format stream-json` で `{"subtype":"initialize","askWhenAutoModeCannotCheck":true}` を送ると `success` が返ることを確かめた（API は呼ばない）。

ブリッジは `claude -p --permission-prompt-tool stdio` で、承認を `can_use_tool` の control request として受け、OpenCEO の承認カードに出しています。ところが `initialize` を送っていないので、チェックが動かない操作は拒まれ、実行は `is_error` で終わります。ブリッジは `result`（Claude の最後の文）をそのまま失敗の理由にしていたので、社長には「理由の分からない失敗」に見えます。

## Decision

1. **標準の作業では、確かめられない操作を社長に聞く。** OpenCEO は、Claude の権限が `auto` になる実行（標準の作業だけ）に `askWhenAutoModeCannotCheck: "true"` を付けます。ブリッジは、`permissionMode` が `auto` でこの設定があるときだけ、プロンプトより先に `initialize`（`askWhenAutoModeCannotCheck: true`）を送ります。慎重・信頼の作業と会話には付けません。
2. **カードに印を付ける。** ブリッジは `can_use_tool` の `auto_mode_unchecked: true` を `approval_requested` の `autoModeUnchecked: true` として渡します。OpenCEO は承認カードの理由の頭に「自動の安全チェックが動かなかった操作です（許可はこの1回だけ）。」を付けます。指紋（INV-007）は理由を含まないので変わりません。
3. **答えるのは、いまの承認の決まりのまま。** この操作も `holdApproval` を通ります。読むだけの操作・プロジェクトのテスト（[0058](0058-employees-may-read-this-pc.md)、[0069](0069-tests-run-without-asking.md)）は OpenCEO の決まりで通し、それ以外は社長の 許可する／断る を待ちます。社長が「許可を全部自動で押す」を ON にしているときは、それに従います（[0147](0147-owner-auto-approve-switch.md)）。これは「慎重」の作業（Claude 自身は何も確かめない `default`）と同じ扱いで、チェックが動かなかった1回だけ、標準が慎重と同じになるということです。社員の道具からは答えられません。
4. **それでも拒まれたら、理由を言う。** 結果の `permission_denials` に `auto_mode_unchecked` があり `is_error` のとき、ブリッジは `warning`（`code: "claude_auto_mode_unchecked"`、道具・理由・コマンド）を残し、失敗の理由を「Claude Code's auto mode could not check N action(s) and refused them (道具; 理由).」にします。Claude の最後の文は、これまでどおり返事として残ります。OpenCEO は、これを「auto モードの安全チェックが答えを出せず、N件の操作（道具）が止められました。危ないと判断されたのではありません。…」と社長の言葉にします。

## しないこと

- `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` で、エラーにしない設定は使いません。止められた操作が黙って抜け落ち、社長も社員も気づけないからです。
- 標準の権限の意味（auto モードで動かす）は変えません。拒まれた実行を自動でやり直すことも、ほかの権限に切り替えることもしません。

## Consequences

- 標準の作業で、auto モードのチェックが動かない操作は、失敗で終わらずに承認カードとして社長の前に出ます。
- チェックの失敗・時間切れ（`no_verdict` など）で拒まれた操作は、これまでどおり実行を終わらせますが、理由がはっきり出ます。
- 再起動のあとで効きます。
- テスト: OpenCEO `service.test.ts` — 標準の作業だけが設定を付け、印の付いた要求が社長を待つ／慎重・信頼・会話は付けない／拒まれた実行の理由。Mind Atlas `npm run verify:agent-runtime` — `initialize` がプロンプトより先に出る、印が `approval_requested` に乗る、`initialize` の答えが「unmapped」にならない、auto 以外は送らない、拒まれた実行の理由と `warning`。
