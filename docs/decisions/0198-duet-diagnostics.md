# 0198. Computer Use の失敗区分だけを返す

Accepted · CO-210。ADR 0197 の単発診断の出力を変更する。実測担当から schema-ok の後に tool-failed が返ったとの報告があった。この結果から当時の原因は復元できない。生の応答を保存しない。

## 根拠と判断

[App Server](https://learn.chatgpt.com/docs/app-server) の構成済み MCP に対する mcpServer/tool/call は、承認や利用者入力を必要とし得る。[MCP Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) はプロトコルのエラーと、実行結果の isError を区別する。公開資料は指揮担当が確認した。公開 schema が一致しても、Computer Use 固有の自由文の原因や、別の拡張仕様を使う許可は分からない。

- 承認・elicitation などのサーバー要求は interaction-required で停止し、応答しない。JSON-RPC の error があれば構造化コードを優先する。標準の -32700、-32600、-32601、-32602、-32603 は順に rpc-parse-error、rpc-invalid-request、unsupported-method、rpc-invalid-params、rpc-internal-error。それ以外は request-denied-or-failed。message と data は判定に使わない。
- ツールの結果が isError=true のときだけ content の text 項目をメモリ内で照合する。次の分類は診断側の推定で、公開された列挙値ではない。行数・本文長の上限を超える場合や、既知の表現に一致しない場合は tool-unknown。明示的な制限の文面を優先し、それ以外の複数原因は tool-unknown。画像、その他の構造化データ、識別子、パス、本文を出力しない。

| status                   | 文面が示唆する条件                               |
| ------------------------ | ------------------------------------------------ |
| tool-policy              | ポリシーによる制限                               |
| tool-permission-denied   | 許可・アクセスの拒否                             |
| tool-approval-required   | 承認・同意が必要                                 |
| tool-context             | 有効なスレッド・ターン・実行文脈の不足           |
| tool-transport           | MCP、ホスト、接続経路の切断                      |
| tool-browser-unavailable | ブラウザや拡張との連携が利用できない             |
| tool-initialization      | REPL や実行環境の初期化失敗                      |
| tool-code-format         | 呼び出し形式や構文の問題                         |
| tool-timeout             | ツール側の時間切れ。診断自身の時間切れは timeout |
| tool-unknown             | 上記の判定に十分な根拠なし                       |

## 実測担当のみ

既存の一時スレッド、読み取り専用、公開 schema と広告済みツールの照合を維持する。実測が明示的に許可された場合に限り、配布元確認済みの公式実行ファイルの絶対パスを $codexExe に入れて次を1回だけ実行する。公開 schema 検査はこのコマンドにも含まれる。

```powershell
node scripts/duet-doctor.mjs --probe "$codexExe"
```

共有するのは固定の status だけ。承認要求、拒否、失敗、不明なら停止する。モデルターン開始、拡張フラグ、権限・設定変更、別経路、再試行は行わない。probe-ok でも業務利用や画面操作の許可を意味しない。個別の原因に対する正規の追加要件は公開仕様と管理者の確認を待つ。開発側は合成データだけで検査した。
