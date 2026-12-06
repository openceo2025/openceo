# ADR 0005: Pin the Node, pnpm, Turborepo, and TypeScript toolchain

- Status: Accepted
- Date: 2026-08-09

## Context

Foundationの検査はNode built-inだけで動いていましたが、`packages` と `apps` を作る前に、再現可能なtoolchainを決める必要があります。`latest` に依存した構成は `INV-017` に反し、開発機ごとに異なる結果を生みます。

この開発機には次の2つのNodeが同時に存在し、PATH順で結果が変わります。

- `C:\Program Files\nodejs\node.exe` — v24.16.0（`corepack` shimが使用）
- `C:\Users\owner\anaconda3\envs\mind-atlas\node.exe` — v25.8.2（PATH先頭）

したがって「今動いているNode」を暗黙の基準にできません。

## Decision

次のexact versionを固定し、2026-08-09に公式一次情報で確認しました。

| 対象       | 固定値    | 一次情報                                                                                                                                                         | 確認日     |
| ---------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Node.js    | `24.19.0` | [nodejs/Release schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json)、[nodejs.org/dist/index.json](https://nodejs.org/dist/index.json) | 2026-08-09 |
| pnpm       | `11.20.0` | [registry.npmjs.org/pnpm/latest](https://registry.npmjs.org/pnpm/latest)                                                                                         | 2026-08-09 |
| Turborepo  | `2.10.9`  | [registry.npmjs.org/turbo/latest](https://registry.npmjs.org/turbo/latest)                                                                                       | 2026-08-09 |
| TypeScript | `6.0.3`   | [registry.npmjs.org/typescript](https://registry.npmjs.org/typescript)                                                                                           | 2026-08-09 |

根拠:

- Node 24（Krypton）は2026-08-09時点で唯一のactive LTS lineです。LTS開始2025-10-28、maintenance開始2026-10-20、EOL 2028-04-30。24系の最新は `24.19.0`（2026-08-03公開）。Node 25と26はcurrentであり、LTSではありません。
- pnpm `11.20.0` は `engines.node` に `>=22.13` を宣言しており、Node 24.19.0と両立します。
- TypeScriptの `latest` は `7.0.2`（2026-07-08公開）ですが、採用しません。`typescript-eslint` は `latest`（8.66.0）でも `canary` でも peer に `typescript: ">=4.8.4 <6.1.0"` を宣言しており、TypeScript 7を公式サポートしていません。`@types/node` のversion tagも `ts6.0` が最新です。したがって「同時にサポートされている」組み合わせの上限は `6.0.3` です。TypeScript 7への移行は `PLAT-004` として別に扱います。

package managerは `package.json` の `packageManager` とcorepackで解決し、global installを前提にしません。`engines.pnpm` でexact pnpm versionを要求します。

依存のinstall lifecycle scriptは既定で実行しません。`pnpm-workspace.yaml` の `onlyBuiltDependencies` を空配列で明示し、必要になった依存だけを個別レビューのうえ追加します。

TypeScriptの相対importは `.ts` 拡張子で書き、`allowImportingTsExtensions` と `rewriteRelativeImportExtensions` で `.js` へemitします。これはNodeのtype strippingが `./x.js` を `x.ts` へ解決しないためです。2026-08-09にNode v25.8.2で実測し、`./add.ts` importは成功、`./add.js` importは `ERR_MODULE_NOT_FOUND` になることを確認しました。この方式なら、testはbuildなしで `node --test` から直接TypeScriptを実行でき、build出力は通常の `.js` になります。

## Consequences

- `.node-version` の `24.19.0` がCIとversion managerの基準になります。開発機のNodeが古い場合、pnpmは `Unsupported engine` を警告します。この警告は抑止せず、Nodeの更新で解消します。
- 一次情報の確認日が古くなった時点で、この表は再確認の対象になります。`latest` は契約にしません。
- TypeScriptは1 major遅れの `6.0.3` に留まります。型検査の速度はTypeScript 7の native compilerより遅くなります。
- `.ts` 拡張子importはNode向け構成に最適化した選択です。将来bundlerを使うapp（Next.js等）を追加する時に、その構成でも解決できることを個別に確認する必要があります。

## Alternatives rejected

- TypeScript `7.0.2` を採用する。type-aware lintと `@types/node` の公式サポート範囲外になるため見送りました。
- Node 25または26を基準にする。LTSではなく、`PLAT-001` の非目標にも該当します。
- Node 22（maintenance LTS、EOL 2027-04-30）に留まる。新規プロジェクトでmaintenance lineを選ぶ理由がありません。
- version rangeで固定する。`INV-017` が要求するexact pinとlockfileを満たしません。
- 相対importを拡張子なし、または `.js` で書く。Nodeのtype strippingが解決できず、testのたびにbuildが必要になります。
