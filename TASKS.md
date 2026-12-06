# OpenCEO development tasks

タスク状態の正本は [tasks/backlog.json](tasks/backlog.json) です。この文書は人間向けの着手順です。

```powershell
npm.cmd run task:next
npm.cmd run task:show -- PLAT-001
npm.cmd run task:verify -- PLAT-001
```

各タスクには依存関係、対象／対象外、許可パス、関連する `INV-xxx`、客観的な受入条件、正確な検証コマンドがあります。依存がすべて `done` の `pending` タスクだけが自動的にreadyになります。

## M0 — Repository contract

- `FND-001` リポジトリ契約、設計文書、Schema、契約例、検査ツール、バックログを作る。

## M1 — Monorepo foundation

- `PLAT-001` Node、pnpm、Turborepo、TypeScriptを公式情報に基づいて固定する。
- `PLAT-002` 必要最小限のworkspace packageと統一quality gateを作る。
- `PLAT-005` Prettier導入前の文書を整形gateの対象に入れる。
- `PLAT-003` secret-safeな型付き設定loaderを作る。

`PLAT-004`（TypeScript 7への移行）は、typescript-eslintが公式対応を出すまで `blocked` です。

## M2 — Domain and contracts

- `DOM-001` opaque ID、UTC timestamp、money、sequence、digest、idempotency keyをvalue object化する。
- `DOM-002` Company、Project、Employee、WorkItem、Runの状態遷移を実装する。
- `CON-001` Runtime Event v1をTypeBoxの単一sourceへ移し、互換性testを作る。
- `CON-002` Command、Result、Error v1を実装する。
- `TST-001` fixed clock/ID、valid/invalid event列、再現可能fixtureを作る。

## M3 — Offline vertical slice

- `API-001` Fastifyのvalidation、health、request correlation境界を作る。
- `WF-001` workflow portと決定的なlocal fake runnerを作る。
- `AGT-001` Agent Runtime portとfixture駆動fakeを作る。
- `SBX-001` path/command/resource制約を持つlocal fake Sandboxを作る。
- `WEB-001` Next.js/Reactのmobile-first shellとtyped client境界を作る。
- `OFF-001` Runtime Eventだけで駆動するPhaser office projectionを作る。
- `E2E-001` `command -> fake run -> approval -> artifact.ready -> office` を完全offlineで通す。

ここでは `release.published` を模擬成功として使いません。PostgreSQL、Temporal SDK、実LLM、cloud、GitHub、公開、決済も使いません。

## M4 — Durable local core

- `INF-001` version固定のlocal PostgreSQL/Temporalとhealth/安全な停止を用意する。
- `DB-001` Drizzleのcore schema、tenant-safe制約、migration検査を作る。
- `DB-002` transactional outbox、aggregate sequence、dedupe、replayを作る。
- `AUTH-001` Company/Project/Capability単位のserver-side認可を作る。
- `APR-001` fingerprint・期限・actor・単回使用に束縛した承認を作る。
- `TMP-001` Temporal Workflow/Activity、signal、retry、replayを実装する。
- `RT-001` 認可済みのat-least-once event streamとcursor再開を作る。
- `E2E-002` process再起動とsocket再接続に耐えるdurable vertical sliceを通す。
- `OBS-001` commandからartifactまでのtrace相関とtelemetry redactionを作る。

## M5 — Controlled real execution

- `SBX-002` Daytonaをdry-run defaultのSandbox Adapterとして実装する。
- `MCP-001` Mind Atlas/Godot MCPのcapability discoveryとfake conformanceを作る。
- `LLM-001` 人間が選んだ最初の公式Agent SDKを1社だけAdapter化する。
- `GIT-001` GitHub Appのbranch/commit/PR planとrecording adapterを作る。
- `GOD-001` version固定Godot template、headless test、build provenanceを作る。

このmilestoneでも、通常testはofflineです。実workspace作成、model call、Mind Atlas書込み、GitHub writeは別のexact planと明示承認がなければ行いません。

## M6 — Publishing and economics

- `LED-001` append-only複式台帳とcurrency別整合性を実装する。
- `PUB-001` Astro catalogとCloudflare Pages/R2のexact dry-run planを作る。
- `PAY-001` 法務・事業判断後にStripe Checkout/Billing/Connect境界を実装する。
- `REL-001` 自社Webから始める段階的release orchestrationを実装する。

live publish、charge、refund、payoutは実装タスクに含めません。具体的な計画、fingerprint、actor、期限、費用上限を見せた別承認が必要です。

## M7 — Additional clients

- `CAP-001` PWAの実測上の不足からCapacitor導入可否を判断する。
- `DESK-001` cloudの出金可能経済圏と隔離したTauri product contractを決める。

詳細な完了条件とコマンドは [backlog.json](tasks/backlog.json)、運用方法は [tasks/README.md](tasks/README.md) を参照してください。
