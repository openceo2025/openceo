# 0043. 台帳のchart of accountsと、4つの残高を分けたまま持つ

- Status: Accepted
- Date: 2026-08-25
- Relates to: [0003](0003-adapters-approval-and-ledger.md)、[0040](0040-agency-lifecycle-and-billing.md)、[0042](0042-first-agent-provider.md)

## Context

ADR 0003 が「monetary state は append-only の複式仕訳を正本にする」と決めていました。`LED-001` はそれを実装する task ですが、**勘定科目をどう置くか**と、**残高をいくつ持つか**は決まっていませんでした。

きっかけは office 側の実情です。`apps/web` の承認画面は `APPROVAL_COST = 800` という fixture を引いて `state.credits` を直接減らしていました。これは「残高が1つしかない」設計で、そこには具体的な壊れ方があります。承認して確保しただけの金額と、実際に払った金額と、まだ着金していない金額が同じ数字に混ざると、**同じ1000クレジットを2回承認できてしまいます**。

## Decision

### 勘定科目

role は8つだけです。role 自体は勘定ではありません。**勘定は「company × role × currency」の組**で、残高はその組に対して導出します。通貨の違う金額を足すという間違いを、型ではなく構造で不可能にするためです（`INV-011`）。

| role                   | kind      | 意味                                                  |
| ---------------------- | --------- | ----------------------------------------------------- |
| `credits_available`    | asset     | いま使える                                            |
| `credits_reserved`     | asset     | 承認が run に約束済み。使えないが、まだ払ってもいない |
| `credits_pending`      | asset     | 着金したが、まだ使えない                              |
| `credits_withdrawable` | asset     | 引き出せる。資産の全部ではない                        |
| `platform_liability`   | liability | top-up の相手側。platform が会社に負っている分        |
| `provider_expense`     | expense   | provider に払った分（model、sandbox、storage）        |
| `platform_revenue`     | revenue   | 会社が稼いだ分                                        |
| `opening_balance`      | equity    | 会社の開始位置。それ以外には使わない                  |

### 4つの残高を分けたまま持つ

`available` / `reserved` / `pending` / `withdrawable` は**別々の問いへの別々の答え**で、1つに畳みません。畳んだ瞬間に上記の二重承認が起きます。

### 動きは9種類だけ

`opening`、`top_up_pending`、`top_up_cleared`、`reserve`、`release`、`charge`、`earn`、`settle`、`reversal`。それぞれ **entry はちょうど2本**です。3本必要に見えるものは、1つとして説明されていた2つの動きなので、分けます。

**charge は reserved から引きます。available からではありません。** これで「承認額を超えて課金する」ことが構造的にできなくなります。承認が既にその分を脇へ寄せているからです（`INV-010`）。

### 訂正は逆仕訳、編集はしない

posted な transaction を変える経路はありません。訂正は `reverses` で元を指す2つ目の transaction で、side だけ反転し金額は同じです。1つの transaction を逆仕訳できるのは**1回だけ**です。

### 残高カラムを持たない

どのテーブルにも balance 列はありません。残高は entry の合計で、聞かれたときに導出します。保存された残高は2つ目の正本で、並行性のもとでずれ、ずれた後は「どちらを信じるか」を人間が決めることになります。その決定を**しなくて済むようにする**のがこの設計の目的です。

### 規則は2箇所で守る

`validateTransaction` が pure に検査し、**PostgreSQL が commit 時にもう一度検査します**（deferred CONSTRAINT TRIGGER）。append-only も trigger です。1箇所でしか守られていない規則は、誰かが2つ目の書き込み経路を書いた日に守られなくなります。

## Consequences

- `ledger.post` capability を追加しました。`work_item.execute`（費用の出る仕事を始める権限）とは別です。仕事を回せる member が、自動的に帳簿を書き換えられる member ではありません。
- 残高が4つになったので、office の `state.credits` 1本は将来この4つに置き換わります。今回は置き換えていません。`LED-001` の非目標は価格・税・収益認識・出金可否で、UI の置き換えはそれとは別に、承認フローを台帳へ繋ぐ task でやります。
- **決めていないこと**を明記します。価格、税、収益認識、出金の可否、Stripe 連携。`settle` は「誰かが引き出せると判断した」ことを記録するだけで、判断そのものはしません。
- 通貨をまたぐ変換はありません。1つの transaction は1つの通貨です。両替が必要になったら、それは2つの transaction と、レートを決める別の決定です。

## Verification

- `pnpm --filter @openceo/domain run test` の property test が、どの履歴でも借方と貸方が一致し、合法な動きだけでは残高が負にならないことを示すこと。
- `pnpm --filter @openceo/application run test` が、権限、冪等性、残高不足、逆仕訳の1回制限を示すこと。
- `OPENCEO_DATABASE_INTEGRATION=1` で `packages/database/src/ledger.integration.test.ts` が、PostgreSQL 側でも不均衡・通貨混在・編集・削除・reference 重複が拒否されることを示すこと。
