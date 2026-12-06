# 0114. 社長の停止ボタンと、大きな接続番号：返事中・作業中の社員をその場で止め、QR の横の番号を大きく出す

- Status: Accepted
- Date: 2026-11-06
- Relates to: [0057](0057-phone-on-the-home-wifi.md)、[0063](0063-company-conversation.md)、[0064](0064-real-work-with-approvals.md)、[0074](0074-what-the-owners-log-showed.md)、[0078](0078-the-owners-list.md)、[0104](0104-reports-hand-overs-and-what-is-open.md)、[0110](0110-the-owners-notes-of-11-02-to-11-05.md)、[0112](0112-token-efficiency-first-steps.md)、[0113](0113-a-brief-that-stays-the-same-and-words-kept-once.md)

## Context

社長の 2026-11-05 の言葉です（改善メモ 11/05「エージェントを強制的に即時停止できる停止ボタンを付ける」）。

> うっかりEnterで記入途中でエージェントに伝えるをしてしまった。そのときにチャットベースのUIでは停止ボタンで思考をとめてもらうことができるが、それがいまこっちではないようね。エージェントを強制的に即時停止できる仕組みを作って欲しい

同じ日の依頼です。

> もう1つさ、改善メモあるじゃん。、強制停止。それも実装して、あとQRコードの近くの暗証番号をもう少し大きいフォントにして。

調べたこと（2026-11-05、このリポジトリと隣の Mind Atlas のソース）:

- オフィスには、返事中・作業中の社員を止める手段がありませんでした。Enter で送った言葉は、そのまま run になります（ADR 0078）。
- Mind Atlas には run ごとの `POST /runs/<id>/interrupt` があり、`BridgePort.interrupt` として呼べます（これまでは古い経路への切り替えを止めるときだけ使っていました）。
- Claude Code では、Mind Atlas の interrupt は Claude Code の本体だけを止めます（`claude-adapter.mjs` の `stop`：SIGINT、5 秒後に kill）。Windows では親が止まっても子は止まらないので、Claude Code が起こした MCP サーバー、シェル、開発サーバーなどが残ります。Claude Code は run ごとに `--mcp-config <runs>\<runId>\mcp-config.json` で起動されるので、コマンドラインの run id から本体を見つけ、親子のつながりで子を辿れます。
- Codex は、全 run が共有する1つの app-server の中で動きます。app-server は止めてはいけません。Codex の `turn/interrupt` が、その turn を止めます。

## Decision

### 1. 止める（`POST /api/company/employees/<id>/stop`、社長だけ）

- 社員の最新の turn が `starting` か `running` のときだけ止めます。何もしていなければ 409 で断ります。社長の端末の認証（`respond`）を通った要求だけで、社員の道具（colleague MCP）からは呼べません。
- **Claude Code**: 先に、その run の本体と、その下のすべてのプロセスを読みます（`RunProcessesPort.find`、Windows では PowerShell の `Win32_Process`）。そのあと Mind Atlas に interrupt を送り、読んだプロセスをまとめて終わらせます（`end`、`Stop-Process -Force`）。親が先に止まると親子のつながりが読めなくなるので、読むのは interrupt の前です。子は親より後に起動したものだけを数え、使い回されたプロセス番号を子と取り違えません。OpenCEO のサーバー自身とその親は、けっして終わらせません。run id は Mind Atlas が作る形のものだけを受け付け、環境変数で PowerShell に渡します。
- **Codex**: interrupt だけです。app-server は止めません。
- **止めたあと**: run が終わったと言えば、`follow` が turn を「止めた」として終えます。8 秒（`stopGraceMs`）待っても終わらなければ、待たずにその場で turn を終えます。あとで run が終わったと言っても、二重には記録しません（`stopEnded`）。まだ run を起こす前（`starting`）なら、その場で終え、そのあとで起きた run は、起きたらすぐ同じように止めます。

### 2. 止めたことの記録と、続け方

- turn は `failed`、`error: "社長が止めました。"`、`stopped: true` で終わります（`TurnView.stopped`）。それまでの返事の途中（`reply`）は turn に残します。
- 会社の会話に「（社長が止めました）」を1行、社員の記憶に「社長が「…」への返事・作業を途中で止めました。続きは、社長に話しかけられてからです。」を1行残します。途中の返事は、社員の言葉としては記憶に入れません。
- 止めた turn は、利用枠切れの自動の続き（ADR 0110）にも、続けられなかった session の言い直し（ADR 0113）にも、古い経路の失敗にも数えません。
- 会話の session は、これまでどおり保ちます（ADR 0112）。次に話しかければ、同じ会話の続きから聞きます。預かっていた言葉（ADR 0078）は、止めたあとに順に伝わります。
- 頼んだ同僚がいれば、ふだんの終わりと同じく、その同僚に終わったことが伝わります（ADR 0104）。

### 3. 画面

- 返事中・作業中の社員に話しかけると、選択肢の先頭に「■ 止める」が出ます。言葉を送った直後の「伝えました」の画面にも、先頭に出ます。押せばその場で止め、「（{name}を止めました。…）」と出します。
- 社長が自分で送った会話の言葉なら、その言葉を入力欄に戻します（入力欄が空のときだけ）。書き途中で送ってしまった言葉を、書き足して送り直せます。
- 会社の会話の一覧では「→ 社長が止めた」と出します。

### 4. 接続番号を大きく出す

- PC の残量バーの下の QR コードの横と、メニューの「スマホをつなぐ」の QR コードの横で、6 桁の番号を本文から外し、「番号」の小さな見出しと、太い等幅の大きな数字（`clamp(22px, 6vw, 34px)`、折り返さない）で出します。メニューでは本文の先頭に置きます。本文は「上の番号を入れてください」と言います。

## Consequences

- 誤って送った言葉や、違う方向に進んだ作業を、社長がボタン1つで止められます。Claude Code が起こしたプロセスも残りません。
- 止めることは取り消せません。ただし session と記憶が残るので、話しかければ続けられます。
- `RunProcessesPort` は PowerShell を起動します（integrations 層。テストは偽物を渡し、PC のプロセスに触りません）。Windows 以外では何も見つけず、interrupt だけになります。
- テストが確かめたのは、偽の bridge と偽のプロセスでの順序と記録だけです。実機で Claude Code の子プロセスが残らないことは、再起動後に確かめます。
- 番号の大きさは CSS だけです。実際の見え方（PC の狭い窓、スマホ）は、再起動後に社長が確かめます。
