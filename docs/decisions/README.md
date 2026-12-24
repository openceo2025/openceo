# Architecture decision records

ADRは、変更しにくい判断の背景、選択、結果を残します。現時点の必須制約の一覧は [architecture invariants](../architecture/invariants.md) を参照してください。

R10 で提供済みの Duet 専用枠画像だけを読む単発 CLI は [0203](0203-duet-r10-local-ocr.md) を参照。

同じ依頼を宛先なしの Gmail 下書きに一度だけ渡し、本人の回答と照合する手順は [0204](0204-duet-gmail-draft-adapter.md) を参照。

親Dotの専用窓口で、受理前と確かめられた期限切れだけを区別する手順は [0208](0208-dot-preaccept-timeout-status.md) を参照。

Gmail作成応答IDを先に固定して再起動時に別原本を拒む手順は [0207](0207-pin-gmail-create-receipt.md) を参照。

専用枠の週・24時間と同じ依頼の拒否理由を席で確かめる手順は [0205](0205-duet-week-and-day-in-the-desk.md)、Windowsの席からR10で照合する手順は [0206](0206-local-duet-quota-guide.md)、依頼なしで表示だけを更新する手順は [0210](0210-duet-r10-display-without-request.md) を参照。

## Status

- `Proposed`: review中であり、実装根拠にしない。
- `Accepted`: 現在の判断。
- `Superseded`: 新ADRへのリンクを持つ過去の判断。
- `Rejected`: 採用しなかった判断。

Accepted ADRを直接書き換えて別の結論にしません。新しいADRでsupersedeし、移行影響を記録します。誤字やリンク修正は可能です。

## Index

承認・個別依頼の操作直後の表示、会話の権限、未読の順序は [0144](0144-owner-approval-feedback-and-request-inbox.md) を参照。

部屋を縦に延ばすこと、長い部屋のスクロールと発話者の中央寄せ、机から社員のメニューを開くことは [0149](0149-a-longer-room.md) を参照。
全員の作業が止まったときに再起動する予約は [0150](0150-a-booked-restart.md) を参照。
公開リポジトリにすること（AGPL と CLA、新しい履歴、公開してはいけない情報の検査）は [0151](0151-a-public-repository.md) を参照。
Codex だけの PC で会社を起こすこと（R10 と Desktop Task Memory は任意、スマホの入口を開けない設定、起こせるかの確かめ）は [0152](0152-a-company-on-a-pc-with-codex-only.md) を参照。

VPS案の未決事項と証拠を分けるローカル計画検査は [0120](0120-reviewable-hosted-pilot-preparation.md) を参照。

机のチーム色と番号の表示は [0115](0115-team-colours-on-desks.md) を参照。
社長が頼んだことの一覧は [0116](0116-the-owners-requests-in-one-list.md) を参照。
質問への回答の保持と、変化のない定期結果のまとめは [0117](0117-answer-inbox-and-schedule-digests.md) を参照。
Codex・Claude Code の版ごとの手動の確認ループは [0118](0118-manual-provider-maintenance-loop.md) を参照。
ジャンル別のスキルを確かめてから社員に割り当てる手元の目録は [0119](0119-reviewed-local-skill-catalogue.md) を参照。
止まらない会社（判断のカード、朝夜の報告、指示待ち社員と自律的社員、止まったときの引き継ぎ、トークンの削減、まとめる係）は [0153](0153-a-company-that-keeps-moving.md) を参照。
オーナーの確認を待つアカウントの止め（道具の1行による自動の検出、`hold_account`、投稿の関所、オーナーが外す）は [0154](0154-accounts-waiting-for-the-owners-check.md) を参照。
止まった仕事が自分で始まること（自分に回した仕事、空いた基盤の知らせを全員へ、起動より前の再起動の予約、予約の数）は [0155](0155-stalled-work-starts-again.md) を参照。
定期予定の実績を、社長の返事で続けるターンから記録すること（社長の操作待ちの回、確定済み・古い回・別の社員・曖昧なときの拒否）は [0156](0156-record-schedule-result-from-the-owners-reply.md) を参照。
定期予定の実績を、社長の返事から続く仕事のターン（自分に回した仕事、プラン上限のあとの続き）からも記録することは [0170](0170-record-schedule-result-from-continuation-work-turn.md) を参照。
報告と判断を秘書が先に仕分けること（決まりで預かる定期予定の結果と受け取りの返事、預かった報告、仕分ける人がいないときの決まり）と、判断を文脈・絵つきの1枚のページで1回だけ答えることは [0171](0171-sorted-reports-and-decisions-with-context.md) を参照。
社長が会話で人数・モデル・本気度をはっきり頼んだときだけ、頼まれた社員が `hire_colleague` で社員を迎えること（社長の言葉の人数を超えない、いちばん狭い権限で迎える、会社の会話に残す）は [0173](0173-hiring-on-the-owners-words.md) を参照。
席の移動で、いまだれも座っていない席を空きとして扱い、いなくなった人の席を残さないこと（ふさがりの数え方、見せる `layout`、解雇での削除）は [0174](0174-seats-nobody-sits-in-are-free.md) を参照。
公開・お金・取り消せない判断は期限を過ぎても答えを待ち、小さい判断だけが既定で進むことと、その一覧、答えるまで2時間おきの知らせ（23時〜7時は鳴らさない）、通知から判断ページが開くことは [0175](0175-decisions-that-wait.md) を参照。

判断ページで、選択肢を押す代わりに自分の言葉で答えられること、その文章がオーナーの言葉としてそのまま社員に届くこと、文章が承認するのは書いてある範囲だけであることは [0209](0209-answer-a-decision-in-your-own-words.md) を参照。

利用枠の上限の知らせに戻る時刻が書いてあるとき、その時刻まで休ませ、あきらめる回数に数えないことは [0211](0211-a-rest-until-the-limit-says-it-resets.md) を参照。
始められなかった一度きりの予定を、消さずに間をあけて8回までやり直すことと、やり直さない場合（回を保存したあと、繰り返し、外の社員）は [0212](0212-a-one-off-that-could-not-start-is-tried-again.md) を参照。
実装を dot・Duet に先に頼み、両方とも使えないとき（満杯・使用中・残高切れ・未接続・断られた・期限切れ・30分受け取られない）は社内の社員が実装し、組み込みと確認・オーナーの名指しはいつでもよく、引き取るときは先の依頼を取り下げて二重に作らないことは [0213](0213-implementation-falls-back-to-our-employees.md) を参照。
社員の会話が Claude（月額）・DeepSeek・Codex のどれでも前のセッションを引き継ぐことをテストで守ることと、2026-12-10〜17 のトークンの実測は [0176](0176-conversations-keep-their-session.md) を参照。
会社の中に部屋を持つこと（`rooms.json`、既定の部屋＝今の部屋、社員・チーム・待ち・判断・会話の部屋の印、部屋をまたぐ頼みは相手の部屋の秘書へ）と、社員もデータも持たない投影としてのロビー（各部屋の窓、新しく迎える総合窓口の秘書、判断の机、利用枠）は [0179](0179-rooms-in-one-company-and-a-lobby.md) を参照。受注の部屋はあとで決める。
改善の3つの輪（作品づくりのモデルの試しの記録 `tool-trials.jsonl`、投稿のテンプレートの版とテンプレートごとのまとめ、読むだけの改善ループの画面 `/improvement-loops`。CLI の定期確認・動画の宛先・数字の自動取得は仕組みを足さない）は [0202](0202-improvement-loops-trials-templates-and-a-screen.md) を参照。
仕事グラフと学びの候補の道具を消したこと（使われていなかった根拠、残したデータ、定期実行の記録の画面）は [0157](0157-remove-work-graphs-and-learning-candidates.md) を参照。

| ADR                                                             | Status     | Decision                                                                                                   |
| --------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| [0077](0077-the-space-as-context.md)                            | Accepted   | Mind Atlas のスペースの木を、社員の文脈として使う                                                          |
| [0078](0078-the-owners-list.md)                                 | Accepted   | 社長の改善要望22件：会話、状態の見え方、家具、異常の知らせ                                                 |
| [0079](0079-models-access-and-erasing.md)                       | Accepted   | モデルと承認のしかたを、雇うときに選び、いつでも変える。振り返りを消す                                     |
| [0080](0080-assignments-leave-and-a-quieter-room.md)            | Accepted   | 担当の割り当て、休職と解雇、秘書の役職、静かな部屋                                                         |
| [0081](0081-claude-code-too-old-and-more-sleepers.md)           | Accepted   | Claude Code が古いときの案内と、ベッドより多い仮眠                                                         |
| [0082](0082-tools-kept-up-to-date.md)                           | Accepted   | 起動のたびに Claude Code を最新にする                                                                      |
| [0083](0083-touchable-words-and-shared-reads.md)                | Accepted   | 吹き出しに触れて話す。既読はすべての端末で同じにする                                                       |
| [0084](0084-starting-over-an-earlier-company.md)                | Accepted   | 前の会社が動いたままでも起動できるようにする                                                               |
| [0085](0085-the-owners-notes-of-10-17.md)                       | Accepted   | 10/17 の要望：モデルの候補、5時間枠、読み直しとチャット、新しいプロジェクト、予約、リンク                  |
| [0086](0086-api-models-and-the-projects-folder.md)              | Accepted   | モデルは API の一覧から全部選ぶ。プロジェクトを置く場所を設定にする                                        |
| [0087](0087-claude-plan-usage-as-usage-reads-it.md)             | Accepted   | Claude の月額プランの使用量を、/usage と同じところから読む                                                 |
| [0088](0088-the-owners-notes-of-10-18.md)                       | Accepted   | 10/18 の要望：席替え、通知、スマホの拡大、古いノートの保護                                                 |
| [0089](0089-spaces-for-projects-and-people.md)                  | Accepted   | スペース：プロジェクトごと、人ごとのノート                                                                 |
| [0090](0090-the-owners-notes-of-10-19.md)                       | Accepted   | 10/19 の要望：呼び出しの知らせ、秘書の任命、枠切れの朝まで                                                 |
| [0091](0091-the-childs-room.md)                                 | Accepted   | 子ども用の、Roblox だけの部屋                                                                              |
| [0092](0092-the-owners-notes-of-10-21.md)                       | Accepted   | 10/21 の要望：Claude の残量、Mind Atlas のタブ                                                             |
| [0094](0094-nobody-matches-notebook-versions.md)                | Accepted   | ノートの版合わせを、人にさせない                                                                           |
| [0095](0095-the-owners-notes-of-10-25.md)                       | Accepted   | 10/25 の要望：スペースの保存、共有の基盤、返答の型、プレビュー、報告ページ                                 |
| [0096](0096-turns-on-foundations-and-quieter-windows.md)        | Accepted   | 共有の基盤の順番、ノートを人に選ばせないこと、少ないボタン、止まらないテスト、社員ごとの作業フォルダ       |
| [0098](0098-the-owners-request-is-the-approval.md)              | Accepted   | 10/27 の要望：社長の依頼が承認、担当の仕事、相手の机まで歩く、何気ない一言、はみ出さない枠                 |
| [0099](0099-away-from-home-over-netbird.md)                     | Accepted   | 家の外からは、NetBird の無料プランでスマホと PC をつなぐ                                                   |
| [0101](0101-the-owners-notes-of-10-28-and-10-29.md)             | Accepted   | 10/28・10/29 の要望：これまでの話に届いた依頼、画像の添付、社員のアーティファクト                          |
| [0102](0102-calling-the-owner-when-work-stops.md)               | Accepted   | 社員が止まったら社長を強く呼ぶ：PC の右下、スマホの上の端とバイブ、PC 操作中は答えるまで何度も             |
| [0103](0103-desks-for-fifty-and-names-at-their-feet.md)         | Accepted   | 全員に机、同時に50人まで、足元に名前・モデル・深さ                                                         |
| [0104](0104-reports-hand-overs-and-what-is-open.md)             | Accepted   | 社長への報告を同僚との会話で隠さない、委譲の結果をつなぐ、残っていることを見せる                           |
| [0105](0105-the-owners-notes-of-10-30-afternoon.md)             | Accepted   | 10/30 午後の要望：画像付きの投稿、だれの件かが分かる知らせ、QR の切り替え、部屋の片付け                    |
| [0106](0106-which-post-is-which-and-pasting-images.md)          | Accepted   | 投稿のカードを見分けられるようにする、画像を貼り付けて送る                                                 |
| [0107](0107-words-over-heads-let-touches-through.md)            | Accepted   | 頭の上の文字は、呼び出しのときだけ押せる（ほかはタップを通す）                                             |
| [0108](0108-the-organization-table.md)                          | Accepted   | 組織表：社長が自由に書く表で、役割ツリーを置き換える（社員が読む本実装まで）                               |
| [0109](0109-schedules-posting-permission-and-the-panel.md)      | Superseded | 時間で始まる予定と権限の画面（発信は [0130](0130-one-posting-level-per-employee.md)）                      |
| [0110](0110-the-owners-notes-of-11-02-to-11-05.md)              | Accepted   | 11/02〜11/05 の社長のメモ：返事待ちの印、広い会話、利用枠のあとの続き、寝ている社員への伝言                |
| [0111](0111-teams-and-team-leaders.md)                          | Accepted   | チームとチームリーダー：社長が自由に組み、OpenCEO が決まった形で持つ                                       |
| [0112](0112-token-efficiency-first-steps.md)                    | Accepted   | トークン効率の最初の対策：作業を会話に持ち込まない、言葉と起動を二重にしない、run ごとに数える             |
| [0113](0113-a-brief-that-stays-the-same-and-words-kept-once.md) | Accepted   | 変わらないブリーフと、一度だけの記録：記憶は言葉と一緒に渡し、同じ run を二度たどらない                    |
| [0114](0114-the-owners-stop-and-a-larger-pairing-number.md)     | Accepted   | 社長の停止ボタンと、大きな接続番号：返事中・作業中の社員をその場で止め、QR の横の番号を大きく出す          |
| [0121](0121-models-on-this-pc.md)                               | Accepted   | このPCで動くモデル（LM Studio・llama.cpp）を社員の派遣元にする                                             |
| [0122](0122-seats-moved-by-drag.md)                             | Accepted   | 席をドラッグで動かす：社員か机を押して滑らせ、離した床に座らせる                                           |
| [0125](0125-notification-brings-the-open-tab-back.md)           | Accepted   | 通知を押したら開いているオフィスのタブに戻す：PCで許可を一度だけ求め、タブを1枚ずつ数える                  |
| [0126](0126-the-newest-reply-is-the-newest.md)                  | Accepted   | 待機中の社員の会話には、回答の時刻でいちばん新しい返事を出す                                               |
| [0127](0127-old-wait-notes-call-nobody.md)                      | Accepted   | 古くなった待ちメモは消さず、社長を呼ばずに「古い待ちメモ」として出し、本人の次の会話で知らせる             |
| [0128](0128-wait-notes-removed-after-a-month.md)                | Accepted   | 最後に書いてから30日を超えた待ちメモは、読むときに消して waits-removed.jsonl に残す                        |
| [0130](0130-one-posting-level-per-employee.md)                  | Accepted   | 外への発信を3段のレベルにし、権限画面を1人1行にする                                                        |
| [0131](0131-posting-experience-and-dreaming.md)                 | Accepted   | 発信の経験を社員ごとに貯め、dreaming で原則にして次の投稿に渡す                                            |
| [0132](0132-a-call-left-to-a-tab-is-not-lost.md)                | Accepted   | タブに任せた呼び出しを失わない・質問に答えないまま返事を終えない                                           |
| [0133](0133-mind-atlas-tab-not-opened-at-start.md)              | Accepted   | 起動時に Mind Atlas のタブを開かない（ノートがまだないときだけ開く）                                       |
| [0076](0076-nap-beds.md)                                        | Accepted   | 利用枠を使い切った月額の社員は、仮眠ベッドで寝る                                                           |
| [0075](0075-employees-add-projects-when-asked.md)               | Accepted   | 社長に会話で頼まれたら、社員がプロジェクトを足す                                                           |
| [0074](0074-what-the-owners-log-showed.md)                      | Accepted   | 社長のログから: 会話を先に、読むのは自由に、自分への仕事、枠切れ、重いセッション、QR、画面の点灯           |
| [0073](0073-talk-by-touch.md)                                   | Accepted   | 社員に触れたら話が始まり、残量と会話は同じ場所に重なる                                                     |
| [0072](0072-combined-looks.md)                                  | Accepted   | 社員の見た目を組み合わせで作り、ストックから重ならずに出す                                                 |
| [0071](0071-faces-in-the-dialogue-box.md)                       | Accepted   | 話している人の顔を、セリフ窓の左に出す                                                                     |
| [0070](0070-room-alerts.md)                                     | Accepted   | 社長を待っているものを、部屋の上に出す                                                                     |
| [0069](0069-tests-run-without-asking.md)                        | Accepted   | プロジェクトのフォルダの中で、テストと動作確認は聞かずに動かす                                             |
| [0068](0068-work-flows-without-stalling.md)                     | Accepted   | 仕事は止まらずに流れる：読むだけは通し、終わりは回した人に知らせる                                         |
| [0067](0067-retrospectives-and-practices.md)                    | Accepted   | 振り返りで会社のやり方を決め、社長が決めることは提案にする                                                 |
| [0066](0066-secretary.md)                                       | Accepted   | 社長の頼みごとは秘書が最初に受け、組織に回す                                                               |
| [0065](0065-company-ledger.md)                                  | Accepted   | API のお金は会社の台帳に付ける                                                                             |
| [0064](0064-real-work-with-approvals.md)                        | Accepted   | 社員はプロジェクトのフォルダで働き、変えるたびに社長が承認する                                             |
| [0063](0063-company-conversation.md)                            | Accepted   | 全員の会話ログ、全員に話す、同僚に話す                                                                     |
| [0062](0062-organization-and-roles.md)                          | Accepted   | 社長が組織を作り、社員はその役割として働く                                                                 |
| [0061](0061-usage-strip.md)                                     | Accepted   | 利用状況を、部屋のそばに常に出す                                                                           |
| [0060](0060-fallen-employees-are-woken-by-signing-in.md)        | Accepted   | ログインが切れた社員は倒れ、起こすとログインし直す                                                         |
| [0059](0059-employees-work-in-mind-atlas.md)                    | Accepted   | 社員は Mind Atlas を見て、書き残しながら働く                                                               |
| [0058](0058-employees-may-read-this-pc.md)                      | Accepted   | 社員は、この PC のどこでも読んでよい                                                                       |
| [0057](0057-phone-on-the-home-wifi.md)                          | Accepted   | スマホは同じ Wi-Fi から、HTTPS の入口を通り、PC でペアリングして使う                                       |
| [0056](0056-reading-through-a-shell-is-reading.md)              | Accepted   | シェルで読むだけのコマンドは「読む」として本棚へ行く                                                       |
| [0055](0055-japanese-file-names-reach-their-shelf.md)           | Accepted   | 日本語やスペースを含むファイル名も、本棚へ届ける                                                           |
| [0054](0054-names-over-heads-and-every-step-in-turn.md)         | Accepted   | 頭上は名前とアイコンだけにし、手順は1つずつ見せる                                                          |
| [0053](0053-touch-the-room-instead-of-walking.md)               | Accepted   | 主人公をなくし、部屋の人と物をタッチして使う                                                               |
| [0052](0052-the-office-as-a-handheld.md)                        | Superseded | スマホではオフィスを携帯ゲーム機の形にする（[0053](0053-touch-the-room-instead-of-walking.md) が置き換え） |
| [0051](0051-employees-go-where-their-tools-are.md)              | Accepted   | 社員は、run が使った道具の場所へ歩く                                                                       |
| [0050](0050-recorded-bridge.md)                                 | Accepted   | Mind Atlas のない所では、録画したブリッジで社長室を動かす                                                  |
| [0049](0049-owner-room-and-company-through-mind-atlas.md)       | Accepted   | 社長室を元のオフィスの上に作り、社員は Mind Atlas のブリッジを通して働かせる                               |
| [0040](0040-agency-lifecycle-and-billing.md)                    | Accepted   | 派遣元の状態と支払い方をドメインに置く                                                                     |
| [0039](0039-browser-stream-transport.md)                        | Accepted   | ブラウザのstream transportをintegrations層に置く                                                           |
| [0038](0038-personas-agencies-and-employments.md)               | Accepted   | 人格はモデル、支払いは派遣元、雇用がその二つを結ぶ                                                         |
| [0037](0037-office-cast-from-contracts.md)                      | Superseded | オフィスの登場物を会社の契約から導く（[0038](0038-personas-agencies-and-employments.md) が訂正）           |
| [0036](0036-office-renderer.md)                                 | Accepted   | オフィス描画をcanvas 2Dとデータファイルに置き、Phaser固定をsupersedeする                                   |
| [0035](0035-mcp-capability-discovery.md)                        | Accepted   | Capture and pin MCP capabilities before tool use                                                           |
| [0034](0034-daytona-sandbox-adapter.md)                         | Accepted   | Daytona sandbox plan-only adapter and approved live transport boundary                                     |
| [0001](0001-separate-control-execution-projection.md)           | Accepted   | Control/Execution/Projectionを分離する                                                                     |
| [0002](0002-versioned-events-and-durable-workflows.md)          | Accepted   | versioned event、outbox、deterministic workflowを使う                                                      |
| [0003](0003-adapters-approval-and-ledger.md)                    | Accepted   | 外部機能をAdapter化し、強い副作用を承認と台帳で統制する                                                    |
| [0004](0004-repository-and-client-boundaries.md)                | Accepted   | project別repo、PWA先行、Tauri経済圏分離を採用する                                                          |
| [0005](0005-toolchain-pinning.md)                               | Accepted   | Node 24.19.0、pnpm 11.20.0、Turborepo 2.10.9、TypeScript 6.0.3を固定する                                   |
| [0006](0006-foundation-lifecycle-states.md)                     | Accepted   | Company、Project、EmployeeProfile、Employmentの状態を確定する                                              |
| [0007](0007-typebox-contract-source.md)                         | Accepted   | TypeBoxを全wire contractの唯一のsourceにする                                                               |
| [0008](0008-web-framework-pinning.md)                           | Superseded | Next.js 16.3.0、React 19.2.8、Phaser 4.2.1を固定する（Phaser部分は [0036](0036-office-renderer.md)）       |
| [0009](0009-local-infrastructure-pinning.md)                    | Accepted   | ローカルのPostgreSQL/Temporalをdigestで固定する                                                            |
| [0010](0010-database-schema-and-migrations.md)                  | Accepted   | DrizzleのPostgreSQL schemaと生成migrationをdatabase境界にする                                              |
| [0011](0011-server-side-authorization.md)                       | Accepted   | commandとsubscriptionを一つのserver-side resource policyで認可する                                         |
| [0012](0012-temporal-typescript-adapter.md)                     | Accepted   | Temporal TypeScriptをworker adapterに固定し、Workflowをdeterministicに保つ                                 |

新規ADRは [template](../templates/adr-template.md) を複製し、連番を付けます。
