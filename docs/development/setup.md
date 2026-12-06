# Local setup

## Requirements

- Windows 11 and PowerShell are the primary supported development environment.
- Git.
- Node.js `24.19.0`, the version recorded in `.node-version`.

## Pinned toolchain

| Tool       | Pinned version | Where it is pinned               |
| ---------- | -------------- | -------------------------------- |
| Node.js    | `24.19.0`      | `.node-version`, `engines.node`  |
| pnpm       | `11.20.0`      | `packageManager`, `engines.pnpm` |
| Turborepo  | `2.10.9`       | root `devDependencies`           |
| TypeScript | `6.0.3`        | root `devDependencies`           |

Runtime依存も同じくexact pinです。

| Package | Pinned    | Used by              |
| ------- | --------- | -------------------- |
| TypeBox | `0.34.52` | `@openceo/contracts` |
| Fastify | `5.11.3`  | `apps/api`           |
| Next.js | `16.3.0`  | `apps/web`           |
| React   | `19.2.8`  | `apps/web`           |
| Phaser  | `4.2.1`   | `apps/web`           |

Version選定の根拠、一次情報、確認日は [ADR 0005](../decisions/0005-toolchain-pinning.md)、[ADR 0007](../decisions/0007-typebox-contract-source.md)、[ADR 0008](../decisions/0008-web-framework-pinning.md) にあります。`latest` を使わず、変更するときはADRと同じ変更でlockfileを更新します。

## Bootstrap

pnpmはcorepack経由で解決します。global installは不要です。

```powershell
node --version
corepack pnpm --version
corepack pnpm install --frozen-lockfile
```

`corepack pnpm <args>` は常に `package.json` の `packageManager` が指すpnpmを使います。

Turborepoは `packageManager` が指すパッケージマネージャーの実行ファイルをPATHから探して各packageのscriptを起動するため、これがないと `gate` の `package typecheck` 以降が `Unable to find package manager binary` で失敗します。`gate` は、`pnpm` の実行ファイルが見つからないとき、リポジトリ内の `node_modules/.corepack-bin` に自分で作り、PATHへ追加します（[ADR 0152](../decisions/0152-a-company-on-a-pc-with-codex-only.md)）。cloneした直後は `install` と `gate` の2つだけで足ります。

手で作るときは、フォルダを先に作ります。corepackは、無いフォルダへは書かずに `ENOENT` で止まります。

```powershell
New-Item -ItemType Directory -Force node_modules/.corepack-bin | Out-Null
corepack enable --install-directory node_modules/.corepack-bin pnpm
```

`pnpm.cmd` をどのディレクトリからでも使いたい場合は、管理者権限のPowerShellで一度だけ次を実行します。`corepack enable pnpm` はNodeのインストール先（例: `C:\Program Files\nodejs`）へ書き込むため、通常の権限では `EPERM` になります。

```powershell
# 管理者権限のPowerShellで一度だけ。任意。
corepack enable pnpm
```

このshimを作らない場合、この文書と `tasks/backlog.json` に出てくる `pnpm.cmd ...` は `corepack pnpm ...` に読み替えてください。

corepackが `Unsupported engine` を警告する場合、実行中のNodeが `.node-version` より古いか、別のNodeがPATH上で優先されています。`Get-Command node -All` で確認し、Node `24.19.0` を使ってください。警告を設定で抑止しません。

## Commands

```powershell
corepack pnpm run gate
corepack pnpm run task:next
corepack pnpm run task:verify PLAT-001
```

`gate` はすべての検査をまとめて実行します。個別に実行する場合は次を使います。

```powershell
corepack pnpm run check:repo
corepack pnpm run check:boundaries
corepack pnpm run check:external-io
corepack pnpm run fixtures:check
corepack pnpm run format:check
corepack pnpm run format
corepack pnpm run lint
corepack pnpm run typecheck
corepack pnpm run test
corepack pnpm run build
corepack pnpm run test:tools
corepack pnpm run test:e2e
```

## Running the offline slice

縦切りを1コマンドで確認できます。networkもdatabaseもworkflow engineもmodelも資格情報も使いません。

```powershell
corepack pnpm run demo:smoke
```

commandがFastify境界を通り、application serviceが認可と重複排除を行い、workflowが決定を出し、fake agentがfake sandboxの中で作業し、versioned runtime eventが発行され、そのeventからofficeが投影されるまでを4シナリオで実演します。

各シナリオの実行結果は [fixtures/slice/v1](../../fixtures/slice/v1/) にgolden traceとしてcommitしてあります。`fixtures:check`（`gate` に含まれる）が、現在の実装が同じbyteを出すことを検査します。生成し直すには次を実行します。

```powershell
corepack pnpm run fixtures:generate
```

API単体を起動する場合は次を使います。loopbackにだけbindします。この構成には認証がないため、他のマシンから到達可能にしてはいけません。

```powershell
$env:OPENCEO_PROFILE = "development"
corepack pnpm --filter @openceo/api run build
corepack pnpm --filter @openceo/api run start
```

`npm.cmd run gate` も同じscriptを実行しますが、依存の解決はpnpmだけがサポート対象です。

npmは `run <script> -- <arg>` の `--` を取り除きますが、pnpmは取り除かずscriptへ渡します。このリポジトリのscriptは先頭の `--` を無視するので、どちらの書き方でも動きます。

## Workspace packages

| Package                  | Layer           | 依存できる先                                        |
| ------------------------ | --------------- | --------------------------------------------------- |
| `@openceo/domain`        | `domain`        | なし。built-in moduleも外部packageもimportしない    |
| `@openceo/contracts`     | `contracts`     | TypeBoxのみ                                         |
| `@openceo/config`        | `configuration` | `domain`、`contracts`。外部packageはimportしない    |
| `@openceo/application`   | `application`   | `domain`、`contracts`、`configuration`              |
| `@openceo/workflows`     | `application`   | 同上。`workflows/` 配下はI/O moduleをimportできない |
| `@openceo/agent-runtime` | `agent_runtime` | `domain`、`contracts`。外部packageはimportしない    |
| `@openceo/sandbox`       | `sandbox`       | `domain`、`contracts`。外部packageはimportしない    |
| `@openceo/testkit`       | `testkit`       | `domain`、`contracts`                               |
| `@openceo/database`      | `database`      | `domain`、`contracts`、`configuration`、DB driver   |
| `apps/api`               | `delivery`      | すべての内側layer。adapterをportへ束ねる合成点      |
| `apps/web`               | `web`           | `domain`、`contracts`。database/providerは拒否      |

layerと許可される依存方向は [config/architecture-boundaries.json](../../config/architecture-boundaries.json) が正本で、`check:boundaries` がTypeScriptのimport解析でこれを強制します。新しいpackageは次を満たす必要があります。

- 一意な `@openceo/*` 名と、`package.json` の `openceo.owner` を1つ持つ。
- 境界定義のいずれか1つのlayerに属する。
- 実際にimportするworkspace packageを `dependencies` か `devDependencies` に宣言する。
- package外への相対importを使わず、`@openceo/*` 名で参照する。

外部SDKを導入するタスクは、確認済みの正確なpackage名を `external_groups` に追加します（`INV-017`）。

データベースのmigrationとscope検証は [database development](database.md) にあります。

## Formatting

Prettierの設定は `package.json` の `prettier` キーにあります。除外は `.gitignore` と [config/prettierignore](../../config/prettierignore) の2つで、後者には生成物だけを書きます。除外パターンはファイル自身のディレクトリ基準で解決されるため、`config/prettierignore` にスラッシュを含むパターンを書いても何にも一致しません。

Markdownは `proseWrap: "preserve"` で再折り返ししません。表の桁揃えとリスト記号だけが正規化されます。

## Offline policy

依存のinstallだけがnetworkを必要とします。`--frozen-lockfile` のinstallが終われば、`gate` を含む通常の検査はofflineで再現できます。依存のinstall lifecycle scriptは `pnpm-workspace.yaml` の `allowBuilds` で既定拒否です。現在許可しているのは、Drizzle KitのTypeScript設定読み込みに必要な `esbuild` だけです。Temporal SDK が持ち込む `@swc/core` と `protobufjs` は、名前を挙げて拒否しています。挙げておかないと、pnpm 11 は新しい clone の install を止めて許可を求め、`pnpm-workspace.yaml` を書き換えます。

`check:external-io` がこれを機械的に守ります。`delivery` と `integrations` 以外のlayerのsourceは、`node:net`／`node:http`／`node:child_process` などをimportできず、`fetch()`、`WebSocket()` なども呼べません。依存が内部で何をするかは対象外です。Fastifyはsocketを開きますが、それはFastifyの仕事で、`delivery` layerはそのために存在します。検査するのは自分のcodeが何を呼ぶかです。

`apps/web` は現在 `web` layerにあり、network capableではありません。UIはfakeのport実装だけを使います。実際のHTTP／WebSocket adapterを追加するタスクが、その範囲をlayerとして明示的に広げます。

## Environment configuration

- `.env.example` lists variable names and descriptions only.
- `.env*` other than `.env.example` is ignored.
- Local credentials remain outside Git and are not printed by validation.
- Each application validates its environment at startup and fails with the variable name, not its value.
- Normal tests must not require an `.env` file.

`@openceo/config` implements this. アプリケーションは起動時に一度だけ `loadConfiguration(process.env)` を呼び、成功した `Configuration` だけを使います。packageは環境を自分で読まないので、testは明示的なオブジェクトを渡すだけで完結します。

| 変数                    | 必須                 | 値                                      |
| ----------------------- | -------------------- | --------------------------------------- |
| `OPENCEO_PROFILE`       | 常に必須             | `test` \| `development` \| `production` |
| `OPENCEO_AUTH_MODE`     | productionでのみ必須 | `fake` \| `real`                        |
| `OPENCEO_AGENT_RUNTIME` | productionでのみ必須 | `fake` \| `live`                        |
| `OPENCEO_SANDBOX`       | productionでのみ必須 | `fake` \| `live`                        |
| `OPENCEO_WORKFLOW`      | productionでのみ必須 | `fake` \| `live`                        |

規則は次のとおりです。

- `test` と `development` の既定値はすべて `fake` です。`INV-018` により通常のtestはoffline・無資格情報で動く必要があるためです。
- `production` では既定値を使わず、全変数を明示し、どれも `fake` にできません。変数の書き忘れでstubが本番へ出ることを防ぎます。
- 空文字と空白だけの値は未設定と同じ扱いです。
- 未知の `OPENCEO_` 変数はエラーです。綴り間違いが既定値のまま通ることを防ぎます。
- 失敗は変数名と期待値だけを報告し、受け取った値を出しません。最初の1件で止めず、すべての問題を1回で報告します。
- 資格情報は `Secret` で包み、`reveal()` を呼ぶまで値が取り出せません。private fieldなので、log、`JSON.stringify`、spread、inspectのいずれからも見えません。

## Local services

PostgreSQL と Temporal のローカル開発 stack は [infrastructure](infrastructure.md) にあります。通常の unit test は必要としません。`gate` は stack が止まっていても通ります。

```powershell
corepack pnpm run infra:up
corepack pnpm run infra:doctor
corepack pnpm run infra:down
```
