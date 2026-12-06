# ADR 0006: Fix the Foundation lifecycle states of company, project, employee profile, and employment

- Status: Accepted
- Date: 2026-08-10
- Supersedes: none

## Context

`DOM-002` は Company、Project、EmployeeProfile、Employment、WorkItem、Run の状態遷移を実装するタスクです。しかし [domain model](../domain/model.md) が図として持っていたのは WorkItem、Run、ApprovalRequest の3つだけでした。

残り4つには「状態がない」のではなく、「まだ書かれていない」状態があります。

- Company は tenant かつ経済境界です。未払い、不正利用の報告、法的保留のとき、データを消さずに実行と支出だけを止める必要があります（`INV-011`、`INV-019`）。
- Project は1つの source repository identity を指します。その identity が決まるまで、WorkItem を受け付けてはいけません（`INV-009`、`INV-013`）。
- EmployeeProfile は provider非依存のpersonaであり、live SDK sessionではありません。過去のRunはこのpersonaを引用するため、identityの意味が後から変わってはいけません（`INV-014`）。
- Employment は company単位の割り当てと予算方針です。同じpersonaが複数companyで働くため、一方の停止が他方に及んではいけません。

同じ理由で、Runの図には実装できない欠落があります。図には `active -> awaiting_approval` と `verifying -> awaiting_approval` はありますが、`awaiting_approval` から戻る辺がありません。そのままでは、承認された Run が二度と進めません。WorkItem の図には対応する `waiting_approval -> running` が明示されています。

`AGENTS.md` は、domain文書にない状態を ADR なしに追加することを禁じています。したがってここで決めます。

## Decision

次の4つの状態機械を固定し、[domain model](../domain/model.md) に図として記載します。`packages/domain/src/state` がその実行可能な正本です。

| Aggregate         | States                                    | Terminal   |
| ----------------- | ----------------------------------------- | ---------- |
| `Company`         | `active`, `suspended`, `closed`           | `closed`   |
| `Project`         | `draft`, `active`, `paused`, `archived`   | `archived` |
| `EmployeeProfile` | `draft`, `available`, `retired`           | `retired`  |
| `Employment`      | `offered`, `active`, `suspended`, `ended` | `ended`    |

辺は次の通りです。

```text
Company:         active <-> suspended,  active|suspended -> closed
Project:         draft -> active <-> paused,  draft|active|paused -> archived
EmployeeProfile: draft -> available,  draft|available -> retired
Employment:      offered -> active <-> suspended,  offered -> ended,  active|suspended -> ended
```

判断の中身は3点です。

1. **停止は可逆、終了は不可逆にする。** `suspended` と `paused` は支出と実行を止めるだけで、データ、履歴、成果物を保持します。`closed`、`archived`、`retired`、`ended` は terminal です。終了した identity を再開すると、その identity のもとで発生した残高、membership、approval が本人の意図しない形で復活します。戻りたい場合は新しい identity を作ります。
2. **Project は `draft` から始める。** repository identity が決まる前に WorkItem を受けると、run が clone 先を持ちません。
3. **Employment は `offered` から始める。** 予算方針と capability が確定する前の割り当ては、承認されていない支出権限になります。

あわせて、Run の状態機械に `awaiting_approval -> resume -> active` を追加します。これは新しい状態ではなく、図から欠落していた復帰辺の明示です。承認の consume 自体は `APR-001` の責務であり、この辺は「承認が解決したあとに Run が進む」ことだけを表します。

`ApprovalRequest` の状態機械は `APR-001` の範囲であり、このADRでは実装しません。

以上の状態は表示上の状態ではなく、永続 record の正本です（`INV-002`）。`companyMayOperate`、`projectMayAcceptWork`、`employmentMayWork` は状態の問い合わせであり、認可ではありません。保護された command は毎回サーバー側で認可します（`INV-019`）。

## Consequences

- Company、Project、Employment、EmployeeProfile の永続 schema（`DB-001`）は、上の状態集合を列挙制約として持ちます。
- terminal からの復帰経路がないため、UI は「閉じる」「アーカイブする」操作を取り消せない操作として扱い、承認境界（`INV-007`）の対象にする必要があります。
- Run の `resume` 辺は `TMP-001` の workflow signal と対応します。承認 record と辺の結合は `APR-001` で行います。
- 状態を増やす変更は、このADRを supersede する新しいADRを必要とします。`packages/domain/src/state/transitions.test.ts` が期待する辺表を直書きしているため、無断の追加はtestで失敗します。

## Alternatives considered

- **状態を持たせず boolean flag（`isActive`、`isArchived`）にする。** 組み合わせの多くが意味を持たず、`active かつ archived` のような不整合を型で防げません。
- **1つの汎用 `lifecycle` 状態機械を4つの aggregate で共有する。** 名前が抽象化され、`paused`（project）と `suspended`（company）の意味の違いが消えます。遷移の許可条件も aggregate ごとに異なります。
- **terminal からの復帰辺を許す。** 残高、membership、approval の復活経路を作るため採用しません。
- **Run の欠落辺を実装側だけで補い、文書を直さない。** 実装と文書が食い違ったまま残るため、`AGENTS.md` §3 に反します。

## Verification

- `pnpm --filter @openceo/domain run test` が `packages/domain/src/state/transitions.test.ts` を実行し、6つの状態機械の辺、terminal 状態、および state × transition 全格子の不許可ペアを検査します。
- `defineStateMachine` は定義時に、未宣言の状態への着地、辺表の欠落、到達不能な状態、使われない transition を拒否します。
- `pnpm run check:boundaries` が、`packages/domain` に framework および provider 依存がないことを検査します。
