# 0061. 利用状況を、部屋のそばに常に出す

- Status: Accepted
- Date: 2026-10-10
- Relates to: [0049](0049-owner-room-and-company-through-mind-atlas.md)、[0057](0057-phone-on-the-home-wifi.md)
- Supersedes: none

## Context

所有者は、Codex（月額・API）、Claude（月額・API）、DeepSeek の利用状況を、画面の端で常に見たいと考えています（2026-10-10）。月額は 5 時間枠と週の枠の残り、API は残額です。

2026-10-10 に調べて分かったこと:

| 何の数字か                     | 出どころ                                                                                  | 取れるか                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Codex 月額の 5 時間枠・週の枠  | Codex app-server の `account/rateLimits/read`。Mind Atlas の `/api/provider-usage` が返す | 取れる（残り %、戻る時刻）                                                                |
| Claude 月額の 5 時間枠・週の枠 | Claude Code が作業中に流す `rate_limit_event`（Mind Atlas が記録）                        | 作業中にたまたま流れたときだけ。Claude CLI に問い合わせのコマンドはない（2.1.178 で確認） |
| Anthropic API の残額           | なし                                                                                      | 組織の残高を返す公式の API はない                                                         |
| OpenAI API の残額              | なし                                                                                      | 公式の残高の API はない。OpenCEO には、OpenAI API で働く社員がまだいない                  |
| DeepSeek の残額                | `GET /user/balance`（公式）                                                               | 取れる                                                                                    |
| Anthropic API で使った金額     | Claude Code の `result` の `total_cost_usd`（Mind Atlas が `costUsd` として渡す）         | 作業ごとに取れる                                                                          |

## Decision

- 部屋のすぐそばに、利用状況の帯を常に出します。スマホでは部屋の下、広い画面では右の列のいちばん上です。項目は、Codex 5h・Codex 週・Claude 5h・Claude 週・Claude API・OpenAI API・DeepSeek です。
- 月額の枠は、残り % を小さなバーで出します。色は、30% 以上が緑、10〜30% が黄、10% 未満が赤です。
- 前に知らされた枠の時刻を過ぎていれば、残りは「?」にします。枠はもう戻っていて、古い数字を出すと誤解させるからです。まだ知らされていない枠も「?」です。
- API の残額は、所有者の決定（2026-10-10）で推定にします。
  - 所有者が今の残高を予算として入れます。
  - そこから、OpenCEO の社員が使った金額を引きます。使った金額は、Claude Code が作業ごとに報告する料金です。
  - 帯では「約 $37.50」のように出し、説明でも推定だと書きます。OpenCEO の外で使った分は入りません。
  - 予算が入っていなければ「予算なし」と出します。
- DeepSeek は、公式の残額をそのまま出します。何円分のうちの残りかは分からないので、バーは描きません。
- 帯を押すと、それぞれの数字の出どころと、枠が戻る時刻を文で出します。そこから API の予算を入れられます。
- 金額は、100 万分の 1 ドル単位の整数で持ちます（INV-008）。入力の「50」「$1,200.5」「１２．３４」は、整数に直してから扱います。
- 利用状況は、会社の状態（`CompanyView.usage`）に入れて画面に送ります。Mind Atlas に聞くのは 1 分に 1 回までです。

## Consequences

- Claude 月額の枠は、Claude の社員が作業したあとでないと分からないことがあります。そのあいだは「?」です。
- DeepSeek の社員の `costUsd` は Anthropic の単価で計算されているので、使いません。DeepSeek は公式の残額だけを見ます。
- 推定残額は台帳ではありません（LED-001 はまだ）。監査に使える数字ではありません。

## Verification

- `pnpm --filter @openceo/integration-company run test`（`usage.test.ts`、`service.test.ts`）:
  - 入力した金額と報告された料金が、整数の 100 万分の 1 ドルになること。
  - 戻る時刻を過ぎた枠は「?」になること。
  - 予算から推定残額が出て、推定と書かれること。
  - ブリッジに届かなければ、数字を作らないこと。
  - Anthropic API の社員の料金だけが予算から引かれること。
- `pnpm --filter @openceo/web run test`: 帯が会話と部屋のあいだに出ること。色分けされること。押すと戻る時刻と出どころが出て、予算を入れられること。
- 2026-10-10 にスマホの幅で確かめたこと: Codex 5h 0%（21:09 に戻る）と Codex 週 45% が出た。Claude の枠は「?」、API は「予算なし」、DeepSeek は $33.63 だった。
