# ADR 0002: Use versioned events and durable workflows

- Status: Accepted
- Date: 2026-08-09

## Context

AI開発は数分から数時間続き、retry、worker再起動、approval待ち、cancelを含みます。WebSocketや一回のHTTP requestだけではdurabilityを提供できません。DB更新後のevent消失もprojectionを不整合にします。

## Decision

- 長時間orchestrationにはTemporalを使う。
- Workflow codeを決定的に保ち、network、DB、clock、random、filesystemはActivityへ隔離する。
- command、Activity、webhook、external operationはidempotentにする。
- PostgreSQLのbusiness state更新とoutbox insertを同一transactionにする。
- event envelopeをversion化し、aggregate sequenceを付け、at-least-once配信する。
- clientはevent IDで重複排除し、gap時はpersist済みeventから再開する。

## Consequences

- exactly-once transportを仮定できません。
- replay、duplicate、out-of-order、gapのtestが必要です。
- DBが業務状態、Temporalがworkflow progressの正本という責務分担を維持します。
- schema破壊変更には新versionと移行方針が必要です。

## Alternatives rejected

- HTTP handler内でagent completionまで待つ。
- WebSocket messageをdurable event storeとして使う。
- Temporal historyをledgerや全業務entityの正本にする。
