# Glossary

同じ言葉をUI、domain、workflow、AI providerで別の意味に使わないための共通語彙です。

| Term                 | Meaning                                                                | Not the same as                                  |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| Company              | tenant、membership、budget、ledgerの境界                               | 法人格が確認済みという主張                       |
| Project              | 一つの製品目的とsource repositoryの境界                                | OpenCEO本体monorepo                              |
| EmployeeProfile      | 能力、役割、表示personaのprovider-neutral定義                          | SDK session、model instance、人間の雇用契約      |
| Employment           | CompanyがEmployeeProfileを利用する割当・policy                         | 一回のRun                                        |
| WorkItem             | ユーザー価値とacceptance criteriaを持つ業務単位                        | `tasks/backlog.json` の開発タスク、Temporal Task |
| Development task     | このリポジトリを作るためのバックログ項目                               | プロダクト内のWorkItem                           |
| Run                  | WorkItemを実行する一回のdurable attempt                                | Workflow definition、agent persona               |
| Command              | actorが求める、未確定の意図                                            | 発生済みEvent                                    |
| Domain event         | Control Planeで確定・persistされた業務上の事実                         | WebSocket messageそのもの                        |
| Tool event           | Agent/Sandboxの実tool activityから検証・変換された事実                 | LLMの自然言語status                              |
| Runtime event        | UIや他consumerへ投影できるversioned event envelope                     | 永続entity全体                                   |
| Projection           | Event列から再構築できる読み取り／表示状態                              | 業務状態の正本                                   |
| Workflow             | retry、timeout、cancel、approval waitを調整するdurable orchestration   | business ledger、HTTP handler                    |
| Activity             | Workflowから呼ぶ、I/Oを含み得るretry可能な処理                         | Phaser animation                                 |
| Agent Runtime        | Provider-neutralなagent run/tool/result境界                            | 特定会社のAgent SDK                              |
| Adapter              | 外部systemを内部portへ変換する境界                                     | provider差異を消す万能interface                  |
| Capability           | Adapter/toolが現在提供可能と検証された、明示的な能力                   | modelが使えると自己申告した能力                  |
| Sandbox              | 一つのRun用に隔離された作業環境                                        | 信頼済みコード領域                               |
| Artifact             | digestとprovenanceを持つimmutableな成果物metadata/body                 | 公開済みRelease                                  |
| Release candidate    | 検証済みArtifactを選んだ公開候補                                       | live公開の承認                                   |
| External action plan | 外部副作用のexact target/input/cost/idempotency/rollbackを固定した計画 | 実行、承認                                       |
| Approval             | 一つのfingerprintへ期限・actor・使用回数付きで与える権限               | 包括的な将来許可                                 |
| Credit               | OpenCEO内で定義された利用可能価値の区分                                | 現金、Stripe残高、withdrawable earnings          |
| Ledger               | append-only複式仕訳から内部残高を導く正本                              | mutable balance列                                |
| Mind Atlas           | knowledge contextを提供する別system                                    | OpenCEOの認可・台帳DB                            |
| Office state         | Runtime Eventから導出された表示状態                                    | AgentやRunのauthoritative state                  |

状態名やwire fieldを追加するときは、既存語との違いを説明できなければ新語を作りません。
