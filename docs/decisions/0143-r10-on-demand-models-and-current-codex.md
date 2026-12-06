# 0143. 常時起動する会社は R10 のモデルを必要時だけ使い、実行する Codex の候補を表示する

- Status: Accepted
- Date: 2026-11-22
- Owner request: 2026-11-22、R10 の GPU 常駐をやめ、Codex の候補に GPT-6.2 Sol / Astra 等を反映する。
- Relates to: [0079](0079-models-access-and-erasing.md)、[0096](0096-turns-on-foundations-and-quieter-windows.md)

## R10 の寿命

会社ランチャーはペットと Studio に `R10_GPU_LIFECYCLE=on-demand` を渡す。
対応する R10 でなければ起動を断り、既存 Studio が旧版なら明示的な再起動が必要だと知らせる。
ペットや Publisher の窓口は GPU モデルと別に常駐できる。起動時の `ensure` は遅延クライアントを返す。
props、available、describe などの監視や自動の記憶整理は GPU を起こさない。
音声用 CPU モデル（layers=0）はこの GPU 管理から除外する。

実際の say/score が初めて必要になったときに、R10 側がポートの OS ロックを取り、所有する子プロセスを起動して準備完了を待つ。
Session.run / try_element とペットの実ワーカーを job scope で囲む。
非同期開始APIの返却では手放さず、実ワーカーの finally で利用を返す。
同じ設定の同時利用は参照数を共有し、最後の利用者だけが停止と終了待ちを行う。
別設定への切替は使用中のモデルを止めない。別 Python プロセス間でも OS ロックで起動と停止を直列化する。
スコープのない単発の推論は、その推論の終了時に返す。

起動失敗、準備のタイムアウト、実処理の例外、中断でも所有プロセスを後片付けする。
Windows は kill-on-close Job Object に推論子プロセスだけを入れ、親プロセスが強制終了した場合にも残さない。
停止失敗は握りつぶさず、ハンドルとロックを保持して再起動との競合を避ける。
バックグラウンド復帰は行わず、次の実処理が必要になったときに再取得する。

既存の listener は、実行ファイル名や過去の PID が同じでも採用・停止しない。
今回 Popen で起動したプロセスハンドルだけを停止する。旧版の R10、ネイティブ CLI、ComfyUI 等には触れない。
GPU 空き閾値の引き下げ、allow-busy-gpu、シオリの再実行、会社の自動再起動は含まない。
reserve_foundation / release_foundation と Publisher の承認・投稿プロトコルは維持する。

連携実装は別リポジトリ r10 の judge/lifecycle.py、judge/server.py、session.py、pet/app.py、publisher/server.py と回帰テスト。
既存の engine/studio 等の他担当差分を含めない。

## Codex の取得元と選択

原因は、会社の Bridge が VS Code 同梱の 0.162 系 CLI を実行し、PC の Codex アプリは 0.171 系だったこと。
単にモデル名を追加する方法では実行側と一致しない。
Windows の会社ランチャーは、インストール済み Codex アプリの CLI を `MIND_ATLAS_CODEX_BIN` に渡す。
明示された CLI と WSL はそのまま使い、アプリがなければ既存の Bridge 探索へ戻す。
インストール、API 課金への切替、既存社員の一括モデル移行は行わない。

モデル選択肢は実際に startRun を処理する Bridge の `/api/agent-capabilities` にある app-server `model/list` を使う。
モデルID、表示名、対応 effort をそのまま採用する。CLI の models_cache.json は公開 visibility=list のフィルターだけに使う。
cache だけに存在する候補は追加しない。ランタイムが読めず cache の公開判定もできない場合は既定のみとなる。
従来の debug-models 応答しかない Bridge では、CLI cache と一致した公開候補だけを出す。
採用画面、社員管理、サーバーの requireModel、保存、次回 startRun は既存の共通経路を通り、新しい候補にも同じ検証を適用する。

2026-11-22 に OpenAI Docs の公式一次資料を実際に開いて ID を照合した。
API の掲載自体を契約CLIで使える証拠にはしていない。

- [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)
- [モデル一覧](https://developers.openai.com/api/docs/models)
- 実 CLI 0.171.0-alpha.13 の model/list: [取得記録](../reports/codex-catalog-20261122.json)
- 検証用 CLI: `node scripts/verify-codex-catalog.mjs`。model/list のみで thread/turn/推論は作らない。

## 検証と稼働の境界

オフラインテストで待機、実処理、同時利用、別モデル、失敗、キャンセル、ロック、所有対象限定、Windows 子プロセス終了を検査する。
モデルは hidden 除外、旧社員不変、新規採用、選択・保存、次の実行ID受渡しを検査する。
既存調査の gpu-observations JSONL は内容を変えず先頭 BOM のみ除去した（repository gate の失敗を解消）。

今回、会社全体と既存 R10 を再起動していない。ソース統合・ビルド成功と、稼働中の会社への反映は別。
旧 R10 が動いたままの場合は自動で停止せず、反映待ちとする。
2026-11-22 05:23:52 UTC の nvidia-smi は使用11397MiB、空き688MiB。
既存モデル以外を新たに GPU に載せる余裕がないため、GPU 起動→解放→再利用の実測は未実施。
将来、明示依頼による安全な R10/会社の再起動と、順番を取った実測で確認する。未反映を完了と報告しない。

### 2026-11-22 の結果

- R10 連携のローカルコミット: `bc97940`（7ファイルのみ。他担当の差分は含まない）。
- R10 オフライン全体: `pytest --ignore=tests/test_judge_live.py` で1271成功・2スキップ。最後の対象回帰は111成功。
- 最初の R10 全体検査は、既存の live テストを見落として実モデルに接続し、1件タイムアウト（1274成功・4スキップ・1失敗）。この項目を再試行せず、GPU解放の検証結果に数えない。
- OpenCEO: typecheck32/32、package tests32/32（company454件）、build19/19、lint、tool119件、slice10件、fixtures、差分空白検査が成功。
- 統一 gate は、変更前からある `docs/development/restart-company.md` の Prettier エラー1件で停止。他担当の無関係な文書は整形していない。
- 新 CLI の生成する実スキーマも確認: thread/start.model は string|null、model/list は hidden・isDefault・model・supportedReasoningEfforts を持つ。生成一式は node_modules/.cache のみに置き、Git に含めない。
- 既存 PID14200/22304 は親5400と開始時刻を再確認し、停止せず維持した。現在の会社・Bridge・R10は旧起動のまま。再起動・実GPUの前後比較は残件。
