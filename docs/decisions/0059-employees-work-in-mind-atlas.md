# 0059. 社員は Mind Atlas を見て、書き残しながら働く

- Status: Accepted
- Date: 2026-10-10
- Relates to: [0049](0049-owner-room-and-company-through-mind-atlas.md)、[0044](0044-mind-atlas-read-only-overlay.md)、[0051](0051-employees-go-where-their-tools-are.md)、[0058](0058-employees-may-read-this-pc.md)
- Supersedes: none

CO-014 の設計です。2026-10-10 に所有者が下の「所有者の決定」を選び、受け入れました。

## Context

所有者が一番大事にしていることは、次の流れです（2026-10-10）。

1. 社長が頼む。
2. 社員が Mind Atlas を見る。
3. 社員が、調べたこと・決めたこと・やったことを、Mind Atlas に書き残しながら仕事を進める。

2026-10-10 に、Mind Atlas のコード（`C:\work\mind_atlas`、main `24ce14c`）を読んで分かったこと:

| 事実                                                                                                                                                                                                              | 場所                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ノートは、Mind Atlas の画面を開いたブラウザの IndexedDB にだけある。サーバーには常時の写しがない。                                                                                                                | `src/notebookPersistence.ts`                                                                |
| ノートを書き換えるのは、ブラウザの中のストア（`atlasStore`）だけ。取り消し・やり直しと、世代つきの保存もここにある。                                                                                              | `src/store/atlasStore.ts`                                                                   |
| AI に頼むとき、ブラウザはノートの写し（`atlasSnapshot`）を添える。ブリッジはそれを作業ごとのファイルにし、Claude の作業にだけ読み取り専用の MCP（`search_nodes`、`get_node`、`get_atlas_outline` など）を付ける。 | `scripts/agent-runtime/atlas-mcp-server.mjs`、`atlas-tool-service.mjs`、`docs/ai-bridge.md` |
| Codex には MCP を付けていない。理由は「Codex の設定を書き換えることになるから」。                                                                                                                                 | `docs/ai-bridge.md`                                                                         |
| 書き込みの道具は、音声パートナー用にブラウザの中にある。`add_child_node`、`add_child_nodes`、`update_node_text`、`set_node_status` など。消す・まとめて変える・移すは、承認待ちとして返し、実行しない。           | `src/voice/voiceTools.ts`                                                                   |
| ブラウザが閉じている間に終わった AI の結果は、ブリッジの受け取り箱（run journal）に残る。次にブラウザが開いたとき、頼んだカードの下に結果のカードとして入る。                                                     | `scripts/agent-runtime/run-journal.mjs`、`atlasStore.recoverMissedAgentRuns`                |
| OpenCEO は、作業を頼むときに `atlasSnapshot` を送っていない。なので OpenCEO の社員には、Mind Atlas が見えない。                                                                                                   | `packages/integrations/company/src/bridge.ts`（`StartRunRequest`）                          |
| Codex の app-server は、スレッドを始めるときに `config` を受け取る（`ThreadStartParams.config`）。`~/.codex/config.toml` を書き換えずに、作業ごとに MCP を足せる見込みがある。まだ実際には試していない。          | `codex app-server generate-json-schema`（codex-cli 0.159.2）                                |

## Decision：ブラウザを唯一の書き手にして、ブリッジに「写し」と「書き込みの順番待ち」を置く

```text
社員（Claude Code / Codex）
  └─ Mind Atlas MCP（読む道具 ＋ 書く道具）
        ├─ 読む → ブリッジの「写し」（ブラウザが変更のたびに送る、最新のノート）
        └─ 書く → ブリッジの「書き込みの順番待ち」（ファイルに残る）
                    └─ Mind Atlas の画面（ブラウザ）が取り出し、音声パートナーと同じ安全策で反映
                         └─ 結果（できたカードの ID など）を返す → 社員に返事
```

1. **写し（読む）。** Mind Atlas の画面が、ノートが変わるたびに（少し待ってから）整えた写しをブリッジへ送ります。MCP の読む道具は、作業ごとの写しではなく、この最新の写しを読みます。OpenCEO から頼んだ作業でも、Mind Atlas が見えるようになります。
2. **書き込みの順番待ち（書く）。** MCP の書く道具は、カードを書き換えずに、「このカードの下にこれを足したい」という依頼をブリッジに置きます。依頼はファイルに残ります。
3. **反映。** 開いている Mind Atlas の画面が、順番に依頼を取り出して反映します。使うのは、音声パートナーと同じ道具です。所有者の決定により、社員の書き込みは承認待ちにしません。反映した結果は、ブリッジを通して社員に返します。
   - 画面が開いていないときは、依頼は待ちます。社員には「Mind Atlas が開いたら反映される」と返します。
4. **誰が書いたかの記録。** 社員が書いたカードには、社員の名前と作業の ID を付けます。社長は、Mind Atlas の中で「社員が書いたもの」と分かります。取り消しは、Mind Atlas の取り消しと世代の保存で戻せます。
5. **両方の道具に同じ MCP を付ける。**
   - Claude Code には、今の `--mcp-config` で付けます。
   - Codex には、スレッドを始めるときの `config.mcp_servers` で付けます。PC の Codex の設定は書き換えません。
6. **OpenCEO 側。**
   - 社員への指示（自己紹介のファイル）に、「仕事は Mind Atlas に書き残しながら進める」と書きます。
   - 社員が Mind Atlas の道具を使うと、オフィスでは机の PC（Mind Atlas）へ歩きます（ADR 0051 の MCP の場所に `mind-atlas` を足す）。

### なぜブラウザを唯一の書き手にするか

ノートの本体、取り消し、世代の保存は、ブラウザの中にあります。ブリッジが別にノートを書き換えると、2つの書き手がぶつかります。今ある安全策（消す・移すは承認待ち）も、ブラウザの中にあります。この案なら、Mind Atlas の作りを変えずに済みます。

## 所有者の決定（2026-10-10）

1. **Mind Atlas の画面が開いている必要があってよい。** 書き込みは、PC のブラウザで Mind Atlas が開いているときに反映します。開いていなければ反映を待ちます。
2. **社員が自分で探して書く（案 a）。** 社員は、頼みごとに関係するプロジェクトのカードを Mind Atlas で探し、その下に書きます。
3. **承認は要らない。** カードを足す・文を直す・状態を変えるに加えて、消す・移す・まとめて変えるも、社員は断りなく行えます。所有者は Mind Atlas の取り消しと世代の保存で戻します。音声パートナーの承認待ちの規則は、音声パートナーにだけ残します。
4. **Mind Atlas を変更してよい。** 先に Mind Atlas の作業の状態をきれいにしてから（未コミットの変更のコミットとブランチの整理）、変更します。

## 作業の順番

1. Codex のスレッドに `config.mcp_servers` で今の読み取り専用の MCP が付くかを、本物で確かめる（小さな実験）。
2. Mind Atlas: 写しと、読む道具の差し替え。OpenCEO の社員にも Mind Atlas が見えるようにする。
3. Mind Atlas: 書き込みの順番待ちと、画面での反映、MCP の書く道具。
4. OpenCEO: 社員への指示、オフィスの場所、どこに書くかの設定。
5. 本物の社員に「調べて Mind Atlas にまとめて」と頼み、カードが残ることを確かめる（CO-014 の完了条件）。

## Alternatives considered

- **ノートの本体をブリッジ（ファイルや DB）に移す。** 画面が閉じていても書けます。ただし、取り消し・世代・同期を作り直す、Mind Atlas の大きな作り替えになります。必要になったら、この案の次の段階にします。
- **今の受け取り箱だけを使う。** Mind Atlas の画面から頼んだ作業の結果を、頼んだカードの下に入れる仕組みです。OpenCEO から頼んだ作業には頼んだカードがなく、途中の書き残しもできません。
- **社員は自分の部屋に Markdown を書き、Mind Atlas に取り込む。** 取り込みを人がすることになり、Mind Atlas が仕事の背骨になりません。
