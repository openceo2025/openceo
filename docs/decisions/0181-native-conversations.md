# 0181. 外の社員本人の会話に依頼する

Accepted · CO-192。実装の決まり（内部への assign_work と利用枠切れの引き継ぎを断ること）は [0213](0213-implementation-falls-back-to-our-employees.md) で変えた。

## 決定

ADR 0180 の既定動作は維持する。成人の会社で社長が POST /api/company/conversations に `{"on":true}` を送ると、会社ごとに本人の会話だけを使う。既存の owner 認可を使うので、同じPC上のローカルプログラムを信頼する前提は変わらない。子供部屋、社員用の道具から変更できない。起動時の OPENCEO_NATIVE_CONVERSATIONS=1 も有効。環境指定中の解除は不可。解除する前に未解決の依頼を照合する。旧受け箱は有効中に読まず、書かず、未回答分は移送しない。新規採用はこのモードではフォルダ不要。旧モードに戻すとフォルダのない社員には送れない。

社員は毎回、計画・レビューを自分で行い、実装は同室の本人に正確な名前で talk_to_colleague、または権限がある場合に assign_work で頼む。資料作成・調査・企画などは従来の権限で自分や内部社員に割り当てられる。明示的な実装依頼を表す語を補助的に検出し、内部への assign_work と利用枠切れの代理引き継ぎを断る。自由文には誤判定・見逃しがある。社長からの通常の社員への仕事、予定、自律、再開にも共通指示を渡す。モデルの遵守や既存の開発ツールの権限を技術的に保証するものではない。

## ローカル接続契約

1社1サーバーの OutsideDesk が直列処理し、非公開の会社ディレクトリの conversations.json を一時ファイルから置換する。依頼IDは一意の turn ID。本文は既存の turn に保存する。ファイルを外部から編集しない。CompanyService.conversationPort() は信頼するサーバー内の接続担当だけが使う。社員ツールと HTTP には公開しない。今回接続担当は未実装なので、通常起動では本モードの依頼は未接続として断る。

- observe は本人の会話を認証した接続担当が、agency、employeeId、room、destination（非秘密の別名）、source、at（UTC）、connected を登録する。派遣元ごとに同時に1宛先。会社間・部屋間で会話を共有しない。生画面、認証情報、個人情報は渡さない。再起動時は未観測。観測から60秒以上、未来時刻、不明、未接続は依頼不可。status は観測と本文を除いた台帳を返す。
- dot の agents は全体の稼働一覧。テーマ、モデル、対応する依頼IDの不明は null。配列自体が不明なら拒否。実数と、一覧にIDのない予約の合計が5以上で拒否。1件最大1体。社外での同時起動はサーバーで制御できないため本人も直前に再確認する。
- Duet の dedicated は本人内のコーディングだけに適用し、別枠へ切り替わらないことを確認した場合のみ nativeCodingOnly を true にする。週次の使用額 used、上限 limit、残 remaining は同じ最小単位の非負整数。次回 resetsAt、期間終了 expiresAt が未来で、残が正かつ上限内の場合のみ受け付ける。day は24時間制限がないと確認できたときだけ none、あるときは正の残と未来のリセット時刻が必要。不明なら null。専用枠は同時1件、完了後に再観測。Claude Code 転送、Cowork、他の枠、追加課金は禁止。[Claude Duet promotional credit](https://support.claude.com/en/articles/18709048-claude-duet-promotional-credit-december-offer)（指揮担当が2026-12-22に確認した説明に基づく。実額・期間は固定しない）。
- claim は宛先・社員・部屋・枠を再検査し、送信権の取得を先に保存してから、IDと宛先、固定 instructions、未検証の body を一度だけ返す。記憶、プロジェクト、社長権限は渡さない。明白な秘密や外部操作の検査は補助的。接続担当は指示と本文を混ぜず実行範囲と枠を再確認し、確認できなければ送信しない。
- result は同じ宛先とIDで accepted、answered（answer）、refused、unknown を報告する。取得・受理の待ち時間は各60秒、受理後の回答期限は24時間。期限は既存通知処理で判定。取得前は失効、取得後の不明は再配信せず、確定結果で照合するまで枠を保持。不明の通知と回答は別ID。1分後も元のIDと宛先が一致すれば受理・拒否・遅い回答を照合でき、確定回答は一度だけ返す。回答は固定IDの社員発言として記録、同室の依頼者に未検証の引用として通知し、承認に使わない。

## 接続担当向けの呼び出し

同じ会社サーバーの `companyService().conversationPort()` を利用する。以下は型の読み方。接続担当以外にこのオブジェクトを渡さない。画面から直接呼ぶ経路はない。状態画面を作る際は社長認可に加え、部屋をまたぐテーマや会話宛先を公開しないこと。

- 共通宛先 T は `{agency, employeeId, room, destination}`。agency は chatgpt-dot または claude-duet。room は既定なら main。日時はすべて UTC ISO 8601（Z、ミリ秒は任意）、金額は米セント整数。
- `await port.observe({...T, connected, at, source, agents, pcTasks, dedicated})` は成功時に値を返さない。agents は dot 本人の全体のサブエージェント、Duet では任意の本人の作業スレッド。pcTasks は dot の接続PCの Codex タスク専用で、5体の計算には足さない。各行は `{state, theme, model?, requestId?}`。state は running、waiting、completed、failed、stopped。機微情報を除いたテーマ・モデルか null、依頼と同一と確認できたときだけ requestId を付ける。一覧が不明なら null、実測0件だけ空配列。Duet 専用の dedicated は `{nativeCodingOnly, used, limit, remaining, resetsAt, expiresAt, day}`。day は "none"、null または `{remaining, resetsAt}`。
- `await port.status()` は `{on, observations, jobs}` を返す。観測に fresh、running だけの activeAgents と activePcTasks を付ける。未取得の一覧の件数は null。jobs は T と id、state、deadline、必要に応じて error、recorded を含む。失効判定は状態に反映し、通知は次回の会社の通知処理で届ける。
- `await port.claim({...T, id})` は waiting の1件だけを claimed として保存し `{...T, id, body, instructions}` を返す。対象なし、曖昧、再取得、条件不足は null。id の省略は待ちが1件に限る。接続担当は必ず取得した id を送受の照合に使う。
- `await port.result({...T, id, state, answer})` は反映時 true、誤配・重複・不正な回答は false。answer は answered のときだけ必要（1〜16000文字）。送信の確証が得られないときは unknown。時刻やテーマからIDを推測しない。

## 検証範囲

outside-service.test.ts と service.test.ts の fake で、直接、相談、仕事、予定、枠、誤配、重複、再起動、共通指示を検査する。複数プロセスでの同時書き込み、外部製品との通信、実枠、画面表示は対象外。
