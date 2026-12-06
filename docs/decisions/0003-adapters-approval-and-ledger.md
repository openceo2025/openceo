# ADR 0003: Isolate providers and bind side effects to approvals

- Status: Accepted
- Date: 2026-08-09

## Context

Agent SDK、Sandbox、GitHub、公開、決済providerは能力、retry、idempotency、credential scopeが異なります。共通domainへprovider objectを漏らすと交換不能になり、自然言語の包括承認では誤送信・誤課金・二重実行を防げません。

## Decision

- 外部systemは小さなdomain portとprovider-specific Adapterで接続する。
- providerの追加能力は明示的capabilityとして発見し、未対応はfail closedにする。
- 実装時点で公式documentationを再確認し、version/確認日を記録する。
- 強い外部副作用は、exact operation、arguments、target、artifact/input digest、cost ceiling、expiry、actor、use countへfingerprintで束縛したapprovalをconsumeしてから行う。
- monetary stateは独自のappend-only double-entry ledgerを正本にし、Stripe eventは署名検証、deduplication、reconciliationを経て記帳する。
- normal testsはfake/recording Adapterだけを使う。

## Consequences

- 一つの万能Adapterでprovider差異を隠しません。
- dry-run plan、approval、execution resultが別recordになります。
- 再試行とremote result照合が各Adapter contractの一部になります。
- live検証にはコード完成とは別の具体的な人間承認が必要です。

## Alternatives rejected

- provider SDK型をdomain/APIへ公開する。
- 保存済みcredentialをlive実行の黙示承認とみなす。
- Stripe残高またはmutable `balance` 列だけを内部残高とみなす。
