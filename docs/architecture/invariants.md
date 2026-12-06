# Architecture invariants

この文書は、Accepted ADRの結果を実装時に参照しやすくまとめた現行ルールです。ADRは判断履歴、この文書は現在守るべき制約です。IDはtask、test、reviewで参照します。

| ID        | Invariant                                                                                                                       | Required evidence                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `INV-001` | Phaserはpersist済みruntime eventのprojectionだけを表示し、業務状態を生成しない。                                                | reducer test、UI integration test               |
| `INV-002` | PostgreSQLが永続的な業務状態の正本。Temporal history、browser state、JSONB、vector検索結果は代替しない。                        | repository/integration test                     |
| `INV-003` | 同一transaction内のbusiness updateとoutbox insertで、状態更新とevent発行意図を結合する。                                        | rollback/outbox integration test                |
| `INV-004` | event配信はat-least-once。event ID、aggregate ID、aggregate sequence、schema versionを持ち、consumerは重複排除・再開する。      | duplicate/gap/reconnect test                    |
| `INV-005` | Temporal Workflow codeは決定的にし、network、DB、system clock、乱数、filesystemへ直接触れない。副作用はActivityへ置く。         | replay test、import boundary test               |
| `INV-006` | 再送されるcommand、Activity、webhook、publish処理は安定したidempotency keyと結果照合を持つ。                                    | duplicate execution test                        |
| `INV-007` | provider SDK型をdomain、API contract、UIへ漏らさない。共通portと明示的capabilityでAdapter化する。                               | import boundary test、contract test             |
| `INV-008` | LLM出力とMCP/tool引数は未信頼入力。runtime schemaで検証し、capabilityはdeny-by-defaultで付与する。                              | invalid input/permission test                   |
| `INV-009` | Sandboxはrunごとに隔離し、短命credential、egress policy、resource limit、artifact digest、audit eventを持つ。                   | isolation policy test、adapter conformance test |
| `INV-010` | 強い副作用の承認はoperation、exact arguments、cost ceiling、artifact/input digest、有効期限、actor、単回使用へ束縛する。        | tamper/expiry/replay test                       |
| `INV-011` | 金額は最小通貨単位のinteger。内部台帳は通貨単位で均衡するappend-only複式仕訳で、訂正は反対仕訳にする。                          | property/invariant test                         |
| `INV-012` | Stripeは外部決済・精算の情報源、内部台帳は内部残高の正本。署名検証、重複排除、定期照合を必須にする。                            | webhook/reconciliation test                     |
| `INV-013` | Git操作はGitHub Appの短命installation tokenを使い、agentはbranch/commit/PR経由で作業する。長命PATと通常のmain直書きを禁止する。 | permission/config test                          |
| `INV-014` | 公開artifactはsource commit、workflow/run、sandbox image、build log、test result、content digestへ追跡可能にする。              | provenance verification test                    |
| `INV-015` | Tauri local productは出金可能なcloud残高、credential、approvalを共有・生成・移入できない。                                      | boundary/serialization test                     |
| `INV-016` | trace IDをcommandからartifactまで維持する。telemetryへsecret、個人情報、source全文、prompt全文を既定送信しない。                | redaction test、golden trace                    |
| `INV-017` | 外部API/SDK/規約/価格は実装時に公式一次情報を確認し、exact version、確認日、lockfileまたはADRを残す。`latest`を契約にしない。   | ADR/repository gate                             |
| `INV-018` | 通常のunit/integration/E2E testはnetworkと実credentialなしで再現可能にする。                                                    | no-network gate                                 |
| `INV-019` | authorizationは全てserver-sideでresourceとcapabilityに対して行う。UI非表示は認可として扱わない。                                | denied-path integration test                    |
| `INV-020` | 時刻はUTC ISO 8601、IDはopaque、moneyはcurrency付きinteger、versioned payloadは明示schemaで扱う。                               | value-object/schema test                        |

不変条件を変更するときは、先に新しいADRをAcceptedにし、この表、関係するcontract、migration、test、backlogを同じ変更で更新します。
