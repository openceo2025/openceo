# 0151. 公開リポジトリにする

- Status: Accepted
- Date: 2026-12-06
- Task: CO-132
- Relates to: [0149](0149-a-longer-room.md)、[0150](0150-a-booked-restart.md)

## Context

オーナー（2026-12-06）：OpenCEO を GitHub に上げて、オープンソースソフトウェアにする。公開したものを勤務先の PC に入れて使う。Mind Atlas・Qolony・R10 Astra と並べて、OpenAI の技術者に見せる。

オーナーが決めたこと（同日）：

1. ライセンスは AGPL と CLA。
2. 開発は、オーナーの私的な時間とお金だけで行う。勤務先の時間とクレジットで OpenCEO に手を加えない。勤務先のデータは勤務先の非公開の側にとどめ、開発する側へ持ち出さない。
3. 履歴は新しく始める。

それまでのリポジトリは非公開で、ライセンスがなかった。README と AGENTS.md は「実行できる本体はまだない」「実プロバイダーの呼び出しは1本もない」と書いていたが、実際には Mind Atlas のブリッジを通して Claude Code と Codex が動いていた。追跡しているファイルには、PC のユーザー名を含むパス、PC の名前、NetBird のアドレス、PC のプロセス一覧を含む調査の記録があった。

## Decision

1. **ライセンス。** `AGPL-3.0-only`（[LICENSE](../../LICENSE)）。コントリビューションは [CLA](../../CLA.md) に同意したものだけを受け取る。別の条件は書面の合意による（[COMMERCIAL-LICENSE.md](../../COMMERCIAL-LICENSE.md)）。名前は [TRADEMARKS.md](../../TRADEMARKS.md)、運営は [GOVERNANCE.md](../../GOVERNANCE.md)、著作権の表示は [NOTICE.md](../../NOTICE.md)。Mind Atlas と同じ形にそろえる。緩くすることは後からできるが、緩く出したものを締めることはできない。
2. **履歴。** 公開リポジトリは、新しい履歴の最初のコミットから始める。それまでの履歴は、非公開のリポジトリ（`openceo-archive`）に保管するだけで、開発には使わない。判断の経緯は、この `docs/decisions` が残す。
3. **公開しないもの。** 人の PC のアカウント名・PC の名前・私的なネットワークのアドレス・メールアドレス、勤務先や顧客のデータ、実在の画面や記録。文書の例は、置き換えた名前（`C:\Users\owner`、`home-pc.netbird.cloud`、`100.72.x.y`、`name@example.com`）で書く。PC のプロセス一覧を含む調査の記録（`docs/reports` の5本）と、公開サービスの議論の下書きは外した。
4. **検査。** `check:public`（`scripts/check-public.mjs`）が、追跡しているテキストから上の4種類を探し、見つけたら gate を止める。見るのは文字だけなので、画像に何が写っているか、名前が人の名前かどうかは分からない。それはコミットする人が確かめる。
5. **実態どおりの説明。** README（英語と日本語）に「いま動くもの／動かないもの」の表を置く。AGENTS.md の現状の節に、毎日使っている会社（`packages/integrations/company`）が本物の Codex と Claude Code を動かしていることを書く。Codex の app-server の使い方と、分からなかったことは [Codex の技術者向けのメモ](../for-codex-engineers.md) に書く。
6. **勤務先との分け方。** このリポジトリに入るのは、だれの会社でも使える仕組みだけ。ある会社の業務の手順・データ・タスクは、その会社の非公開のリポジトリに置く。記録は、もともとリポジトリの外（`~/.openceo`、`OPENCEO_DATA_DIR`）にある。

## Consequences

- `main` にコミットしたものは公開される。push はこれまでどおり、オーナーがその操作を認めたときだけ行う。
- それまでの履歴の上にある未取り込みのブランチは、公開の履歴へ載せ替えてから取り込む（`git rebase --onto`）。手順は [開発ワークフロー](../development/workflow.md) にある。
- 過去のコミット ID を引いている文書やバックログの証拠は、公開の履歴にはそのコミットがない。保管用のリポジトリにはある。
- macOS と Linux での起動、Codex だけのまっさらな PC での通し確認は、まだしていない。README にそう書いた。

## Verification

- `tests/public-check.test.mjs`：パスの中のアカウント名、私的なネットワークの PC 名とアドレス、メールアドレスを見つけること。置き換えた名前、予約されたドメイン、パッケージの版は見つけないこと。
- `corepack pnpm run gate`（`check:public` を含む）。
- 録画で動くオフィス（`OPENCEO_COMPANY_BRIDGE=recorded`）が、アカウントなしで開くこと（2026-12-06、`/api/company` が `mode: recorded` を返した）。
