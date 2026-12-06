# ADR 0009: Pin the local PostgreSQL and Temporal development services

- Status: Accepted
- Date: 2026-08-11
- Supersedes: none

## Context

M4 は durable core を作ります。PostgreSQL が業務状態の正本になり（INV-002）、Temporal が長時間処理を持ちます（INV-005）。どちらもローカルで動いていなければ、後続タスクの test は書けても検証できません。

一方で、開発用インフラは静かに壊れます。tag は可変で、`pg18` は先月と今月で別物を指します。default port を使うと、既に PostgreSQL を動かしている開発機で他人のデータへ繋ぎます。`down` が volume を消す構成だと、「今日は終わり」と「作業を捨てる」が同じ操作になります。どれも、起きた後にしか気づけない種類の失敗です。

## Decision

ローカルの stack は Docker Compose 1ファイルで、3 service、digest 固定です。2026-08-11 に Docker Hub の registry API で確認しました。

| Image                   | Version      | Digest                                                                    | Primary source                                                                                                                   | Verified   |
| ----------------------- | ------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `pgvector/pgvector`     | `0.8.6-pg18` | `sha256:691673308c99d2161ba298736f3147f1f22d79de2fb7ec93ae9b4afcab870b62` | [hub.docker.com/v2/repositories/pgvector/pgvector](https://hub.docker.com/v2/repositories/pgvector/pgvector/tags/0.8.6-pg18)     | 2026-08-11 |
| `temporalio/auto-setup` | `1.29.7`     | `sha256:f14912b699cf73015ad5c4fc18d522d4b014db90e794039214dfb7c022c2644f` | [hub.docker.com/v2/repositories/temporalio/auto-setup](https://hub.docker.com/v2/repositories/temporalio/auto-setup/tags/1.29.7) | 2026-08-11 |
| `temporalio/ui`         | `2.53.1`     | `sha256:102edb3cc9a549c8408bb5a867be944f6bc3889479770362e4c4c2067a4b8700` | [hub.docker.com/v2/repositories/temporalio/ui](https://hub.docker.com/v2/repositories/temporalio/ui/tags/2.53.1)                 | 2026-08-11 |

根拠:

- PostgreSQL 18 は 2025-09-25 リリース、EOL 2030-11-14。確認日時点で11か月経過した安定版で、支援期間が最も長い major です。
- `pgvector/pgvector` は pgvector の公式イメージで、PostgreSQL 公式イメージの上に構築されています。`ltree` は公式イメージが既に導入している contrib に含まれるため、1つのイメージで両方の拡張が揃います。
- `temporalio/auto-setup` は Temporal が公開する開発用イメージで、起動時に schema を作成し namespace を登録します。production 用ではなく、そう使いません。

構成上の判断:

- **tag ではなく digest で固定します。** tag は可変な pointer で、1週間後に pull した機械は、このリポジトリが試験した対象を動かしていません（INV-017）。読める tag は digest の隣に残し、人が版を判別できるようにします。
- **port は default を使いません。** PostgreSQL は `127.0.0.1:55432`、Temporal は `127.0.0.1:57233`、UI は `127.0.0.1:58080` です。`5432` を bind するのは、既に PostgreSQL を動かしている開発機で、他人のデータへ静かに繋ぐ経路です。すべて loopback にだけ bind します。
- **PostgreSQL は1つで、database を分けます。** 業務用 `openceo` と、Temporal が自分で作る `temporal` / `temporal_visibility` です。container 2つで済み、schema を共有しないので取り違えが起きません。
- **credential は固定のローカル専用値で、意図的に Git に入っています。** この機械からしか到達できず、使い捨ての開発データしか持たない container を守るだけの値です。本番の credential はこのファイルに存在しません（INV-011）。「production 相当の credential を用意しなくても動く」ことが受入条件です。
- **`down` は volume を消しません。** 消すのは `reset` だけで、`--yes` を要求し、対象がこの project 所有の volume 名の allowlist に一致しない限り拒否します。prefix 一致では足りません。`openceo-dev_anything` を受け入れてしまい、"anything" こそが間違いの形だからです。
- **readiness は process 起動と区別します。** `pg_isready` は「接続を受け付ける」しか言いません。database が使えるか、拡張が入っているかは別の問いです。初期化 script は空の data directory でしか走らないため、そのファイルより前に作られた volume は process 検査を全部通過したうえで使えません。`infra:doctor` は query を1本投げ、`pg_extension` を実際に読みます。

## Consequences

- 初回の `infra:up` は image を download します。以降は offline です。通常の unit/integration test は引き続きこの stack を必要としません（INV-018）。DB-001 以降の integration test だけが必要とします。
- Docker Desktop、または `docker` と `docker compose` を提供する互換 runtime が必要です。`infra:*` は daemon が応答しない場合に、compose の生 error ではなく「CLI はあるが daemon が応答していない」と切り分けて報告します。
- version を上げるときは、この表と確認日を同じ変更で更新します。digest を書き換えずに tag だけ変えることはできません。
- Temporal の readiness 検査は container 内の CLI で行います。host に `temporal` を入れる必要はありません。image にどちらの CLI もない場合、doctor は pass ではなく unknown を報告します。実行できなかった検査は成功していません。

## Alternatives considered

- **Temporal CLI の `temporal server start-dev` を使う。** container が不要で軽い一方、persistence が既定で in-memory または SQLite になり、M4 の主題である「再起動を跨いで durable」を検査できません。TMP-001 と E2E-002 が確かめたいのはまさにそこです。
- **Temporal 用に別の PostgreSQL container を立てる。** 公式 compose の構成ですが、ローカルでは container が1つ増えるだけで、分離の利益は database 分割で足ります。
- **tag だけで固定する。** INV-017 が要求する再現性を満たしません。
- **default port を使う。** 慣れた番号で繋げますが、既存のローカル PostgreSQL を持つ開発機で事故が起きる形です。

## Verification

- `pnpm run infra:up` が stack を起動し、readiness が満たされるまで待ってから報告します。
- `pnpm run infra:doctor` が、process 起動・query 応答・拡張の存在・Temporal cluster health を個別に報告します。修復はしません。
- `pnpm run infra:down` が停止し、volume を残します。
- `pnpm run infra:reset` は `--yes` なしでは何も消さず、project 名前空間外の対象を拒否します。
- `tests/infra-config.test.mjs`（`gate` に含まれる）が、container runtime なしで digest 固定、loopback bind、default port 不使用、reset の allowlist、`down` が volume を消さないことを検査します。
