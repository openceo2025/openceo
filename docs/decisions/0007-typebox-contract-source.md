# ADR 0007: Make TypeBox the single source of every wire contract

- Status: Accepted
- Date: 2026-08-10
- Supersedes: none

## Context

`INV-013` はイベント契約のversion化を、`INV-006` は境界入力のruntime検証を要求します。契約はTypeScriptの型でも、公開JSON Schemaでも表現できますが、どちらか片方だけでは足りません。

- TypeScriptの型はcompile時に消えます。at-least-once配信のstreamやHTTP境界に届く値を、型だけでは1つも検証できません。
- JSON Schemaだけを持つと、消費側のTypeScript型を人手で書き写すことになります。写しは必ずずれます。ずれた瞬間に、compilerが通す形とvalidatorが通す形が別物になり、どちらが正しいのか誰にも決められなくなります。

`contracts/` のJSON Schemaは、他のruntime、review、将来のserviceが読む公開形です。TypeScript側の都合で消すことはできません。したがって「2つの表現を持ちつつ、片方をもう片方から機械的に導く」以外の選択肢はありません。

FND-001の時点では、`contracts/` のJSON Schemaが手書きで、`packages/contracts` はwire versionの識別子だけを持っていました。この状態では、schemaを書き換えても何も壊れません。

## Decision

TypeBox（`@sinclair/typebox`）のschemaを唯一のsourceとします。

- Schemaは `packages/contracts/src/` にTypeBoxで定義します。
- 静的型は `Static<typeof Schema>` で導出します。境界の型を手で書きません。
- `contracts/**` のJSON Schemaとexampleは `pnpm run contracts:generate` が生成します。手編集しません。
- `pnpm run fixtures:check` は、commit済みfileが生成結果と1byteでも異なれば失敗します。これは `gate` の一部です。
- 生成器はclock、counter、乱数を読みません。同じsourceから常に同じbyte列を出します。
- envelopeとpayloadはどちらも `additionalProperties: false` です。

`packages/contracts` のexternal dependency allowlistは `@sinclair/typebox` だけです（`config/architecture-boundaries.json`）。`packages/domain` は依然として外部依存ゼロで、TypeBoxをimportしません。

Version不一致は失敗として扱います。未対応の `schemaVersion` は、field不一致ではなくversion不一致として報告します。

## Consequences

- 契約のdriftが構造的に起きません。型とschemaが同じ式から出るため、片方だけを変えることができません。
- `contracts/` のreviewが、生成物のreviewになります。意味のある差分はTypeBox側のcommitに現れます。
- 生成の決定性が検査対象になります。生成器に時刻や乱数を混ぜた瞬間に `fixtures:check` が落ちます。
- `packages/contracts` に1つ外部依存が入りました。dependency自体は小さく（MIT、runtime依存ゼロ）、frameworkでもprovider SDKでもありませんが、ゼロではありません。
- JSON Schemaの表現力の範囲でしか契約を書けません。cross-field制約（「AがあるときだけBが必須」）はschemaで表せないため、unionで表現不能にするか、schema外の検証に落とします。command resultをunionにしたのはこの理由です。

## Alternatives considered

- **JSON Schemaを正本にし、型をcodegenする。** 生成物がTypeScriptになるだけで、生成の向きが逆になります。schema authoringがJSONになり、コメントも型合成も失われます。TypeBoxの式のほうが読み書きとreviewに耐えます。
- **Zodを使う。** TypeScript側の検証は強力ですが、JSON Schemaの出力は付随機能で、公開schemaが正本の生成物であるこの設計とは向きが合いません。TypeBoxはJSON Schemaそのものを値として構築します。
- **型だけを書き、runtime検証を境界ごとに手で書く。** `INV-006` に反します。検証漏れが起きても何も失敗しません。
- **手書きJSON Schemaと手書き型を両方維持する。** FND-001時点の状態です。同期を人の注意力に依存させる方法で、規模が増えるほど確実に壊れます。

## Verification

- `pnpm run fixtures:check` が、commit済みの `contracts/**` 全fileと生成結果のbyte一致を検査します。`gate` に含まれます。
- `packages/contracts` のtestが、event/commandの各exampleのdecode、JSON round trip、未対応version、未知type、追加property、payload不一致を検査します。
- `tests/contracts.test.mjs` が、`CONTRACT_SCHEMA_VERSIONS` に宣言したwire contractすべてに公開JSON Schemaが存在し、versionが一致することを検査します。
- `pnpm run check:boundaries` が、`@sinclair/typebox` 以外の外部依存が `packages/contracts` に入らないことを検査します。

依存の確認状況（2026-08-10、ローカルのinstall済みpackageとlockfileで確認）: `@sinclair/typebox@0.34.52`、MIT、runtime依存ゼロ、`pnpm-lock.yaml` でexact pin。registryのlatest tagとの一致は、この検証がオフラインのため再確認していません。`INV-017` の一次情報再確認は、次に外部Adapterを導入するタスクでまとめて行います。
