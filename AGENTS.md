# OpenCEO repository contract

## 1. Authority and scope

このファイルはリポジトリ全体に適用される、人間と開発エージェントの作業契約です。ユーザーの直接指示、および将来追加される、より深いディレクトリの `AGENTS.md` が優先します。

- 明示的な許可がない限り、作業範囲はこのリポジトリ内だけです。
- このリポジトリは公開されています（`AGPL-3.0-only`、[ADR 0151](docs/decisions/0151-a-public-repository.md)）。`main` にコミットしたものは公開されます。人の PC のアカウント名・PC の名前・私的なネットワークのアドレス・メールアドレス、勤務先や顧客のデータ、実在の画面や記録を、コード・文書・fixture・コミットメッセージへ入れません。例は置き換えた名前で書きます。
- ある会社の業務の手順・データ・タスクは、その会社の非公開のリポジトリに置きます。ここに入るのは、だれの会社でも使える仕組みだけです。
- 隣接する `openceo-publisher`、Mind Atlas、ゲーム各プロジェクトは別システムです。参照・変更・統合を暗黙に行いません。
- dirty worktreeにある既存変更はユーザーの作業です。無関係な変更を破棄、整形、移動、コミットしません。
- 開発エージェント（Codex、Claude など）は、それぞれ自分の作業フォルダ（git worktree）で作業します。`corepack pnpm run worktree new <agent> <task>` で `../OpenCEO-worktrees/<agent>-<task>` と branch `<agent>/<task>` ができ、パッケージはそこに入れます（ほかの checkout の `node_modules` にリンクしません）。ユーザーが同じフォルダでの作業を指示したときは、それに従います（ADR 0096）。
- 1件のタスクが終わるごとにコミットします。未コミットのまま、次のタスクや別のエージェントへ渡しません。片付けは `corepack pnpm run worktree done <agent> <task>` で、未コミットの変更があると断ります。
- 終える前に `gate` を通してコミットします。通らないまま止めるとき（利用枠、時間切れ、検査の失敗）は、メッセージを `wip:` で始めて途中としてコミットし、どこまでやったかと残りを本文に書きます。OpenCEO の社員が利用枠などで止まったときは、その社員が書いていた専用の作業フォルダを OpenCEO が `wip:` でコミットし、チームのリーダーに引き継ぎを知らせます（ADR 0153）。
- `main` へまとめるのは、プロジェクトのチームのリーダー（または、リーダーが回した社員）です。毎日、終わったブランチを `main` に入れ、全体の `gate` を通します。`wip:` のブランチは入れません（ADR 0153）。
- `.git` に書けない実行環境（Codex の workspace-write の sandbox など）では、worktree もコミットも作れません。共有の作業フォルダで代わりに作業せず、何も変えずに止まって、書き込みの許可が要ることを報告します。
- 不明な仕様、URL、料金、法的要件、実測値、実装状態を推測で埋めません。`unknown`、未確認、未実装として扱います。
- 文書に書かれた目標技術と、現在インストール済み・実装済みの技術を区別します。

## 2. Start-of-task protocol

作業開始時は順番を変えず、次を行います。

1. 現在ディレクトリと `git status --short --branch` を確認する。
2. この `AGENTS.md` と `README.md` を読む。
3. `corepack pnpm run task:next` で依存解決済みタスクを確認する。
4. 対象タスクの `docs_to_read` と、変更対象に関係するADR・契約・テストを読む。
5. 原則としてバックログの1タスクだけを選び、対象外を明記する。
6. 実装前に、成功条件、失敗条件、変更予定ファイルを短く整理する。

ユーザーが特定の変更を直接依頼した場合は、その依頼がバックログより優先します。ただし、完了時にバックログと文書を実装実態へ合わせます。

## 3. Sources of truth

矛盾した場合の優先順位は次の通りです。

1. ユーザーの現在の指示
2. このファイルと、対象ディレクトリのより具体的な `AGENTS.md`
3. Accepted ADR
4. バージョン化されたSchemaと実行可能テスト
5. `tasks/backlog.json`
6. その他の説明文書、コメント、例

実装と文書が食い違う場合、どちらかを黙って正とみなしません。テストで現在動作を確認し、意図が変わるなら同じ変更でADRまたは仕様を更新します。

## 4. Product invariants

次は、通常の実装タスクで変更してはいけない中核制約です。変更にはユーザー判断とADRが必要です。

1. **Control Planeと表示を分離する。** Phaserのオフィスは状態の投影であり、権限・残高・タスク状態の正本ではありません。
2. **実イベントだけを表示する。** `file.write`、`command.execute`、`build.started` など、検証済みバックエンドイベントからアニメーションを導出します。LLMの自己申告で作業状態を作りません。
3. **長時間処理をHTTP内に閉じ込めない。** 再試行、タイムアウト、キャンセル、承認待ちはTemporal Workflowの責務です。Workflow内でnetwork、DB、system clock、乱数、filesystemへ直接触れず、副作用は冪等なActivityへ置きます。
4. **ドメインを外部製品から独立させる。** 公式Agent SDK、MCP、Daytona、GitHub、Stripe、Cloudflare等はportの外側のAdapterです。`packages/domain` からSDKをimportしません。
5. **Sandboxをrun単位で隔離する。** プロジェクト、リポジトリ、資格情報、ネットワーク方針、成果物の境界を明示し、別runの状態を暗黙に再利用しません。
6. **サーバー側で毎回認可する。** UIの表示制御は認可ではありません。AI実行、課金、出金、公開、Git操作の各要求をサーバーで検証します。
7. **外部副作用は計画と承認に束縛する。** 公開、送信、課金、返金、出金、権限変更、削除は、具体的対象と入力fingerprintを含む期限付き承認なしに実行しません。
8. **経済台帳は複式・追記型にする。** 金額は整数の最小通貨単位で持ち、残高の直接更新や浮動小数点計算を禁止します。Stripeの記録と内部台帳を同一視しません。
9. **生成物とControl Planeを分ける。** 顧客プロジェクトはプロジェクト別Gitリポジトリを正本とし、このリポジトリへ生成ゲームを直接混在させません。GitHub Appの短命tokenとbranch/commit/PRを通常経路にします。
10. **ローカル版の経済圏を分離する。** Tauri版はクラウド版の出金可能残高、秘密鍵、承認を共有しません。
11. **秘密情報を保存・表示しない。** `.env.example` は変数名だけです。token、cookie、秘密鍵、接続文字列をGit、ログ、fixture、チャットへ入れません。
12. **通常テストをオフラインにする。** provider・モデル・ブラウザ・課金・クラウドを必要とせず、fake/recording adapterで決定的に検証します。
13. **イベント契約をバージョン化する。** 配信はat-least-onceとし、event ID、aggregate sequence、schema versionを持たせます。破壊的変更は新しいversionと移行方針を必要とします。consumerは重複排除・再開でき、未知イベントはUIで安全なfallback表示にします。
14. **現行情報は実装時に再確認する。** SDK、API、価格、規約、フレームワーク版は変化します。外部Adapterや依存を導入するタスクでは公式一次情報を確認し、確認日をADRへ記録します。
15. **状態更新とイベントをatomicにする。** PostgreSQLのbusiness updateとoutbox insertを同じtransactionに含め、片方だけが成功する経路を作りません。
16. **成果物へprovenanceを付ける。** source commit、workflow/run、sandbox image、build log、test result、content digestをrelease candidateから追跡可能にします。
17. **telemetryをデータ搬出口にしない。** commandからartifactまで相関IDを維持しつつ、secret、個人情報、source全文、prompt全文は既定でexportしません。

## 5. Architecture boundaries

計画上の依存方向は次です。

```text
apps -> application services -> domain
adapters -> domain ports
workflows -> application services + domain ports
UI projection -> versioned event contracts
domain -X-> framework/provider SDK/database/web UI
```

- `apps/web`: 操作UI、Mind Atlasビュー、Phaser projection。業務決定を持たない。
- `apps/api`: HTTP/WebSocket境界、認証、入力検証。長時間処理を直接実行しない。
- `apps/worker`: Workflow/Activityの配線。provider固有ルールをdomainへ漏らさない。
- `packages/domain`: entity、value object、policy、port。純粋で決定的にする。
- `packages/contracts`: API/event/workflowのversioned contract。実装詳細を含めない。
- `packages/database`: Drizzle schema、repository adapter、migration。domain modelそのものにしない。
- `packages/integrations`: 外部SDK/MCP/Sandbox/Git/決済/公開先adapter。network境界を集約する。
- `packages/observability`: trace、metric、redaction規則。業務判断を持たない。
- `game-runtime/godot`: 生成ゲームのtemplate、export、headless検査。Control Planeとはartifact契約で接続する。

新しいトップレベル境界や逆向き依存を追加する場合はADRを作成します。

## 6. Coding rules

- TypeScriptはstrictを維持し、境界入力はTypeBox等のruntime schemaで検証します。型assertionで検証を代用しません。
- ID、金額、時刻、状態は文字列やnumberを無造作に使わず、明示的なvalue objectまたはbranded typeを使います。
- 時刻はUTCのISO 8601で保存し、表示時だけlocaleへ変換します。
- commandは意図、eventは確定した過去形として命名します。同じ型に混在させません。
- 再試行される外部操作は、安定したidempotency key、試行記録、結果照合を持ちます。
- 例外を握りつぶしません。ユーザー向けエラーと内部診断を分け、秘密情報をredactします。
- bug fixには失敗を再現するtestを先に、または同じ変更で追加します。
- 依存は必要最小限にし、追加理由、license、メンテナンス状況、既存機能で代替できない理由を記録します。
- WindowsのPowerShellと日本語パスを壊さないよう、path APIを使い、シェル固有の文字列連結に依存しません。
- 生成ファイルを手編集しません。generatorまたはsource schemaを変更します。

## 7. External-action safety

通常の開発タスクで許可されるのはローカルの編集、build、test、fakeによる実行までです。次は、バックログに記載があっても、ユーザーがその具体的操作を承認していなければ実行しません。

- クラウド資源・アカウント・API keyの作成または変更
- 実プロバイダーへのAgent/LLM呼び出し
- GitHubへのpush、PR作成、Appインストール、リポジトリ作成
- 公開、SNS投稿、メール送信、store submission
- Stripeの商品・価格・請求・返金・Connect transfer
- 本番DB migration、データ削除、権限変更

資格情報はsession-only環境変数または承認済みsecret managerから参照します。設定ファイルにはsecretの識別子だけを保存します。

## 8. Task protocol

`tasks/backlog.json` がタスク状態の機械可読な正本です。

- IDは一度発行したら再利用しません。
- 新しいタスク ID と ADR 番号は、書く前に `corepack pnpm run id next CO`、`corepack pnpm run id next ADR` で取り、出た番号だけを使います。全部の作業フォルダとブランチを見て、一か所で振ります（ADR 0153）。
- `pending` から開始し、依存が全て `done` のものだけ着手できます。
- 同時に `in_progress` にするタスクは原則1件です。
- 着手時にstatusを `in_progress` にし、完了時にacceptance criteriaとverificationを満たして `done` にします。
- scope外の改善を見つけたら勝手に混ぜず、新しいpending taskとして記録します。
- 外部情報待ちやユーザー判断待ちは `blocked` とし、`blocked_reason` を具体的に残します。
- タスクの粒度が大きすぎる場合、元タスクを実装せず、依存関係付きの小タスクへ分割します。

## 9. Verification

Foundation段階の必須gate:

```powershell
corepack pnpm run gate
corepack pnpm run task:verify TASK-ID
git status --short --branch
```

`gate` は repository契約、architecture boundary、external I/O、公開してはいけない情報（`check:public`）、生成物の鮮度（`contracts/**` と `fixtures/**`）、Prettier、ESLint、全packageのtypecheck・test・build、golden slice trace（`fixtures/slice/**`）、tooling test、offline vertical slice、Git差分の空白検査を、この順で実行します。golden slice trace はbuild済みのpackageを実行して作るので、buildの後に検査します。そのため、cloneした直後でも先に `build` を実行する必要はありません。依存のinstall以外はオフラインです。Turborepoが使う `pnpm` の実行ファイルは、無ければ `gate` が `node_modules/.corepack-bin` に作ります。詳細は [local setup](docs/development/setup.md) を参照してください。

`check:external-io` は、networkを扱うために存在するlayer（`delivery`、`integrations`）以外のsourceが、socket、別process、workerへ手を伸ばしていないことを検査します。依存が内部で何をするかではなく、自分のcodeが何を呼ぶかを見ます（INV-018）。

`contracts/**` と `fixtures/**` は生成物です。手で編集せず、`packages/contracts` または `packages/testkit` のsourceを変更して `pnpm run contracts:generate` / `pnpm run fixtures:generate` を実行します。`fixtures/slice/**` だけは例外的に「記述」ではなく「実行」から生成されます。offline vertical sliceを実際に走らせた結果で、`pnpm run demo:smoke` が同じ経路を1コマンドで実演します。

新しいworkspace packageを追加するときは、一意な `@openceo/*` 名、`openceo.owner`、`config/architecture-boundaries.json` のlayer所属、実際にimportする依存の宣言をそろえます。どれかが欠けると `check:boundaries` が失敗します。

テストが通ったという事実は、テストが検査した性質だけの証拠です。実プロバイダー接続、UX品質、セキュリティ、収益性まで証明したと表現しません。

## 10. Definition of done

実装タスクは次をすべて満たしたときだけ完了です。

- acceptance criteriaを実装で満たし、計画だけで終えていない。
- 成功、主要な失敗、権限／副作用境界にtestがある。
- schema、contract、ADR、説明文書が実装と一致する。
- 関係するgateが成功し、未実行または失敗した検査を正確に報告した。
- 無関係なユーザー変更を含めていない。
- 新しいsecret、個人情報、生成物、巨大binaryを追跡していない。
- `tasks/backlog.json` のstatusと次タスクが実態に合う。
- 完了報告に変更ファイル、検証結果、残課題、外部副作用の有無を含めた。

## 11. Current phase boundary

このリポジトリには2つのものがあります。毎日使われているのは**会社**（`packages/integrations/company`、`apps/web` のオフィス、`scripts/company.mjs`）で、Mind Atlas のブリッジを通して本物の Codex（`codex app-server`）と Claude Code を動かします（[ADR 0049](docs/decisions/0049-owner-room-and-company-through-mind-atlas.md)、[ADR 0064](docs/decisions/0064-real-work-with-approvals.md)）。会社の現状は [README](README.md) の「いま動くもの」の表を正とします。もう1つは **Control Plane の縦切り**で、会社が移っていく先の設計です。この節の以下の記述（「実接続していません」「fakeのまま」「既知の不足」）は、Control Plane の縦切りについてのものです。

Control Plane の縦切りとして現時点で存在するのは、Foundation文書、検査資産、統一gate、11 package（`@openceo/domain`、`contracts`、`config`、`testkit`、`application`、`workflows`、`agent-runtime`、`sandbox`、`database`、`observability`、`integrations`）と3 app（`apps/api`、`apps/web`、`apps/worker`）、オフラインの縦切り、そしてローカルのPostgreSQLとTemporalを使うdurableな縦切りです。

```text
task command (Fastify boundary)
  -> command service (authorization, idempotency)
  -> Temporal workflow / local deterministic runner
  -> fixture agent inside a fake sandbox
  -> versioned runtime events (PostgreSQL outbox)
  -> resumable project stream
  -> office projection
```

導入済みと表現してよいのは Fastify 5.11.3、Next.js 16.3.0、React 19.2.8、TypeBox 0.34.52、Drizzle ORM 0.45.2、postgres 3.4.9、Temporal TypeScript SDK 1.21.1 です（[ADR 0007](docs/decisions/0007-typebox-contract-source.md)、[ADR 0008](docs/decisions/0008-web-framework-pinning.md)、[ADR 0010](docs/decisions/0010-database-schema-and-migrations.md)、[ADR 0012](docs/decisions/0012-temporal-typescript-adapter.md)）。

**次はどれも実接続していません。公式Agent SDK、GitHub App、Godot、Stripe、Cloudflare。** Daytonaとモデル提供者はadapterだけが存在し、plan-onlyかつ記録再生で、networkへは出ません（[ADR 0034](docs/decisions/0034-daytona-sandbox-adapter.md)、[ADR 0035](docs/decisions/0035-mcp-capability-discovery.md)）。agentとsandboxはfakeのままで、認証は開発用のfake identityです。これらを「接続済み」「本番相当」と表現してはいけません。

Phaserは依存から外しました。オフィスはcanvas 2Dとデータファイルで描きます（[ADR 0036](docs/decisions/0036-office-renderer.md)）。オフィスに立つ1人は雇用で、その顔と名前はモデルの人格から、費用は派遣元から来ます（[ADR 0038](docs/decisions/0038-personas-agencies-and-employments.md)）。ブラウザのstream transportはintegrations層に置きます（[ADR 0039](docs/decisions/0039-browser-stream-transport.md)）。

現時点で残っている既知の不足:

- Control Plane の縦切りには、実プロバイダーの呼び出しが1本もありません（`LLM-001`）。会社は Mind Atlas のブリッジ経由で動かしています。
- 台帳がないため、費用と残高は監査可能な形で記録されていません（`LED-001`）。
- `apps/web` はまだeventを購読せず、初期状態を描画するだけです（`OFF-002`、`OFF-003`）。
- 承認は期限と単回使用を持ちますが、公開・課金・出金の経路自体が未実装です（`PUB-001`、`PAY-001`）。

次の作業は `npm.cmd run task:next` が示す依存解決済みタスクから選びます。
