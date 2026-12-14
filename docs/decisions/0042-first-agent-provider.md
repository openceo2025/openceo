# 0042. 最初のagent providerはClaude API（Messages + tool use）にする

- Status: Accepted
- Date: 2026-08-25
- Relates to: [0003](0003-adapters-approval-and-ledger.md)、[0038](0038-personas-agencies-and-employments.md)
- 一部の更新: 料金表の場所は [0158](0158-catalogue-models-from-the-bridge.md) で `packages/domain/src/model-rates.ts` に移りました（`pricing.ts` はそこからの再エクスポートです）。

## Context

`LLM-001` は「最初のprovider adapterを1つ、明示的に選んで記録する」ことを求めています。`packages/agent-runtime/src/port.ts` の `AgentRuntime` は、agentに **instruction**、**capability grant**、**tool executor**、**event sink** を渡します。executorがsandbox adapterで、実際に何かをするのはそれだけです。modelは「何をしたいか」を言うだけで、やるのはこちら側です。

候補は3つありました。

1. **Claude Agent SDK**（`@anthropic-ai/claude-agent-sdk`）。Claude Codeをlibrary化したもので、Read/Write/Edit/Bash/Glob/Grepなどの built-in tool と agent loop を持ちます。
2. **Claude API の Tool Runner**（`client.beta.messages.tool_runner`）。loopはSDKが回し、toolはこちらが定義します。
3. **Claude API の Messages + tool use**、loopは自分で書く。

## Decision

**3を選びます。`@anthropic-ai/sdk` の `messages.create` に対して、tool use loopを `packages/integrations/agents` に自分で書きます。**

1を却下した理由が決定的です。Claude Agent SDK は自前の built-in tool で file と command を実行します。つまり **agentの副作用が、こちらの sandbox、capability grant、event allowlist をどれも通りません**。`INV-008`（capabilityはdeny-by-default）も `INV-009`（run毎の隔離、egress policy、artifact digest）も、通り道が無ければ成立しません。あれは「自分のinfraで動く、電池込みのcoding agent」が欲しいときの選択で、この製品が必要としているものではありません。

2は近いのですが、loopを握るのはSDKです。guardの順序（**ceiling → 存在 → 許可 → 引数** で、**許可がshapeより先**）は `FixtureAgentRuntime` が既に固定していて、testもそれを固定しています。順序は飾りではありません。許可より先にshapeを検証すると、modelは「与えられていないtoolの引数schema」を、返ってくるerrorの違いから学習できてしまいます。loopは1つ、guardは1組にします。betaに依存しないことも副次的な利点です。

### 対応するcapability

| capability                       | 対応     | 備考                                                                                                                                  |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| tool use（client-side）          | あり     | `read_context`、`write_file`、`run_command`、`finish` の4つだけ。定義は `AGENT_TOOL_SCHEMAS` から生成し、二重定義しない               |
| 並列tool call                    | あり     | 1 turnの複数callを順に実行し、結果は**1つのuser message**にまとめて返す。分割すると model が並列呼び出しをやめる                      |
| adaptive thinking                | あり     | `thinking: {type: "adaptive"}`                                                                                                        |
| effort                           | あり     | `output_config.effort`。planが決め、そのままthrough                                                                                   |
| cancellation                     | あり     | `AbortSignal`。中断したrunは決してsucceededを返さない                                                                                 |
| usage報告                        | あり     | turn毎に callback。tokenの**数**と**cent**だけ。promptもcompletionも運ばない                                                          |
| cost ceiling                     | あり     | turn後に判定して次のturnを止める                                                                                                      |
| streaming                        | **なし** | 現状のportは中間状態を受け取らない。表示したい単位はtool callで、それはturn境界で確定する。必要になったら port を広げる決定を別に行う |
| prompt caching                   | **なし** | system promptはrun間で不変にしてあり、breakpointを置く準備はできている。実測なしに置いても効果を確認できない                          |
| server-side tool（web search等） | **なし** | sandboxを通らない副作用になる。`INV-009` の対象外に出る                                                                               |
| structured output                | **なし** | tool の `input_schema` で足りている                                                                                                   |
| Managed Agents                   | **なし** | loopもcontainerもAnthropic側になる。1を却下したのと同じ理由                                                                           |

### 実装時に確認した一次情報（`INV-017`）

- `@anthropic-ai/sdk` **0.120.0**。`packages/integrations/agents/package.json` に厳密pin、lockfileにも記録。確認日 2026-08-25、`https://registry.npmjs.org/@anthropic-ai/sdk/latest`。
- model IDと価格：`packages/integrations/agents/src/pricing.ts`。確認日 2026-08-25、`https://platform.claude.com/docs/en/about-claude/pricing`。
  - `claude-opus-5` $5 / $25 per MTok、context 1M
  - `claude-sonnet-5` $2 / $10 per MTok、context 1M（launch時の introductory 価格がそのまま標準になり、2026-09-01の値上げは行われないと明記）
  - `claude-haiku-4-5` $1 / $5 per MTok、context 200K
- 価格表に無いmodelは選べません。rate cardの無いmodelは、ceilingを誰も強制できないrunだからです。

## Consequences

- `config/architecture-boundaries.json` の `integrations` layer に `agent_runtime` を足しました。adapterがportを見られないと実装できないためで、`sandbox` を既に許しているのと同じ理由・同じ形です。`@anthropic-ai/` を provider group に追加しました。
- 通常のtestは `RecordingClaudeTransport` を使い、networkにもcredentialにも触れません。live transportは**明示的なapi key**と**承認済みでcost boundなplan**の両方が無いと構築できません。環境変数からkeyを拾うことは意図的にしていません。それをやると「testが課金するかどうかが実行するmachineによって変わる」ことになります。
- retryはこのadapterにありません。attemptとidempotencyを知っているのはworkflowで、adapterはfailure codeを返して止まります。
- providerを増やすときは、このADRをsupersedeせずに、同じ `AgentRuntime` portに対する別packageを足します。「万能adapter」は作りません（ADR 0003）。
- **liveで1回でも動かすには、コード完成とは別に人間の承認が要ります。** `LLM-001` の `external_effects` は `plan_only` で、この変更で実際のprovider呼び出しは1度も行っていません。

## Verification

- `pnpm --filter @openceo/integration-agents run test` が network 無しで完走すること。
- `pnpm run check:external-io` と `pnpm run check:boundaries` が通り、SDK型が `live.ts` の外に出ていないこと。
- `pricing.ts` の確認日と出典が、`RATES_CHECKED` / `RATES_SOURCE` として test から読めること。
