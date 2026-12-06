# Runtime event contract v1

Runtime eventは、既に発生した事実をControl Planeからprojection consumerへ伝えます。commandやLLMの意図をeventとして扱いません。

## Where this contract lives

正本は `packages/contracts/src/events/` のTypeBox schemaです。`contracts/events/v1/` のJSON Schemaとexampleはそこから生成した公開形で、TypeScriptの静的型も同じschemaから導出します。手で編集せず、source schemaを変更して `pnpm run contracts:generate` を実行します。`pnpm run fixtures:check` はcommit済みfileが1byteでも異なれば失敗します。

| Artifact             | Path                                                                             |
| -------------------- | -------------------------------------------------------------------------------- |
| Envelope JSON Schema | [runtime-event.schema.json](../../contracts/events/v1/runtime-event.schema.json) |
| Payload JSON Schema  | [payloads/](../../contracts/events/v1/payloads/)（event typeごとに1件）          |
| Synthetic example    | [examples/](../../contracts/events/v1/examples/)（event typeごとに1件）          |

## Envelope

| Field                           | Meaning                                                |
| ------------------------------- | ------------------------------------------------------ |
| `schemaVersion`                 | envelope major version; v1では`1`                      |
| `eventId`                       | globally unique opaque ID; duplicate detection key     |
| `eventType`                     | namespaced fact such as `file.written`                 |
| `aggregateType` / `aggregateId` | ordered stream identity                                |
| `sequence`                      | strictly increasing positive integer per aggregate     |
| `occurredAt`                    | source fact time in UTC                                |
| `recordedAt`                    | Control Plane persistence time in UTC                  |
| `correlationId`                 | end-to-end command/run correlation                     |
| `causationId`                   | command/event/activity that directly caused this event |
| `traceId`                       | observability trace correlation; no secret content     |
| `source`                        | bounded producer identity                              |
| `employmentId`                  | 任意。その作業を行ったemploymentのID                   |
| `visibility`                    | `internal` or sanitized `user` projection eligibility  |
| `payload`                       | event-type-specific, versioned and validated object    |

### employmentId

`employmentId` は「誰の作業か」を表します。`source` が「どのシステムが出したか」であるのに対し、こちらは**帰属先**です。employmentは1つのモデル人格が1つの派遣元を通して働いている単位なので（[ADR 0038](../decisions/0038-personas-agencies-and-employments.md)）、このID1つで「誰か」と「誰が払うか」の両方が引けます。モデル名も契約名もeventには載せません。

**任意であり、任意のままにします。** 理由は2つあります。

- この項目が存在する前に記録されたeventも、依然として正当なv1 eventです。無い場合はversionの違いであってerrorではありません（`INV-013`）。
- Control Plane自身の出来事のように、帰属先を持たないeventがあります。

消費側は、無い場合を「誰の名前も付いていない作業」として扱い、推測で補完しません。同じモデルを2つの派遣元から雇うと、人格は同じでもemploymentは別なので、**このIDでしか区別できません**。

Envelope validation alone does not validate an event payload. `payload` は envelope schema上では単なるobjectで、`eventType` に登録された payload schema で別途検証します。envelopeとpayloadのどちらも `additionalProperties: false` です。

## Initial event vocabulary

| Event                | Meaning                                        | Possible office projection |
| -------------------- | ---------------------------------------------- | -------------------------- |
| `context.read`       | a registered context resource was read         | bookshelf / reading        |
| `file.written`       | sandbox file content changed                   | typing at desk             |
| `command.started`    | a sandbox command began                        | terminal active            |
| `command.completed`  | command ended with captured result             | terminal result            |
| `build.started`      | verified build operation began                 | move to build station      |
| `build.completed`    | build finished with evidence                   | success/failure effect     |
| `approval.requested` | workflow is paused for exact approval          | question indicator         |
| `approval.resolved`  | request was approved/rejected/expired          | resume/stop indicator      |
| `artifact.produced`  | immutable artifact metadata was recorded       | carry artifact             |
| `release.published`  | a provider confirmed publication               | report to owner            |
| `run.completed`      | run reached terminal success                   | return to idle             |
| `run.failed`         | run reached terminal failure                   | visible error state        |
| `agent.activity`     | kind of work an observed agent is doing        | pose matching the activity |
| `agent.observed`     | a step an observed agent took                  | walk to the tool's place   |
| `agent.stepped`      | the same step, with a path named in any script | walk to the tool's place   |

The vocabulary uses facts: `file.written`, not `file.write`; `command.started`, not `command.execute`. Requested actions belong to the [command contract](commands.md).

`agent.activity` is the one entry that is not evidence. It is what an integration can honestly report about a run it watches but does not execute — the kind of work in progress and, when there is one, a tool's name — and it carries no prompt, answer, command line, or output ([ADR 0044](../decisions/0044-mind-atlas-read-only-overlay.md)). A consumer may draw it; nothing may treat it as proof that work happened.

`agent.observed` is the same kind of report, one step at a time, with enough to place the agent in the room: the tool's registered name, the MCP server or plugin it belongs to, a path relative to the run's own workspace, and — only while thinking — the heading of the thought cut to forty characters on one line ([ADR 0051](../decisions/0051-employees-go-where-their-tools-are.md)). It was added as a new type rather than as fields on `agent.activity`, whose payload is closed. Arguments, command lines, output, answers and prompts never travel with it.

`agent.stepped` is `agent.observed` with a wider `path`: a `WorkspacePath`, which allows Japanese and other scripts and spaces inside a name, and still refuses absolute paths, `..`, control and bidirectional or zero-width formatting characters, and `:*?"<>|` ([ADR 0055](../decisions/0055-japanese-file-names-reach-their-shelf.md)). It is a new type because a consumer validating `agent.observed` with its published schema would refuse such a path. The company server now sends `agent.stepped`; consumers read `agent.observed` the same way.

## Delivery and ordering

- Delivery is at-least-once.
- Consumer stores the highest contiguous `sequence` per aggregate and a bounded set of `eventId` values.
- Duplicate `eventId` is a no-op.
- A forward gap triggers replay from persisted event storage; it is not silently skipped.
- An event with unsupported `schemaVersion` or unknown `eventType` is retained for diagnosis and rendered as a neutral unknown activity. It must not crash the office.
- `occurredAt` may arrive out of order; reduction order is aggregate `sequence`.
- WebSocket reconnect resumes from a sequence/cursor. A socket session is not the event store.

## Project-scoped stream adapter

The local API exposes an equivalent NDJSON transport at `GET /v1/events`.
The caller must provide `companyId`, `projectId`, `aggregateType`,
`aggregateId`, and a stable `consumerId` query value. The server authenticates
the caller and applies the same server-side membership/capability policy as
commands before opening the stream.

Each line is one of:

- `{"kind":"event","event":<RuntimeEventEnvelope>}`
- `{"kind":"gap","cursor":<number>,"expectedSequence":<number>}`
- `{"kind":"heartbeat","cursor":<number>}`
- `{"kind":"closed","reason":"client"|"backpressure"|"replay_failed"}`

The application adapter owns the durable consumer cursor and bounded pending
queue. A slow client is disconnected with `backpressure`; it does not block
outbox publication. `internal` events advance the consumer cursor but are
never serialized into the user stream. Reconnecting with the same scoped
consumer identity replays from the durable cursor.

## Decoding

`decodeRuntimeEvent` は例外を投げず、次の3つのどれかを返します。

| Result               | 意味                                                 | Consumerの動作                   |
| -------------------- | ---------------------------------------------------- | -------------------------------- |
| `event`              | envelopeとpayloadの両方がv1に一致した                | event typeごとに投影する         |
| `unknown_event_type` | envelopeは有効だが、このbuildにpayload schemaがない  | envelope fieldだけで中立表示する |
| `invalid`            | object以外、未対応version、envelope違反、payload違反 | 投影せず診断へ回す               |

`schemaVersion` はenvelopeより先に読みます。v2のeventに対して「一致しなかったv1 field一覧」を報告すると、存在しないproducer bugを探させることになるためです。

診断は `reason` と、schema側のJSON pointerである `paths` だけを持ちます。拒否された値、field名、validatorのmessageは含めません。拒否したeventは混乱したproducerか敵対的なproducerから来た可能性があり、拒否の目的はその内容を伝播させないことだからです（INV-016）。呼び出し側が続行できない場面では `parseRuntimeEvent` が `INVALID_RUNTIME_EVENT` または `UNSUPPORTED_SCHEMA_VERSION` を投げます。

## Privacy

Payloads contain references and redacted summaries, not secret values, full source files, raw prompts, access tokens, or unbounded command output. Detailed logs remain access-controlled artifacts with separate retention policy.

## Example

See [file-written.json](../../contracts/events/v1/examples/file-written.json). It is synthetic contract data, not evidence of an actual agent run.
