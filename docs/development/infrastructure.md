# Local infrastructure

M4 以降の durable な作業はローカルの PostgreSQL と Temporal を必要とします。version、digest、確認日は [ADR 0009](../decisions/0009-local-infrastructure-pinning.md) にあります。

**通常の unit test はこの stack を必要としません。** `pnpm run gate` は stack が止まっていても通ります。必要になるのは、DB-001 以降が追加する integration test だけです（INV-018）。

## Requirements

Docker Desktop、または `docker` と `docker compose` を提供する互換 runtime。`docker` が PATH にあっても daemon が動いていなければ `infra:*` は起動していない旨を明示して停止します。

## Commands

```powershell
corepack pnpm run infra:up
corepack pnpm run infra:doctor
corepack pnpm run infra:down
corepack pnpm run infra:reset
```

| Command        | 何をするか                                                      |
| -------------- | --------------------------------------------------------------- |
| `infra:up`     | 起動し、実際に使える状態になるまで待ってから報告する            |
| `infra:doctor` | 今どうなっているかを報告する。修復は一切しない                  |
| `infra:down`   | 停止する。volume は残る                                         |
| `infra:reset`  | `--yes` を付けたときだけ、この project 所有の volume を削除する |

初回の `infra:up` は image を download します。以降はofflineで動きます。

## Services and ports

| Service     | Address                  | 用途               |
| ----------- | ------------------------ | ------------------ |
| PostgreSQL  | `127.0.0.1:55432`        | database `openceo` |
| Temporal    | `127.0.0.1:57233`        | gRPC frontend      |
| Temporal UI | `http://127.0.0.1:58080` | workflow の閲覧    |

default port を使いません。`5432` を bind するのは、既に PostgreSQL を動かしている開発機で他人のデータへ静かに繋ぐ経路だからです。すべて loopback にだけ bind するので、他のマシンからは到達できません。

PostgreSQL は1つで、database を3つ持ちます。業務用の `openceo` と、Temporal が起動時に自分で作る `temporal` / `temporal_visibility` です。

## Credentials

user は `openceo`、password は `openceo-local-only` です。この値は意図的に Git に入っています。**この機械からしか到達できず、使い捨ての開発データしか持たない container を守るだけの値だからです。** 本番の credential はこのファイルにも、どのファイルにも存在しません（INV-011）。production 相当の credential を用意しなくてもローカル開発が成立することが、この構成の要件です。

`psql` を host に入れている場合は次で繋げます。入れていなくても `infra:doctor` は container 内から検査するので、開発に支障はありません。

```powershell
psql "host=127.0.0.1 port=55432 user=openceo dbname=openceo"
```

## What readiness means

`infra:doctor` は4つを別々に報告します。process が起動したことと、実際に使えることは別の問いです。

| Check                 | 何を確かめるか                           |
| --------------------- | ---------------------------------------- |
| `compose services`    | 3 service が running か                  |
| `postgres process`    | 接続を受け付けるか（`pg_isready`）       |
| `postgres queries`    | query に答えるか                         |
| `postgres extensions` | `ltree` と `vector` が実際に入っているか |
| `temporal cluster`    | cluster が healthy か                    |

拡張の検査が独立しているのには理由があります。初期化 script は**空の data directory でしか走りません**。そのファイルが存在するより前に作られた volume は、process 検査を全部通過したうえで拡張を持ちません。`postgres extensions` が failed になったら、その volume は古いので `infra:reset` で作り直します。

Temporal の readiness は container 内の CLI で検査します。host に `temporal` を入れる必要はありません。image にどちらの CLI もなかった場合、doctor は pass ではなく `?` を報告します。実行できなかった検査は成功していません。

## Running the local Temporal worker

`apps/worker` は `@openceo/workflows` の plain-data port に対する Temporal
adapter です。既定では provider へ接続せず、決定的な in-memory Activity
fixtureを使います。

```powershell
corepack pnpm run infra:up
corepack pnpm --filter @openceo/worker run build
corepack pnpm --filter @openceo/worker run start
```

通常の `gate` と worker unit test は Temporal service を必要としません。
Docker上の再起動・承認・history replay を明示的に検証するときだけ、次を
実行します。

```powershell
$env:OPENCEO_TEMPORAL_INTEGRATION = "1"
$env:OPENCEO_TEMPORAL_ADDRESS = "127.0.0.1:57233"
corepack pnpm --filter @openceo/worker run test
```

この検証は local fake Activity のみを使い、Temporal Cloud、Agent SDK、
sandbox provider、GitHub、決済、公開先には接続しません。

## Resetting

`infra:down` は volume を消しません。停止と破棄が同じ操作だと、その違いは後からしか分かりません。

```powershell
# 何が消えるかを表示するだけ。何も消さない。
corepack pnpm run infra:reset

# 実際に消す。
corepack pnpm run infra:reset -- --yes
```

reset は対象を allowlist で照合します。`openceo-dev_postgres-data` 以外はすべて拒否します。prefix 一致では足りません。`openceo-dev_anything` を受け入れてしまい、"anything" こそが間違いの形だからです。

## Upgrading an image

1. Docker Hub の registry API で version と digest を確認する。
2. `infra/docker-compose.yml` の tag と digest を両方書き換える。
3. [ADR 0009](../decisions/0009-local-infrastructure-pinning.md) の表と確認日を同じ変更で更新する。
4. `corepack pnpm run infra:reset -- --yes` と `infra:up` で、空の状態から起動できることを確かめる。

`tests/infra-config.test.mjs` が digest なしの tag を拒否するので、手順2を忘れると gate が落ちます。
