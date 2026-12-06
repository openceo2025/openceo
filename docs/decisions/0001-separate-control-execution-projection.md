# ADR 0001: Separate control, execution, and projection

- Status: Accepted
- Date: 2026-08-09

## Context

AIエージェントの実作業とゲーム表現を同じprocess/stateにすると、表示都合が業務状態を変え、LLMの自己申告が実行証拠に見える危険があります。長時間の開発処理、権限、費用、再試行もbrowser game loopでは安全に管理できません。

## Decision

Control Plane、Execution/Workflow Plane、Interaction/Projection Planeを分離します。Phaser officeはpersist済みruntime eventをreducerで投影し、animationからcommand、権限、残高、run完了を決定しません。

CommandはControl APIへ送り、認証・認可・検証後にworkflowを起動します。実tool eventがoffice stateへ一方向に流れます。

## Consequences

- UIはoffline fixture/event replayで開発できます。
- event contractとreconnect/deduplicationが必須になります。
- animationは実作業より遅れてもよいが、事実と矛盾してはいけません。
- LLMに「作業中らしく見せる」eventを生成させません。

## Alternatives rejected

- Phaser sceneを業務状態の正本にする。
- LLMの自然言語statusを直接animationへ変換する。
- agent processとbrowserを同一runtimeに置く。
