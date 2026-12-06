# 0116. 社長が頼んだことを、誰に・いまどうなっているか・何を待っているかで一覧にする

- Status: Accepted
- Date: 2026-11-06
- Relates to: [0104](0104-reports-hand-overs-and-what-is-open.md)、[0100](0100-conversation-publisher-authority.md)、[0068](0068-work-flows-without-stalling.md)、[0110](0110-the-owners-notes-of-11-02-to-11-05.md)、[0109](0109-schedules-posting-permission-and-the-panel.md)、[0083](0083-touchable-words-and-shared-reads.md)、[0095](0095-the-owners-notes-of-10-25.md)、[0091](0091-the-childs-room.md)

## Context

社長の改善メモ（2026-11-04、Mind Atlas `node-note-1793793390840-ebd431ff-2776-4be3-9d12-259bf9f6422d`）:

> 誰に何を頼んだかを一覧で見られるようにする

いまは、頼んだことの記録が「オフィスの会話」「仕事のカード」「待ちのメモ」「予定」に分かれている。社長が「あの頼みはどうなったか」「いま誰が何を待っているか」を一度に確かめる場所がない。

会社はすでに、頼んだことと結果を記録として持っている。社長の言葉そのものの turn（`TurnView` の `said`、`toAll`、`projectId`、`granted`）、仕事を許した `granted.turnId`、計画の利用枠で止まった turn を続ける `resumeOf` とその予定、仕事を渡した相手へ結果を伝える `WorkNotice`、社員が残した待ちのメモ `WaitNote`、仕事が作った報告ページ `PageView`、既読の記録 `seenTurns` である。新しい入力を社長や社員に求めず、これらの記録だけから一覧を作る。AI の自己申告や推測で状態を埋めない。

## Decision

- 一覧の組み立ては純粋関数 `requestList(input)`（`packages/integrations/company/src/request-list.ts`）に置く。`CompanyService.requestsView()` が記録を読んで渡し、`GET /api/company/requests` が返す。画面は独立した `/requests` ページ（`apps/web`）とし、メニューの「頼んだこと」から開く。権限と予定のページと同じ作りで、オフィスのポーリングには足さない。
- 1行は「社長が自分の言葉で頼んだこと」1件。社長自身の turn（`ownersOwnTurn`。`granted.turnId` を持たない、社員の言葉ではない turn）と、忙しい社員のために預かっている社長の言葉（`QueuedMessage.from === owner`、`resume` を持たない）を対象にする。社員の予約の続き・確認欄の定型文・同僚からの質問は行にしない。`ownersOwnTurn` と `grantOfTurn` は service から `owner-turns.ts` へ移し、一覧と service の両方が同じ判定を使う。
- 依頼の鎖は記録のリンクだけで作る。`granted.turnId` は社長の turn が許した仕事（自分への割当、同僚への委譲を含む）、`resumeOf` は利用枠で止まった turn の続き、`WorkNotice.turnId` と `noticeId` を持つ配達 turn は結果の報告である。鎖に入る turn は同じ依頼の一部とし、別の行にはしない。依頼された社員以外の turn は「手伝った人」として最新の状態だけを添える。
- 状態は鎖から読む。預かり中は `waiting`、`starting`/`running` があれば `running`、ほかに待ちがあれば `waiting`、なければ最新 turn の失敗を見て、社長が止めたものは `stopped`、それ以外は `failed`、成功していれば `done`。
- 何を待っているかは、次の順で1つだけ示す。作業中の人がいる（`answer`）、待ちのメモが社長の操作を求めている（`owner`）、再開の予定がある（`resume`）、未配達の `WorkNotice` がある（`result`）、待ちのメモがある（`note`）、依頼に結びついた予定がある（`schedule`）、なければ `none`。停止された予定（`pausedBy`）は待ちに数えない。
- 返事は鎖の中でいちばん新しい、本文のある turn の全文。失敗の理由は最新 turn が失敗したときだけ出す。報告ページ・プレビューは鎖の turn が作ったものを新しい順に添える。返事がまだ既読でなければ「新しい返事」を出す（ADR 0083）。
- 待ちのメモは、その社員の最新 turn が行の鎖に入っていて、メモがその turn より新しくない場合だけ、その行に付ける（ADR 0104）。同僚との会話のあとに残したメモを、社長の依頼の待ちとして誤って表示しない。
- 既定で新しい順に200件まで。ただし終わっていない行（`running`/`waiting`）は200件を超えても残し、省いた件数を `left` で返す。退職した社員の依頼は、現社員の一覧からは出さない（ストアに元社員の列挙がないため）。
- 子どもの部屋では `requestsView()` を 403 で断り、メニューにも入口を置かない（ADR 0091）。
- 読み取り専用。ファイル・記録・モデル・権限・予定を変えない。新しい保存先を作らない。ターンの読み出しは社員ごとに1回で、ページを開いたときだけ行う（オフィスのポーリングには含めない）。

## Verification

- `request-list.test.ts`: 社長の turn だけが行になること、委譲した仕事・続きの turn が同じ依頼になること、作業中、預かり、再開待ち、結果待ち、待ちのメモ、社長の操作待ち、失敗と停止の区別、報告ページ、未読、同僚の質問・システム・振り返りの除外、上限を超えても未完了を残すこと、全員への依頼。
- `service.test.ts`: 会話した turn が一覧に届き、社員名・役職・返事・未読が記録どおりであること。子どもの部屋が `requestsView()` を 403 で断ること。
- `company.test.ts`: メニューの「頼んだこと」が一覧を開くこと。
- `corepack pnpm run gate` と `corepack pnpm run task:verify CO-093`。PC幅と390px幅の実描画・操作は、隔離したプレビューで確認する。物理スマホでの確認は別に記す。
- 実施結果は正本の仕事カードと完了報告へ記録する。プレビューの確認は本体への反映の証拠にしない。

## Consequences

- 依頼の一覧は記録から毎回組み立てるので、状態を別に保存して食い違うことがない。そのぶん、社員ごとの turn 読み出しがページ表示のたびに走る。
- 返事は全文のうち最新のものだけで、依頼の途中経過の要約ではない。退職した社員の依頼と、社員が一覧を持たない古い記録は出ない。
- 稼働中の会社に反映するには、実装コミットの取り込み・ビルド・会社の再起動が別に必要。社員、記憶、モデル、契約、編成、役職、権限、予定はこの改修で変更しない。
