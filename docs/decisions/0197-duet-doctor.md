# 0197. Computer Use の有無だけを確認する独立診断

Accepted · CO-209。ADR 0196 の操作側を接続する前の診断。会社からは呼ばない。

[Codex App Server の公開説明](https://learn.chatgpt.com/docs/app-server) と指揮担当が確認した公開仕様に基づく。PC ごとに実行ファイル、公開 schema、構成済みのツール、認可が異なる。既存スレッド、内部 IPC、ブラウザのデバッグ用接続、保存済みの認証情報を探索しない。開発側の PATH に実行ファイルがなかったため、以下は実測担当が明示指定する。ファイル名の検査で配布元の真正性は証明できない。

## 実測担当の手順

Windows で配布元を確認済みの公式 codex.exe の絶対パスを変数 $codexExe に指定する。最初は次の1行だけを行う。

```powershell
node scripts/duet-doctor.mjs --schema-only "$codexExe"
```

app-server --help と generate-json-schema --out で専用一時ディレクトリに生成した ClientRequest.json を確認する。schema-ok の場合に限り、画面一覧を調べてよい環境で次を1度行う。

```powershell
node scripts/duet-doctor.mjs --probe "$codexExe"
```

- 再度公開仕様を確認し、この診断専用の app-server を標準入出力で起動する。initialize、initialized、thread/start（ephemeral と read-only）、この threadId での mcpServerStatus/list、構成済み cua_repl の js の広告を検査する。mcpServer/tool/call に渡すコードは await cua.getState({emit:false}); の1回のみ。モデルターン・承認応答・設定変更・タブ選択・入力操作・メール操作は行わない。要求が来ても承認せず終了する。
- Computer Use は一覧取得時にアプリやタブ等の情報を扱いうる。emit:false は OS やプロバイダーの記録の無効化を保証しない。既存の MCP 構成の起動に伴う接続や権限表示があり得る。診断側は生の標準入出力、URL、スレッドID、認証情報を表示・記録せず、固定の status のみ返す。この子プロセスを終了し専用一時ディレクトリだけを片付ける。
- probe-ok はその1回のツール呼び出しの成功に限定される。目的のタブ・アカウント・操作可否・本人性や課金先は未確認。結果は status のみ指揮担当に伝え、次の指示まで停止する。

## 停止理由

CO-210 以後、tool-failed は [ADR 0198](0198-duet-diagnostics.md) の固定区分に置き換わる。再試行はしない。

| status                                                         | 確認すること                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| usage / invalid-cli / local-check-failed                       | 引数、公式実行ファイル、生成物や一時領域を確認                                   |
| help-unconfirmed / schema-unavailable / schema-mismatch        | 公開された起動方法、生成の成否、対象メソッド・スレッド指定・隔離の schema が不足 |
| launch-failed / closed / timeout / response-too-large          | 起動、接続終了、30秒の上限、応答上限                                             |
| isolation-unconfirmed                                          | 一時スレッド、保存先なし、読み取り専用の応答が未確認                             |
| unsupported-method / not-advertised / tool-schema-mismatch     | 必要な機能や js の入力仕様を確認できない                                         |
| interaction-required / request-denied-or-failed / server-error | 承認、利用者入力、認可またはサーバー側の失敗。自動承認や再試行はしない           |
| invalid-response / tool-failed / tool-result-unconfirmed       | プロトコルの不一致、実行失敗、明示的成功を確認できない                           |

fake の公開 schema と分割された標準入出力で検査した。実 CLI、実 MCP、実ブラウザ、会社、Gmail、Claude は開発側で未検証。
