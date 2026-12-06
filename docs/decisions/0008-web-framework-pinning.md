# ADR 0008: Pin Next.js, React, and Phaser for the web client

- Status: Partially superseded
- Date: 2026-08-10
- Supersedes: none
- Superseded in part by: [0036](0036-office-renderer.md) — the Phaser pin only. The Next.js and React pins below remain the current decision.

## Context

`docs/architecture/overview.md` names Next.js 16, React 19, and Phaser 4 as the approved direction for the Web/PWA track. A direction is not a version. `INV-017` requires the implementing task to check official primary information, pin an exact version, and record the date, because `latest` is not a contract and a range reproduces differently on two machines.

`WEB-001` and `OFF-001` are the tasks that actually install these, so the check belongs here rather than in a planning document.

## Decision

The following exact versions are pinned, verified against the npm registry on 2026-08-10.

| Package            | Pinned    | Primary source                                                                                   | Verified   |
| ------------------ | --------- | ------------------------------------------------------------------------------------------------ | ---------- |
| `next`             | `16.3.0`  | [registry.npmjs.org/next/latest](https://registry.npmjs.org/next/latest)                         | 2026-08-10 |
| `react`            | `19.2.8`  | [registry.npmjs.org/react/latest](https://registry.npmjs.org/react/latest)                       | 2026-08-10 |
| `react-dom`        | `19.2.8`  | [registry.npmjs.org/react-dom/latest](https://registry.npmjs.org/react-dom/latest)               | 2026-08-10 |
| `phaser`           | `4.2.1`   | [registry.npmjs.org/phaser/latest](https://registry.npmjs.org/phaser/latest)                     | 2026-08-10 |
| `@types/react`     | `19.2.18` | [registry.npmjs.org/@types/react/latest](https://registry.npmjs.org/@types/react/latest)         | 2026-08-10 |
| `@types/react-dom` | `19.2.4`  | [registry.npmjs.org/@types/react-dom/latest](https://registry.npmjs.org/@types/react-dom/latest) | 2026-08-10 |

確認した事実:

- `next@16.3.0` は `engines.node` に `>=20.9.0` を宣言しており、[ADR 0005](0005-toolchain-pinning.md) で固定した Node 24.19.0 と両立します。
- `next@16.3.0` の `react` / `react-dom` peer は `^18.2.0 || 19.0.0-rc-de68d2f4-20241204 || ^19.0.0` で、`19.2.8` はこれを満たします。
- `react-dom@19.2.8` の `react` peer は `^19.2.8` で、同一版を固定しているため一致します。
- 上記6つはすべて MIT です。

すべて exact pin で、range を使いません。`pnpm-lock.yaml` が解決結果の記録です。

## Consequences

- Web client のテストは、ブラウザも開発サーバーも必要としません。React コンポーネントは `react-dom/server` の文字列描画で検証し、Phaser は canvas を要求するため、シーンの判断部分を純粋な mapping module に切り出してそこだけを検証します。Phaser 実体を読み込む module は test から import しません。
- Phaser は大きな依存です。`apps/web` にだけ入れ、他の package からは import しません。`config/architecture-boundaries.json` の web layer が database と provider group を拒否し、`packages/domain` からは到達できません。
- version を上げるときは、この表と確認日を同じ変更で更新します。表が古くなった時点で、その行は再確認の対象です。

## Alternatives considered

- **Next.js を使わず素の React にする。** PWA、routing、build の三点を自前で組むことになり、`CAP-001` が判断する「PWA で足りるか」の実測が、フレームワークではなく自作物の質の測定になってしまいます。
- **Phaser の代わりに canvas を直接扱う。** オフィス投影は scene、sprite、tween を必要とし、それを自作すると `OFF-001` の主題が投影ロジックではなく描画基盤になります。
- **range で固定する（`^16.3.0`）。** `INV-017` が要求する exact pin を満たしません。

## Verification

- `pnpm-lock.yaml` が解決済みの exact version を記録し、`pnpm install --frozen-lockfile` で再現します。
- `pnpm --filter @openceo/web run test` が、ブラウザなしで shell と投影を検証します。
- `pnpm run check:boundaries` が、web layer に database / provider group が入らないことを検査します。
- `pnpm run check:external-io` が、web layer 自身が network I/O を行わないことを検査します。
