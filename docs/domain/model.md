# Domain model

この文書は最初の縦切りに必要な概念と状態遷移を定義します。database tableやprovider objectをdomain modelとして流用しません。

## Aggregates and records

| Name                | Role                                        | Important relationships                     |
| ------------------- | ------------------------------------------- | ------------------------------------------- |
| `Company`           | tenant and economic boundary                | owns projects and memberships               |
| `Membership`        | human identity and company role             | grants scoped capabilities                  |
| `Project`           | product/work boundary                       | points to one source repository identity    |
| `Agency`            | 会社が持つ契約枠（派遣元）。費用の集約先    | employmentが参照する。人としては存在しない  |
| `EmployeeProfile`   | provider-neutral agent persona/capabilities | has employments; not a live SDK session     |
| `Employment`        | company-scoped assignment and budget policy | references employee, company, and agency    |
| `WorkItem`          | desired, reviewable unit of work            | belongs to project; spawns runs             |
| `Run`               | one durable execution attempt               | owns events, attempts, artifacts            |
| `ApprovalRequest`   | authority for one exact side effect         | binds fingerprint, actor, expiry, use count |
| `Artifact`          | immutable content-addressed output metadata | traces to run/source/build evidence         |
| `Release`           | selected verified artifact set              | may produce publication plans               |
| `LedgerTransaction` | balanced group of entries                   | immutable; one currency per transaction     |
| `LedgerEntry`       | debit or credit against an account          | cannot exist outside a balanced transaction |

`Agent SDK run`、`Temporal Workflow execution`、`Stripe Customer` は外部参照であり、上記aggregateそのものではありません。

実行可能な正本は `packages/domain/src/state` です。以下の図と食い違う場合、testが失敗します。

## Company, project, employee profile, and employment state machines

これらの状態は [ADR 0006](../decisions/0006-foundation-lifecycle-states.md) で確定しました。

```text
Company:         active <-> suspended
                 active|suspended -> closed

Project:         draft -> active <-> paused
                 draft|active|paused -> archived

EmployeeProfile: draft -> available
                 draft|available -> retired

Agency:          active <-> suspended
                 active | suspended -> ended
Employment:      offered -> active <-> suspended
                 offered -> ended
                 active|suspended -> ended
```

- `suspended`、`paused` は支出と実行だけを止め、データと履歴を保持する可逆状態です。
- `closed`、`archived`、`retired`、`ended` はterminalです。復帰は新しいidentityを作ることで表現します。
- `Project` は `draft` から始めます。source repository identityが決まるまでWorkItemを受け付けません。
- `Agency` は `active` から始めます。誰かに提示されるものではなく、契約した時点で有効だからです（[ADR 0040](../decisions/0040-agency-lifecycle-and-billing.md)）。`billing` は `monthly` か `metered` のどちらかで、定額と従量は費用の意味が違うため自由文にしません。
- `Employment` は `offered` から始めます。予算方針とcapabilityの確定前に支出権限を持たせません。`agencyId` は必須で、誰が払うか決まらない雇用は意味を持ちません。同じ人格でも派遣元が違えば別の雇用で、オフィスでは別の人として立ちます（[ADR 0038](../decisions/0038-personas-agencies-and-employments.md)）。
- これらの状態は認可ではありません。保護されたcommandは毎回サーバー側で認可します。

## Work item state machine

```text
draft -> ready -> running -> verifying -> done
                  │   │          │
                  │   └-> waiting_approval -> running
                  ├----> blocked -> ready
                  ├----> failed
                  └----> cancelled
```

- `draft -> ready`: scope、acceptance criteria、project、budget policyが有効。
- `ready -> running`: authorized runが一つ作成される。同じidempotency keyで二重作成しない。
- `running -> waiting_approval`: workflowが具体的なside-effect planを提示する。
- `waiting_approval -> running`: fingerprint一致、有効、未使用のapprovalをconsumeする。
- `running -> verifying`: agent workが終わり、必須gateが開始する。
- `verifying -> done`: acceptance evidenceが揃う。
- `verifying -> waiting_approval`: gateが具体的な承認を要求する。
- `blocked`: 不足する人間判断または外部条件を明示する。一時的なretry状態に使わない。
- terminal stateからの再開は新しいRunとして記録する。

辺の一覧は次の11本です。図に描かれていない辺（例: `draft -> cancelled`）は存在しません。

```text
draft            -mark_ready->         ready
ready            -start_run->          running
running          -request_approval->   waiting_approval
running          -begin_verification-> verifying
running          -block->              blocked
running          -fail->               failed
running          -cancel->             cancelled
waiting_approval -consume_approval->   running
verifying        -request_approval->   waiting_approval
verifying        -accept->             done
blocked          -unblock->            ready
```

terminal: `done`, `failed`, `cancelled`

## Run state machine

```text
queued -> provisioning -> active -> verifying -> completed
              │            │  │          │
              └-> failed <-┘  ├-> awaiting_approval
                              ├-> cancelled
                              └-> timed_out
```

辺の一覧は次の11本です。`awaiting_approval -> active` は [ADR 0006](../decisions/0006-foundation-lifecycle-states.md) で明示した復帰辺です。承認の解決自体はApprovalRequestの責務であり、この辺は解決後にRunが進むことだけを表します。

```text
queued            -provision->           provisioning
provisioning      -activate->            active
provisioning      -fail->                failed
active            -request_approval->    awaiting_approval
active            -begin_verification->  verifying
active            -fail->                failed
active            -cancel->              cancelled
active            -time_out->            timed_out
awaiting_approval -resume->              active
verifying         -request_approval->    awaiting_approval
verifying         -complete->            completed
```

terminal: `completed`, `failed`, `cancelled`, `timed_out`

`provisioning` から出られるのは `active` と `failed` だけです。sandboxが起動していないRunには、承認、検証、取り消しの対象がありません。

terminal Runは同じidentityで再開しません。新しい試行は新しい `runId` と1増えた `attempt` を持ちます。`completed` は再試行しません。その副作用は既に存在します。

Run stateはevent projectionとして更新できますが、`Run`の永続recordが正本です。animation stateを逆流させません。

## Approval state machine

```text
requested -> approved -> consumed
     ├------> rejected
     ├------> expired
     └------> revoked
```

Approvalは包括的な「今後許可」ではありません。少なくとも次へ束縛します。

- `companyId`, `projectId`, `runId`
- operation kind and target
- canonical arguments fingerprint
- artifact/input digest when relevant
- maximum monetary cost and currency when relevant
- requester, approver, requested/expiry timestamp
- maximum uses, normally one

変更された引数やartifactには新しいapprovalが必要です。

## Money rules

- Amountは `{ minor: bigint, currency: ISO-4217-code }` 相当で表現する。
- 異なるcurrencyを同一transactionで相殺しない。
- debit合計とcredit合計が一致しないtransactionを保存しない。
- balanceはentriesから導出する。balance列は持たない。
- 既存entryを更新・削除せず、訂正transactionを追加する。
- `available`, `pending`, `reserved`, `withdrawable` を同じ概念として扱わない。

### Chart of accounts

勘定は role 単体ではなく **company × role × currency の組**です。残高はその組に対して導出します。決定は
[ADR 0043](../decisions/0043-ledger-chart-of-accounts.md)。

| role                   | kind      | 意味                                                  |
| ---------------------- | --------- | ----------------------------------------------------- |
| `credits_available`    | asset     | いま使える                                            |
| `credits_reserved`     | asset     | 承認が run に約束済み。使えないが、まだ払ってもいない |
| `credits_pending`      | asset     | 着金したが、まだ使えない                              |
| `credits_withdrawable` | asset     | 引き出せる分。資産の全部ではない                      |
| `platform_liability`   | liability | top-up の相手側                                       |
| `provider_expense`     | expense   | provider に払った分                                   |
| `platform_revenue`     | revenue   | 会社が稼いだ分                                        |
| `opening_balance`      | equity    | 会社の開始位置                                        |

asset と expense は debit 側で増え、liability・equity・revenue は credit 側で増えます。

### 動き

`opening` / `top_up_pending` / `top_up_cleared` / `reserve` / `release` / `charge` / `earn` /
`settle` / `reversal` の9種類だけで、それぞれ entry はちょうど2本です。

**`charge` は `credits_reserved` から引きます。** `credits_available` からではありません。承認が既に
その分を脇へ寄せているので、承認額を超えた課金が構造的にできません（`INV-010`）。

金額は常に正で、向きは `side` が持ちます。負の金額は使いません — 1つの動きに2通りの書き方があると、
合計が合わなくなるのはそこからです。

### 訂正

posted な transaction を変える経路はありません。訂正は `reverses` で元を指す2つ目の transaction で、
side だけ反転し金額は同じです。1つの transaction を逆仕訳できるのは1回だけです。

規則は2箇所で守られます。`validateTransaction` が pure に検査し、PostgreSQL が commit 時に deferred
CONSTRAINT TRIGGER でもう一度検査します。append-only も trigger です。

## Knowledge rules

- Mind Atlas nodeの階層identityはrelational keyと`ltree`で表現する。
- JSONB payloadにはschema versionを付ける。
- embeddingは検索candidateの補助であり、ownership、authorization、approval、ledger判断には使わない。
- 外部Mind Atlas接続はcapability discoveryを経たMCP Adapterから行う。
