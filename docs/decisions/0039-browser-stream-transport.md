# 0039. ブラウザのstream transportはintegrations層に置く

- Status: Accepted
- Date: 2026-08-23
- Relates to: [0004](0004-repository-and-client-boundaries.md)、[0001](0001-separate-control-execution-projection.md)

## Context

`apps/web` は event stream を購読していません。購読の形（cursor 再開、重複、gap）は `RT-001` で決まっていて、`apps/web/src/client/ports.ts` に port があり、いまは fake だけが繋がっています。

実際に繋ごうとすると、`check:external-io` に止められます。`config/architecture-boundaries.json` は `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`sendBeacon` を禁止 global とし、network capable layer を `delivery` と `integrations` の2つに限っています。`apps/web` はそのどちらでもありません。

これは `INV-018` の帰結です。通常のテスト経路は network なしで走り切らなければならず、UI package が自分で socket を開けると、その package のテストは「繋がっていないこと」を証明できなくなります。

選択肢は2つでした。

1. `apps/web` を network capable layer に加える。
2. transport を network capable な層の adapter にし、`apps/web` は port だけを見る。

## Decision

**transport は `packages/integrations` に置きます。** `apps/web` は network capable layer にしません。

- `packages/integrations` に stream transport の adapter を作り、`apps/web/src/client/ports.ts` の `EventStreamClient` を実装します。
- `apps/web` は port 型だけを import し、どの実装が渡されるかを知りません。ページの合成点で fake か実物かを選びます。
- adapter は再接続と cursor の扱いを持ちますが、**何を表示するかは一切決めません**。投影は `apps/web/src/office/projection.ts` のままです（ADR 0001 の Projection 分離）。
- 通常のテストは今までどおり fake を使い、network に出ません。実物の adapter を叩く test は、記録再生か、明示的に opt-in した integration test に限ります（`SBX-002` と `MCP-001` で使った形と同じです）。

## Consequences

- `apps/web` package の test は、これまで通り「network に出られないこと」を構造で保証できます。UI の回帰が socket の都合で落ちることもありません。
- 実装が1つ増えます。port を跨ぐので、adapter の contract 逸脱は型では捕まらず、port の共有 test で捕まえる必要があります。
- transport を差し替える余地が残ります。NDJSON over HTTP でも WebSocket でも、`apps/web` は変わりません。どちらにするかは adapter の実装時に、`RT-001` が決めた再開規則を満たせるかで選びます。
- `config/architecture-boundaries.json` は変更しません。境界を緩める変更が入っていないことが、この決定が効いている証拠です。

## Verification

- `pnpm run check:external-io` が通り、`apps/web` に network global が現れないこと。
- `apps/web` の source が `@openceo/integrations` の実装ではなく port 型だけを参照していること。
- 通常のテスト経路が network なしで完走すること。
