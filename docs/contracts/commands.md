# Command contract v1

Commandは「これを行いたい」という意図です。[Runtime event](runtime-events.md)は「これが起きた」という確定した事実です。命名も型も混ぜません。`work_item.start` はcommand、`run.completed` はeventです。

Commandの結果は、意図が受理されたかどうかだけを表します。作業の成否ではありません。`work_item.start` はrunが永続化された時点で返り、その後に起きることはすべてruntime eventとして届きます（INV-003）。

## Where this contract lives

正本は `packages/contracts/src/commands/` のTypeBox schemaです。`contracts/commands/v1/` のJSON Schemaとexampleはそこから生成した公開形で、TypeScriptの静的型も同じschemaから導出します。手で編集せず、source schemaを変更して `pnpm run contracts:generate` を実行します。

| Artifact             | Path                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------- |
| Envelope JSON Schema | [command-envelope.schema.json](../../contracts/commands/v1/command-envelope.schema.json) |
| Result JSON Schema   | [command-result.schema.json](../../contracts/commands/v1/command-result.schema.json)     |
| Payload JSON Schema  | [payloads/](../../contracts/commands/v1/payloads/)（command typeごとに1件）              |
| Synthetic example    | [examples/](../../contracts/commands/v1/examples/)                                       |

## Envelope

| Field            | Meaning                                            |
| ---------------- | -------------------------------------------------- |
| `schemaVersion`  | envelope major version; v1では`1`                  |
| `commandId`      | この要求1件のunique ID                             |
| `commandType`    | namespaced intent such as `work_item.start`        |
| `companyId`      | tenant境界。以降のすべてのqueryがこれでscopeされる |
| `projectId`      | project境界                                        |
| `requestedAt`    | client側のUTC時刻                                  |
| `correlationId`  | この意図が生むevent・artifactすべてとの相関        |
| `idempotencyKey` | 再送identity。同じkeyは同じ意図（INV-006）         |
| `actor`          | `human` / `agent` / `system` と、そのopaque ID     |
| `payload`        | command typeごとに別schemaで検証されるobject       |

`commandId` と `idempotencyKey` は別物です。再送は通常 `commandId` を新しく作り直しますが、`idempotencyKey` は保ちます。keyが一致する2つ目の要求は、2つ目のrun、2つ目のsandbox、2重の課金を作ってはいけません。

`actor` は「誰だと主張しているか」であって、認証の結果ではありません。Control Planeは毎回、認証済みprincipalに対してサーバー側で認可します（INV-019）。request bodyのfieldが認可判断になることはありません。

Envelope validation alone does not validate a payload. envelopeとpayloadのどちらも `additionalProperties: false` です。

## Initial work item command vocabulary

各commandは [domain model](../domain/model.md) のwork item状態機械のうち、人が起点になる辺に1対1で対応します。

| Command                | Edge                   | Payload                    |
| ---------------------- | ---------------------- | -------------------------- |
| `work_item.create`     | （新規作成、`draft`）  | `workItemId`, `title`      |
| `work_item.mark_ready` | `draft -> ready`       | `workItemId`               |
| `work_item.start`      | `ready -> running`     | `workItemId`               |
| `work_item.accept`     | `verifying -> done`    | `workItemId`               |
| `work_item.unblock`    | `blocked -> ready`     | `workItemId`               |
| `work_item.cancel`     | `running -> cancelled` | `workItemId`, `reasonCode` |

`block`、`fail`、`request_approval`、`consume_approval`、`begin_verification` はcommandにしていません。これらはworkflowが観測した事実から決める辺であり、commandとして開けば、clientがControl Planeの検証していない状態を主張できてしまいます。

Control Planeが所有するidentityはclientから受け取りません。commandは `runId`、`attempt`、記録時刻を運びません。run identityはenvelopeのidempotency keyのもとでサーバー側が作ります。

## Result

Resultは3つのoutcomeのいずれかです。

| Outcome     | Meaning                                                 |
| ----------- | ------------------------------------------------------- |
| `accepted`  | 意図を新しく記録した                                    |
| `duplicate` | 同じidempotency keyが既にあり、新しくは何も作らなかった |
| `rejected`  | 拒否した。何も記録していない                            |

`accepted` と `duplicate` は同じidentity（`aggregateType`、`aggregateId`、`sequence`）を返します。再送したclientが、最初の試行が作ったrunをそのまま追えるようにするためです。`duplicate` を失敗として扱って再々送するのは、この設計が防いでいる唯一のbugです。

受理と拒否は2つのnullable fieldではなく1つのunionです。nullable 2本だと「acceptedなのにerrorがある」「rejectedなのにidentityがある」が表現可能になり、schemaではそれを禁止できません。unionにすると、wire上でも導出した型でも、その組み合わせが存在できません。

## Errors

失敗情報には2種類あり、同じ型にしません。

- **公開error**（`contracts/commands/v1/command-result.schema.json` の中）: clientが分岐できる安定code、Control Planeが書いたmessage、問題のあるfieldを指すJSON pointer、operatorが内部診断を引くための `incidentId`。
- **内部診断**: `InternalCommandDiagnostic`。JSON Schemaはありません。wire形式を持たないからです。provider message、例外、拒否された値はここに置きます。

`toPublicCommandError` は内部診断から公開errorへ射影します。fieldを列挙して新しいobjectを作るのであって、複製してから秘密のkeyを消すのではありません。「spreadしてから消す」形の隠蔽は、後から誰かが足したfieldを毎回漏らします。列挙型は、書かれていないfieldが構造上現れません。

公開codeは次の11種です。これらは契約の一部で、追加は後方互換、意味の変更は破壊的変更です。

```text
INVALID_COMMAND            UNSUPPORTED_SCHEMA_VERSION  UNKNOWN_COMMAND_TYPE
INVALID_PAYLOAD            IDEMPOTENCY_KEY_CONFLICT    NOT_AUTHORIZED
NOT_FOUND                  ILLEGAL_STATE_TRANSITION    APPROVAL_REQUIRED
LIMIT_EXCEEDED             INTERNAL_ERROR
```

`NOT_AUTHORIZED` は「membershipがない」と「capabilityが違う」を区別しません。その違いはoperatorには意味がありますが、呼び出し側の次の行動は変わらず、wireで明かすことは攻撃者への探索手段になります。

## Decoding

`decodeCommand` は例外を投げず、`command` か `invalid` を返します。eventと違い、未知のcommandに安全な中立表示はありません。理解できない要求が何を意味したかは、下流の誰も決められないためです。

- `schemaVersion` はenvelopeより先に読みます。
- 拒否した値、field名、validatorのmessageは公開errorに入りません。`paths` はschema側のJSON pointerで、fieldを指すだけです（INV-016）。
- `parseCommand` と `parseCommandResult` は、無効なcommandが外部入力ではなく自systemのbugである場面のために投げます。
