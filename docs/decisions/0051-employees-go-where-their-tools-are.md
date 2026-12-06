# 0051. 社員は、run が使った道具の場所へ歩く

- Status: Accepted
- Date: 2026-10-05
- Relates to: [0044](0044-mind-atlas-read-only-overlay.md)、[0049](0049-owner-room-and-company-through-mind-atlas.md)、[0050](0050-recorded-bridge.md)、[0036](0036-office-renderer.md)
- Supersedes: none

## Context

所有者は、AI が何をしているかを「なんとなく把握できる」ことを UX の核と考えています（2026-10-05 の引き継ぎ）。社長室の社員は、これまで「考えている」「返事を書いている」の2つしか見せていませんでした。

所有者と決めたことは次のとおりです。

- 切り分けの線は、Mind Atlas ブリッジがそろえた run のイベントです。生の Claude Code / Codex の形式には依存させず、LLM の自己申告では動かしません（INV-002）。
- ファイルを読む（Read / Grep など）と本棚へ行きます。本棚はランダムではなく、決まったパスを決まった本棚に対応付けます。
- コマンドを実行する（Bash）と端末の前に座ります。
- Web の検索や取得では「ネットにつながるエリア」へ行きます。
- MCP やプラグインは、何をしているか分かる場所やアイテムを持ちます。
- thinking は頭の上の吹き出しに出してよいことになりました。ただし Claude Code / Codex が一瞬出して消す短い行と同じ程度の量です。プロンプト全文を外に出さない規則（INV-016）は変わりません。

既存の `agent.activity`（ADR 0044）は、活動の種類と道具の名前しか運びません。MCP サーバー、パス、考えの見出しを足すと、`additionalProperties: false` の payload に対する破壊的変更になります。

## Decision

### 1. 新しいイベント `agent.observed` を足す

`agent.activity` は変えずに残し、`agent.observed`（schema version 1）を新しい event type として登録します。古い consumer は、知らない event type として安全な表示に落とします（INV-013）。

| 項目       | 内容                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `activity` | `thinking` / `responding` / `reading` / `editing` / `running_command` / `browsing_web` / `using_mcp` / `using_tool` / `waiting_for_approval` / `waiting_for_input` |
| `tool`     | 道具の登録名（例: `Read`）。引数は入れません。                                                                                                                     |
| `server`   | 道具が属する MCP サーバーやプラグインの名前。                                                                                                                      |
| `path`     | 読んだ・書いたファイル。run の作業場所からの相対パスだけです（`ProjectRelativePath`）。作業場所の外、`..`、ふつうでない名前のパスは `null`。                       |
| `thought`  | `thinking` のときだけ。reasoning summary の太字の見出しを、改行なしの40文字以内に切ったもの。見出しの下の段落は入れません。                                        |

`agent.activity` と同じく、これは証拠ではありません。観察した run について、統合が正直に言えることです。

### 2. 変換は会社のサーバーで行う

`packages/integrations/company/src/steps.ts` の `StepTranslation` が、ブリッジのイベントを `agent.observed` に変換します。

- `tool_started` の道具名で種類を決めます。`Read` / `Grep` / `Glob` / `LS` は読む、`Edit` / `Write` などは書く、`Bash` / `PowerShell` はコマンド、`WebFetch` / `WebSearch` / `web_search` は Web です。Claude Code の `mcp__<server>__<tool>` と Codex の `<server>.<tool>` は MCP です。それ以外は「道具を使っている」です。
- `command_started` はコマンド、`file_change` は書く、`reasoning_summary` は考える、`message_delta` は返事です。
- 同じ内容の連続は1つにまとめます。eventId はブリッジの sequence から作るので、同じ run を最初から読み直すと同じイベントになります（INV-004）。
- 作ったイベントは契約で検証してから渡します。検証に通らないものは捨てます。
- 会社の状態（`EmployeeView.doing`）は、社員が考え中か返事中のときだけ、最新の1件を持ちます。run が終わると消えます。

### 3. 場所は部屋のデータに置く

場所は `apps/web/src/office/data/world.ts` の `WORLD.room.places` にあります。家具のタイル（`router`、`board`、`cloud`、`toolbox`）は `scripts/generate-office-assets.mjs` に足しました。

| 種類                     | 場所                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 読む                     | 本棚4つ。パスの先頭が `prefixes` に合う最初の本棚へ行きます。合う本棚がなければ、パスの文字から決まる本棚へ行きます（同じパスはいつも同じ本棚）。パスがなければ最後の本棚です。 |
| コマンド                 | 端末                                                                                                                                                                            |
| Web                      | ネットの机                                                                                                                                                                      |
| MCP                      | サーバー名に含まれる語で選びます。`slack` などは伝言板、`drive` などはクラウドの棚です。                                                                                        |
| 上のどれでもない         | 道具箱（中立の場所）。デコードできないイベントや知らない event type も、ここへ行きます。                                                                                        |
| 考える・返事・書く・待つ | 自分の席                                                                                                                                                                        |

- web はイベントを契約でデコードしてから場所を決めます。デコードできたイベントだけが社員を動かします。
- 歩きは直線です。どの席からどの場所へも家具を横切らないように配置し、そのことをテストで確かめます。
- 考えの見出しは、頭の上に4秒だけ出して消します。同じイベントでは1回だけです。
- 社長は場所の家具に話しかけると、その場所が何のためのものかを聞けます。

## Consequences

- ブラウザは会社の状態をおよそ1.2秒ごとに読みます。それより短い間に起きた手順は、画面に出ないことがあります。社員の位置は、そのとき届いた最新の手順に合わせます。
- 道具名からの分類は、Claude Code と Codex の現在の名前に合わせた表です。名前が変わると「道具を使っている」（道具箱）に落ちます。誤って別の場所へ行くことはありません。
- 手書きの録画（ADR 0050）でしか動作を確かめていません。本物のブリッジが `tool_started` の `detail` にパスをどう書くかは、所有者の PC で確かめる必要があります。パスが読めない場合は、最後の本棚へ行きます。
- オーバーレイ（ADR 0044）は今も `agent.activity` を出します。オーバーレイを `agent.observed` に移すかは、別に決めます。

## Alternatives considered

- **`agent.activity` に項目を足す。** 既存の consumer にとって破壊的変更です（`additionalProperties: false`）。
- **パスをハッシュにしてから送る。** 「どの本棚か」を所有者が決められなくなります。作業場所からの相対パスは、`context.read` などが既に運んでいる種類の参照です。
- **本棚をランダムに選ぶ。** 所有者が明示的に退けました。
- **考えの全文を吹き出しに出す。** INV-016 と所有者の決定（短い行と同じ程度の量）に反します。

## Verification

- `pnpm --filter @openceo/contracts run test`：`agent.observed` の例が schema を満たすこと。
- `pnpm --filter @openceo/integration-company run test`（`steps.test.ts`）:
  - 各道具が正しい種類になること。カナリア文字列、作業場所の外のパス、コマンド、出力、返事が残らないこと。
  - 全イベントが契約で検証でき、読み直すと同じになること。
  - 録画の run の再生中、会社の状態が手順を順に示し、終わると消えること。
- `pnpm --filter @openceo/web run test`（`places.test.ts`、`company.test.ts`）:
  - 同じパスがいつも同じ本棚になること。
  - 場所ごとに家具と前の床があり、どの席から歩いても家具を横切らないこと。
  - 読む社員が本棚へ歩き、run が終わると席に戻ること。種類ごとに場所があり、知らないものは道具箱へ行くこと。
  - 考えの吹き出しが短く出て消えること。
