# Product scope

## Purpose

OpenCEOは、少人数の事業者がAIエージェントへ開発を委任し、実際の作業、承認、成果物、費用、公開結果を一つの会社運営体験として扱うための基盤です。2Dドット絵オフィスは装飾ではなく、検証可能な実行状態を理解しやすく投影する画面です。

## Primary user

最初の利用者は、一人または少人数で複数のソフトウェア・ゲーム企画を進めるowner/operatorです。ownerは次を行います。

- projectと目的を登録する。
- AI employeeへ境界の明確なwork itemを割り当てる。
- 実作業と費用を観察する。
- 権限の強い操作を承認または拒否する。
- test済みartifactをreviewし、段階的に公開する。
- 売上、費用、内部残高を監査可能な形で確認する。

## Core loop

```text
goal
  -> work item
  -> durable workflow
  -> isolated agent run
  -> tool events and artifacts
  -> human approval when required
  -> verification
  -> release candidate
  -> measured outcome
  -> next work item
```

このloopの各段階は、自然言語の自己申告ではなく、versioned command、event、artifact、approval、ledger recordで追跡します。

## Short-term target

最初の短期目標は、外部providerを一切呼ばずに成立する一本の縦切りです。

1. ownerがlocal UI/APIからsynthetic work itemを作る。
2. deterministic fake workflowがfake agentを実行する。
3. fake agentが契約済みtool eventを発生させる。
4. eventが再送・重複しても状態が壊れない。
5. Phaser officeがeventだけを根拠に状態を描画する。
6. 成果物、検証結果、完了状態を同じtraceで確認できる。

これが完了するまで、複数provider、実課金、出金、store公開、Fargate移行を優先しません。

## What the player is meant to end up with

成果物は出ます。しかしこの製品の中心にあるのは、**owner/operatorとして振る舞う体験**です。そしてその体験が残すものは、AIモデルについての具体的な感覚です。

- 「GPT-5.6 Sol はああいう人物で、こういう得意分野があって、あそこでいつも間違える」
- 「Opus 5 は働き者で、すぐに選択肢を聞きに来る。でも安定して仕事をこなす」

遊び終えた人が「自分はAIを知っている」と言える状態になること。これが satisfying な理由であり、設計上の判断がぶつかったときの優先順位でもあります。

そのため次の3つは装飾ではなく要件です。

1. **人格はモデル単位**です（[ADR 0038](decisions/0038-personas-agencies-and-employments.md)）。プレイヤーが名前と顔で覚える相手がモデルでなければ、上のような感想は生まれません。
2. **振る舞いの違いが見えること。** 承認を求める頻度、失敗の仕方、速さ、費用。これらは event から投影された事実であって、演出ではありません（`INV-001`、`INV-002`）。
3. **忙しさが見えること。** 1つの雇用は同時に複数の run を持てます。2か所に立てないので、行き来する動きとして表現します。手が回っていないことが見えることは、増員という経営判断の材料です。

## Product surfaces

| Surface         | Responsibility                                                  | First delivery           |
| --------------- | --------------------------------------------------------------- | ------------------------ |
| Web/PWA         | chat、雇用、task、承認、財務、Mind Atlas、2D office             | desktop/mobile browser   |
| Control API     | identity、authorization、company/project/work、approval、ledger | local API first          |
| Workflow worker | durable orchestration、retry、timeout、cancel、human signal     | fake/local first         |
| Agent runtime   | provider-neutral run/tool/result contract                       | deterministic fake first |
| Sandbox         | isolated checkout、command、artifact collection                 | fake then Daytona        |
| Game pipeline   | Godot edit/test/export contract                                 | headless local template  |
| Publishing      | catalog、release plan、provider adapters                        | dry-run first            |
| Desktop         | local-only product                                              | PWA validation後         |

## Explicit non-goals for the first vertical slice

- 実LLMやAgent SDKへのnetwork call
- Daytona、E2B、AWS資源の作成
- Steam、itch.io、mobile storeへのsubmission
- Stripe Checkout、Billing、Connectのlive操作
- 実GitHub Appのinstallまたはrepository作成
- production認証、出金、税務判断
- 自律的な価格決定、法的文章の確定、無承認公開
- Tauri/Capacitor package
- provider全社を隠す万能抽象化

## Success criteria

短期目標は、次が自動testで再現できたときに完了です。

- 同じcommand/idempotency keyの再送がrunを二重作成しない。
- 同じeventの再送がoffice stateを二重更新しない。
- 未知のevent version/typeがUIをcrashさせず、診断可能なfallbackになる。
- approval待ちが明示状態になり、未承認の副作用が実行されない。
- commandからartifactまで同じcorrelation/traceを辿れる。
- 全ての通常testがcredentialとnetworkなしで通る。

収益、利用者数、完成速度などは、実測前に成功したと表現しません。
