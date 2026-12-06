# 0041. apps/web は transport を組み立ててよいが、network capable にはならない

- Status: Accepted
- Date: 2026-08-25
- Relates to: [0039](0039-browser-stream-transport.md)、[0004](0004-repository-and-client-boundaries.md)、[0001](0001-separate-control-execution-projection.md)

## Context

ADR 0039 は「transport は `packages/integrations` に置き、`apps/web` はページの合成点で fake か実物かを選ぶ」と決めました。実装しようとして、その合成点が作れないことが分かりました。

`config/architecture-boundaries.json` の `web` layer は `apps/web/**` を指し、`may_depend_on` は `domain` と `contracts` だけです。合成点は `apps/web` の中にあります。ブラウザで動く code は `apps/web` の bundle に入るものだけだからです。つまり `apps/web` は adapter を import できず、ADR 0039 が想定した合成は成立しません。

ADR 0039 は「`config/architecture-boundaries.json` は変更しません」と書いています。あの文が守ろうとしていたのは `external_io.network_capable_layers` です。`may_depend_on` の話ではありませんでした。

## Decision

**`web` layer の `may_depend_on` に `integrations` を加えます。`network_capable_layers` は `delivery` と `integrations` のままにします。**

- `apps/web` は `@openceo/integration-stream` を import してよい。import してよいのは port 型と、合成点で選ぶ実装だけです。
- `apps/web` の source に `fetch`、`WebSocket`、`EventSource`、`XMLHttpRequest`、`sendBeacon` が現れることは、今までどおり `check:external-io` が禁じます。socket を開く code は adapter の中にしかありません。
- `apps/web` の通常の test は fake を使い、network に出ません。実物の client の test は `packages/integrations/stream` にあり、recording transport で走ります。

## Consequences

- bundle には network を開ける code が入ります。それはブラウザに stream を届ける以上避けられません。守られるのは「UI package の source が socket を持たないこと」であって、「bundle に socket が存在しないこと」ではありません。後者は最初から成立していませんでした。
- `apps/web` が `integrations` の他の adapter（Daytona、MCP）も import できるようになります。これは緩みです。緩みのままにする代わりに、`absolute_rules` で「`apps/web` が import してよい integrations package は `@openceo/integration-stream` だけ」と書きます。増やすときは決定として増やします。
- ADR 0039 の Decision 自体は変わりません。transport の置き場所は `packages/integrations` のままです。変わったのは「そこに触れてよいのは誰か」だけです。

## Verification

- `pnpm run check:boundaries` が通り、`apps/web` から `@openceo/integration-stream` 以外の integrations package への import が失敗すること。
- `pnpm run check:external-io` が通り、`apps/web` に network global が現れないこと。
- `apps/web` の test が network なしで完走すること。
