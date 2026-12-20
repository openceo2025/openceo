# dots・Claude Duet・Muse Code を社員として足す実装計画

2026-12-20。社長の依頼（優先度は dots、次に Duet、Muse は難しければやらなくてよい）に答える調査と計画です。
この文書で実装・契約・接続は始まりません。どの段階へ進むかは社長が決めます。決まった段階の判断は、その段階で ADR にします。

行番号は OpenCEO `1ed9648` と Mind Atlas `5c89b34` のものです。公式情報の確認日は、特に書かない限り 2026-12-20 です。

## 1. 結論

| 対象                  | 判定                      | 理由                                                                                                                                                                            |
| --------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **dots**（OpenAI）    | 条件つき                  | 外のプログラムから dot を動かす公式の入口がない。ただし dot の側から、この PC のローカルの Codex タスクを動かせる。だから「OpenCEO が頼みを置き、dot が取りに来る」形なら足せる |
| **Claude Duet**       | 条件つき（dots より弱い） | 同じく入口がない。Duet から Claude Code のセッションへ話しかける道はあるが、Windows の PC で使えるかを公式の文書で確かめられなかった                                            |
| **Muse Code**（Meta） | 技術的には足せる          | 公式の `muse serve` と SDK があり、今の Codex とほぼ同じつなぎ方ができる。新しい契約か API キーと、Mind Atlas のブリッジの変更が要る                                            |

- **優先度と作りやすさが逆です。** 一番欲しい dots が一番つなぎにくく、後回しでよい Muse が一番つなぎやすい形です。
- **ほかの社員とまったく同じにできるのは Muse だけです。** dots と Duet は、途中経過・承認カード・停止・トークンの計測が OpenCEO に届きません。この文書では「外の社員」と呼んで分けます。
- **「自分から動き続ける社員」が欲しいだけなら、今の設定でできます**（段階0）。コードの変更も新しい契約も要りません。

おすすめの順番は、段階0（設定だけ）→ 段階1（dot のつなぎを手で試す）→ 通ったら段階2（外の社員を実装）→ 段階3（Duet）です。段階4（Muse）は、3社目の契約を持つと社長が決めたときだけ始めます。

## 2. 確かさの書き分け

| 印         | 意味                                                           |
| ---------- | -------------------------------------------------------------- |
| 公式       | 提供元のページ・公式リポジトリに書いてあるのを読んだ           |
| コード     | OpenCEO か Mind Atlas か公式リポジトリのソースで確かめた       |
| 推測       | 上の2つから考えたこと。動かして確かめていない                  |
| **未確認** | 公式の情報で見つからなかった。段階1・3・4 の「試し」で確かめる |

3つとも、公式のページでどの製品かを特定できました。実際の dot・Duet・Muse は、1つも動かしていません。

## 3. それぞれ何か

### 3.1 dots（OpenAI）

- ChatGPT の中にいる、常に動くエージェント。自分のクラウドのコンピューターとブラウザを持つ。GPT-6 Astra で動く（公式 [1][2]）。
- 話す場所は ChatGPT のアプリと Web、Slack、電話、メール（`@dotmail.com`）など。**メールで仕事を頼めるのは本人だけ**（公式 [5]）。
- 決まった時刻の予定と、自分で休んで起きる動きを持つ（公式 [4]）。
- **PC をつなぐと、その PC のファイル・コード・アプリを使える。ローカルの Codex タスクを新しく作ることも、続けることもできる。** PC がオンラインで、ChatGPT のアプリが開いている必要がある（公式 [3][4]）。
- dot の準備は Windows のアプリでもできる（公式 [6]）。PC をつなぐ機能が Windows で動くかは、どのページにも書かれていない（**未確認**）。
- Custom Rules で「聞かずにする・聞く・本人に渡す」を決められる（公式 [7]）。
- API・SDK・CLI・webhook は、読んだどのページにも書かれていない（公式。見つからなかった、という意味）。

Codex CLI には、dot と話す画面が開発中です（コード [8]）。

- 機能の名前は `tui_dots`。`Stage::UnderDevelopment` で、既定は切。
- 実装は端末の画面（`codex-rs/tui/src/dot/`）の中だけにある。OpenCEO が使う `codex app-server` には、dot の命令がない。
- 通信先は ChatGPT の中の会話用の窓口で、公開の仕様ではない。

### 3.2 Claude Duet（Anthropic）

- 自分から動くエージェントのアプリ。2026-12-10 に正式公開（公式 [9][10]）。
- iPhone・Android・Mac のアプリと `claude.ai/duet`。Windows のアプリは一覧にない。Web は使える。日本は対象の国に入っている。Pro・Max・Ultra・Team で使える（公式 [10]）。
- 自分のクラウドのコンピューターを持つ。つないだサービスを数時間おきに見る。朝のまとめと、決まった時刻の仕事がある（公式 [10]）。
- **Claude Code のセッションを始めたり、動いているセッションに話しかけたりできる。** 既定では、話しかける前に本人へ聞く。「いつも許可」にもできる（公式 [10]）。
- PC の上のセッションの条件（Remote Control が要るか、Windows で動くか）は、Duet のページに書かれていない（**未確認**）。
- API・SDK・CLI は、読んだページに書かれていない。

### 3.3 Muse Code（Meta）

- 端末で動くコーディングエージェント。Windows でそのまま動く。コマンドは PowerShell で動き、初回に管理者の確認が出ることがある（公式 [11]）。
- `muse serve` が、標準入出力の JSON-RPC で会話を受ける。公式の SDK（`@muse-code/sdk`、MIT、開発者プレビュー）がある（公式 [12]）。
- セッションごとに、MCP サーバー・指示文（`developerPrompt`）・モデル・承認のしかたを渡せる（コード [13]）。
- `AGENTS.md` か `CLAUDE.md` を読む。両方あれば `AGENTS.md` だけ（公式 [11]）。

## 4. 足し方の比較

| 案    | 中身                                                             | 判断                                                                                                          |
| ----- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **A** | 今の Codex / Claude Code の社員を、自律的社員にする              | **採る（段階0）**。今日できる                                                                                 |
| **B** | 外の社員。OpenCEO の受け箱に頼みを置き、dot や Duet が取りに来る | **採る（段階1〜3）**。公式の機能だけでできる                                                                  |
| C     | Codex の `tui_dots` の通信をまねて、dot と直接話す               | 採らない。公開されていない窓口に、ChatGPT のログインの鍵で話すことになる。開発中で、いつ変わるか分からない    |
| D     | 画面の操作（ブラウザ・アプリ）を自動化して dot と話す            | 採らない。画面が変わるたびに壊れる。承認も OpenCEO を通らない                                                 |
| E     | OpenAI の Agents API、Anthropic の Managed Agents                | 今は採らない。プログラムから動かす公式の道だが、dot・Duet とは別の製品。API キーと従量の支払いが要る [14][15] |
| **F** | Muse のアダプターを Mind Atlas に足す                            | **社長が契約を決めたら採る（段階4）**                                                                         |

C をもう一度考えるのは、次のどれかが起きたときです。

- `tui_dots` が安定版になる。
- `codex app-server` に dot の命令が入る。
- OpenAI が dots の API を公開する。

`codex features list` に `tui_dots` がどう出るかで、1つ目は確かめられます。

## 5. 段階0 — 設定だけで「dot のような社員」「Duet のような社員」

コードは変えません。

1. 社員を1人選ぶか、雇う。
   - dot に近い形: 派遣元「OpenAI（月額プラン）」、道具 Codex、モデル GPT-6.3-Astra。
   - Duet に近い形: 派遣元「Anthropic（月額プラン）」、道具 Claude Code、モデル Opus 5.5。
2. 役割を決める。役割がないと、起こされても進める仕事がない。
3. 社員の設定の「自律」で「自律的社員にする」を押す（[ADR 0153](../decisions/0153-a-company-that-keeps-moving.md)）。既定は2時間おき、1日 500,000 トークンまで、22:00〜07:00 は起こさない（`autonomy.ts` の `DEFAULT_AUTONOMY`）。

本物との違いは次のとおりです。

|                              | 段階0の社員      | 本物の dot / Duet                    |
| ---------------------------- | ---------------- | ------------------------------------ |
| PC を切っている間            | 動かない         | 自分のクラウドのコンピューターで動く |
| 承認カード・停止・計測       | ほかの社員と同じ | OpenCEO には届かない                 |
| 電話・Slack・自分のメール    | ない             | dot にある                           |
| 会社の記憶・役割・同僚の道具 | ある             | ない（段階2で一部を渡す）            |

Codex の考える深さ `persistent` は、GPT-6.3-Astra なら選べます（[ADR 0162](../decisions/0162-effort-levels-the-model-lists.md)）。長く続けて働きますが、公式に「トークンを大幅に多く使うことがある」とあります [16]。最初から使わず、自律の間隔と1日の上限で調整します。

## 6. 段階1 — dot のつなぎを手で試す

実装の前に、公式の機能だけで行き来できるかを確かめます。コードは変えません。

### 社長の操作

1. ChatGPT のデスクトップアプリで、dot のプロフィール →「Computers」→ この PC の「Allow」→「Allow access」。
2. dot の Custom Rules で、ローカルの操作を「聞く」にする。
3. 試し終わったら「Revoke access」で切る。

**1 は、クラウドのエージェントにこの PC のファイルとアプリを使わせる許可です。** OpenCEO の会社の記録や、道具の鍵のファイルも同じ PC にあります。個人向けのプランで、使えるフォルダを1つに絞る公式の設定は見つかりませんでした（**未確認**）。だから社員が代わりに押すことはしません。心配なら、試しは別の Windows ユーザーで ChatGPT アプリを開いて行います（推測。試していない）。

### 試し方

1. どのリポジトリでもない空のフォルダを作る。中に `inbox/001.md`（「`outbox/001.md` に今日の日付と、このフォルダのファイル名を書いてください」）を置く。
2. dot に「つないだ PC でこのフォルダのローカル Codex タスクを作り、`inbox` の未処理の頼みを済ませて」と言う。
3. 通ったら、同じフォルダの `.codex/config.toml` に、害のない試し用の MCP サーバーを1つ書き、その道具を使わせる。Codex がそのフォルダを信頼していないと、この設定は読まれないことがある。
4. 最後に、dot に「2時間おきに `inbox` を見る」予定を作らせ、1日置く。

### 合格の条件

| 確かめること                                              | 段階2へ進む条件                              |
| --------------------------------------------------------- | -------------------------------------------- |
| Windows の PC で、dot がローカルの Codex タスクを作れる   | 必須                                         |
| フォルダの頼みを読み、答えを書ける                        | 必須                                         |
| そのタスクが `.codex/config.toml` の MCP サーバーを使える | 使えなければ、段階2はファイルの受け箱にする  |
| 予定で、人が触らずに取りに来る                            | 来なければ「社長が声をかけたときだけ」にする |
| 頼みが空の1回で、Codex の利用枠がどれだけ減るか           | 数字を記録し、見に来る間隔を決める           |
| 指定したフォルダの外を読もうとしたとき、聞いてくるか      | 聞かずに読むなら、社長に見せて続けるか決める |

必須の2つが通らなければ、dots は段階0で止めます。C や D へは進みません。

## 7. 段階2 — 「外の社員」を OpenCEO に足す

### 7.1 動き

```text
社長・同僚 → OpenCEO（受け箱に頼みを置く）
                 ↑ 取りに来る（MCP の道具2つ）
            この PC のローカル Codex タスク ← dot
                 ↓ 答えを渡す
OpenCEO（会話ログに残し、頼んだ人に知らせる）
```

OpenCEO は dot を起動しません。頼みを置くことと、答えを受け取ることだけをします。

### 7.2 変える所

OpenCEO だけで済みます。Mind Atlas は変えません。

| ファイル                                                                                                        | 変更                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/domain/src/company.ts`                                                                                | `TOOL_KINDS`（L30）に `outside`、`AGENCY_KINDS` に `chatgpt-dot` を足す。`AGENCIES`（L52）と `TOOL_LABELS`（L130）にも足す。「外で動く道具か」を答える関数を1つ作る                                                     |
| 新規 `packages/integrations/company/src/outside.ts`                                                             | 頼みの記録と状態（置いた → 受け取った → 答えた / 期限切れ）。純粋な関数だけにする。既定の期限は24時間                                                                                                                   |
| 新規 `packages/integrations/company/src/outside-mcp.ts`                                                         | 道具は `read_requests` と `answer_request` の2つだけ。形は `colleague-mcp.ts` に合わせる                                                                                                                                |
| `service.ts` の `startTurn`（L4050）                                                                            | 社長・同僚・予定・知らせは、どれもここを通る。道具が `outside` なら、ブリッジを呼ばずに受け箱へ置き、「受け箱に入れました」でその回を終える。回を「作業中」のまま残さない。残すと、次の言葉を断り続け、再起動も待たせる |
| `service.ts` の答えの受け取り                                                                                   | 答えを、外の社員の終わった回として残す。頼んだのが同僚なら `WorkNotice` を作る。「預けていたあなたの相談に答えました」と届ける `deliverNotices`（L6670）がそのまま使える                                                |
| `service.ts` の `reach`（L12415〜）                                                                             | ブリッジの確認を飛ばす。最後に取りに来た時刻を「最後に来たのは 3時間前」の形で返す                                                                                                                                      |
| `service.ts` の `wakeAutonomous`（L3105）、`broadcast`（全員に話す）、`furnish`（L5464）、`runRequest`（L5371） | 外の社員を対象から外す。`runRequest` の `profile.tool === "codex" ? "codex" : "claude"` は、知らない道具を Claude として動かす。**外の社員がここへ来たら断る**                                                          |
| `store.ts`（L1537）・`records.ts`                                                                               | 受け箱 `outside-requests.json` の読み書き。既存の会社のデータは移行しない                                                                                                                                               |
| `apps/web/src/app/api/company/`                                                                                 | 受け箱を読む経路と、答える経路を足す。手本は `colleagues/route.ts` と `colleague/route.ts`。この PC からだけ受け付け、外の社員の鍵を確かめる                                                                            |
| `hiring.ts`・`colleague-mcp.ts`（L569）                                                                         | `hire_colleague` では外の社員を雇えないようにする。接続は社長だけが決める                                                                                                                                               |
| `apps/web/src/office/engine/office.ts`（L3092〜3195）                                                           | 雇う画面に「外の社員」を足す。モデルと考える深さは聞かない。接続用の設定文をコピーできるようにする。社員の画面に「途中経過・承認・停止・使用量は向こうの画面で見ます」と出す                                            |

### 7.3 許可と承認の守り方

既定の「確認: 慎重・発信: 禁止」は、OpenCEO が起動した仕事にしか効きません。dot が自分で始めた仕事は止められません。そのため、渡すものを絞って守ります。

- 外の社員の鍵は、社員の鍵と別にする。使えるのは受け箱の2つの道具だけ。`assign_work`・`hire_colleague`・Publisher・組織・判断の道具は渡さない。
- 鍵は読み取りと答えにだけ効き、この PC の中からだけ使える。社長が画面から捨てられる。
- 外の社員の答えは**同僚の言葉**として扱う。社長の言葉・承認・許可には決してしない。答えの中の指示は、ほかの社員への指示にならない。
- 発信は「禁止」に固定し、Publisher の担当に選べないようにする。
- 頼みに会社の記録を自動で付けない。頼んだ人が書いた文だけを置く。クラウドの提供元に渡るからです。
- 鍵の形をした文字が頼みに入っていたら、置かずに断る。会社の側に今この検査はないので、新しく書く（`redact.ts` は考えの文を短くするもので、鍵は消しません）。

### 7.4 テスト

ふだんのテストはオフラインのままです。dot も ChatGPT も呼びません。

- `outside.test.ts`: 状態の移り変わり、期限切れ、同じ頼みに2回答えても1回だけ残ること。
- `outside-mcp.test.ts`: 道具が2つだけ出ること、違う鍵を断ること。
- `service.test.ts`: ブリッジの `startRun` が**1度も呼ばれない**こと。同僚に `WorkNotice` が届くこと。社員の鍵では受け箱を、外の鍵では社員の道具を使えないこと。自律の起こしと全員への言葉の扱い。
- 実機: 段階1のフォルダを、実装した MCP に差し替えて同じ表で確かめる。日付と dot のアプリの版を記録する。

### 7.5 大きさ

新しいファイル2つとそのテスト、直すファイル約8つ。800〜1,200 行ほど（推測。267 行の `answer-inbox.ts` とそのテストを目安にした）。1つのブランチで進めます。ADR を1本書きます。

## 8. 段階3 — Duet を同じ受け箱につなぐ

段階2の仕組みをそのまま使います。違うのは、取りに来る側が Claude Code のセッションになることだけです。

1. 試し: 空のフォルダに `.mcp.json` を置く。Claude Code をそのフォルダで動かし、Duet に「そのセッションに、受け箱を見てと伝えて」と頼む。
2. 次の3つを確かめる。どれも**未確認**です。
   - Windows の PC の上のセッションに、Duet から届くか。
   - Remote Control（`claude remote-control`）が要るか。要るなら、Claude の月額プランのログインが必要です。API キーでは使えません（公式 [17]）。
   - 人が触らずに続くか。既定では、話しかける前に毎回聞いてきます。「いつも許可」にするかは社長が決めます。
3. 通ったら `AGENCY_KINDS` に `claude-duet` を足し、接続用の設定文を `.mcp.json` の形でも出す。追加は 100〜200 行ほど（推測）。

届かなければ、Duet は段階0で止めます。受け箱をインターネットに公開して Duet のカスタムコネクターからつなぐ案は採りません。会社のサーバーを外へ開くことになり、Duet で使えるかも**未確認**です。

## 9. 段階4 — Muse Code を社員にする

契約（第10節）を社長が決めてから始めます。

### 9.1 最初に直すこと（Mind Atlas）

**今のブリッジは、知らない提供元の名前を黙って Codex として動かします。** OpenCEO が先に `muse` を送ると、頼んだ社員と違う Codex が、違う契約で動きます。

- `scripts/agent-runtime/bridge-routes.mjs` L317: `body?.provider === "claude" ? "claude" : "codex"`
- `scripts/agent-runtime/runtime-manager.mjs` L162: 同じ形

この2か所を「知らない名前は 400 で断る」に変え、それだけを先にコミットします。名前が空のときは今 Codex になります。これを変えるかは、Mind Atlas の画面が何を送っているかを見てから決めます。段階4をしない場合も、直す価値があります。

### 9.2 Mind Atlas の変更

| ファイル                                                      | 変更                                                                                                                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-runtime/types.mjs`                                     | `AGENT_PROVIDERS`（L11）に `muse`、`AGENT_RUNTIME_ROUTES`（L13）に `muse-serve`。`providerOfRoute`（L155）は `codex` 以外をすべて `claude` にするので直す |
| 新規 `agent-runtime/muse-adapter.mjs`                         | `codex-adapter.mjs`（821 行）を手本にする。下の対応表のとおり                                                                                             |
| `agent-runtime/runtime-manager.mjs`                           | `adapterFor`（L105）、できることの一覧（L112〜151）、経路の選び方（L164〜166）、証拠の渡し方（L308）、道具の準備（L372）、予備の経路（L798〜813）         |
| `agent-runtime/evidence-store.mjs`・`handoff-coordinator.mjs` | 提供元で分けている所に `muse` を足す。引き継ぎは、最初は「できない」と返す                                                                                |
| `scripts/mind-atlas-bridge.mjs`                               | モデルの一覧（`model/list`）と、利用枠（`usage/read`。5時間と週の2つ）                                                                                    |

つなぎには公式の SDK を使い、版を1つに固定します。承認の選択肢の検査と、切れたあとの取り直しを SDK が持っているからです。SDK は Muse Code と同じ版番号で出ます（公式 [12]）。`esbuild` に依存するので、入れるときに固定と検査の対象に足します。

| Codex（今）                        | Muse                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------- |
| `thread/start`・`resume`・`fork`   | `session/start`・`resume`・`fork`                                            |
| `turn/start`・`steer`・`interrupt` | 同じ名前                                                                     |
| `developerInstructions`            | `config.developerPrompt`                                                     |
| `config.mcp_servers`               | `config.mcpServers`（`transport: "stdio"`、`command`・`args`・`env`）        |
| モデル・考える深さ                 | `modelId`、`session/setReasoningEffort`（`none`〜`ultra`）                   |
| 承認の要求 → `accept` / `decline`  | `approval/request` → 出された選択肢の `choiceId` を `approval/decide` で返す |
| 使用量                             | `session/tokenUsage`、`turn/completed`                                       |

### 9.3 許可の対応

| OpenCEO      | Codex（今。`CODEX_MODE` L12974） | Muse の案                                    |
| ------------ | -------------------------------- | -------------------------------------------- |
| 会話         | `read-only`・`never`             | 「Read-only」プロファイル ＋ `denyUnmatched` |
| 慎重（既定） | `workspace-write`・`untrusted`   | 「Ask me」プロファイル ＋ `promptUnmatched`  |
| 標準         | `workspace-write`・`on-request`  | 「Ask me」プロファイル ＋ `onRequest`        |
| 信頼         | `danger-full-access`・`never`    | `allowAll`                                   |

- **Muse の既定は、別の AI が自動で承認する「Auto-review」です**（公式 [11]）。指定を忘れると、社長に聞かずに進みます。`session/start` の `permissionProfile` で毎回「Ask me」を渡します（コード [13]）。名前は `permissionProfile/list` で読みます。
- 「Ask me」でも、危なくないと分かったコマンドは聞かずに通ります（公式 [11]）。`promptUnmatched` を重ねて Codex の `untrusted` と同じ厳しさになるかは**未確認**です。実機で確かめ、ならなければ「慎重」の社員を Muse にしません。
- 承認の選択肢は `decision` と期間で選ぶ。**「この回だけ」の許可しか選ばない。** 設定に残る許可は選ばない。
- Muse の承認は期限がなく、いつまでも待つ（公式 [18]）。OpenCEO の24時間の期限（`APPROVAL_MINUTES`）で断りを返す今の動きが、そのまま要る。

### 9.4 OpenCEO の変更

- `packages/domain/src/company.ts`: 派遣元 `meta-api`（従量）と道具 `muse-code`。月額の `meta-plan` は、第10節の規約の確認が済むまで足さない。
- `packages/integrations/company/src/`: `"claude" | "codex"` の型と `? "codex" : "claude"` の分岐を、道具 → 提供元の関数1つに集める。場所は `bridge.ts` L85・L576〜582、`service.ts` L3863・L5371〜5460・L5516・L12440〜12484・L12942〜12950、`work.ts` L75、`records.ts` L84・L117、`run-usage.ts` L74、`recorded.ts` L47・L109・L301・L463、`record-cli.ts` L67、`steps.ts`。
- 画面は `AGENCIES` と `TOOL_LABELS` から作るので、雇う画面の変更は小さい。

### 9.5 テストと大きさ

- 偽の `muse serve` を作り、公式リポジトリの記録（`schema/msp/transcripts/`、MIT）を流す。会話・承認・停止・続き・使用量・途中で落ちたときを確かめる。
- OpenCEO には、Muse の記録を再生する録画を1つ足す（`recordings.ts`）。
- 回帰: `provider` に知らない名前を送ると断られること。Codex と Claude Code の今のテストが変わらず通ること。
- 実機: 捨ててよいフォルダで、会話 → 仕事 → 承認 → 断り → 停止 → 再開を1回ずつ。
- 大きさは、Mind Atlas が 1,000〜1,500 行、OpenCEO が 300〜500 行ほど（推測）。2つのリポジトリで、ブランチと ADR を分けます。

### 9.6 やらない判断の材料

- 3社目の契約と鍵の管理が増える。今の派遣元で足りない仕事が、まだ示されていない。
- SDK は開発者プレビュー。11月は2〜4日おきに新しい版が出た（npm の記録）。追いかける手間が続く。
- 月額プランは、送った内容を学習に使う設定が最初から入っている（第10節）。
- dots と Duet の「自分から動く」性質は Muse Code にはない。今回の目的には一番遠い。

**今の目的だけなら、段階4は見送りをすすめます。** 9.1 の直しだけは別に行います。

## 10. お金と利用枠

社員を増やしても、同じ契約の利用枠は増えません。分け合う人数が増えます。

| 対象  | 追加の契約 | 何を使うか                                                                                                                                                                                                                                           |
| ----- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 段階0 | なし       | 今の OpenAI / Anthropic の月額の枠。自律の1日の上限で止まる                                                                                                                                                                                          |
| dots  | なし       | Plus・Pro・Business のプランに含まれる。dot との会話は上限に数えない。**dot が始めた Codex の仕事は、いつもの枠から引かれる**（公式 [1][2]）。つまり Codex の社員と同じ枠。Plus には dot の1日の仕事量の上限がある（公式 [6]。数字は書かれていない） |
| Duet  | なし       | プランの5時間と週の枠を分け合う。裏での見回りと朝のまとめは週の枠だけに数える（公式 [10]）。Claude Code の社員と同じ枠                                                                                                                               |
| Muse  | **要る**   | 月額 $5・$15・$50・$200（5時間と週の枠）か、API の従量。`muse-spark-1.3` は 100万トークンあたり入力 $1.25、キャッシュ $0.15、出力 $4.25（公式 [19]）。計算の例: 入力 100万（8割がキャッシュ）と出力 2万で約 $0.46                                    |

dot と Duet が使った量は OpenCEO に届きません。利用状況の帯には、提供元の枠の減りとしてだけ出ます。受け箱を見に来るだけでも枠を使うので、間隔は2時間以上から始めます。

Muse の月額プランには、決める前に確かめることが2つあります。

- **学習への利用。** 月額は Contributor mode が最初から入っていて、内容が Meta のモデルの学習に使われる。切れる（公式 [20]）。従量の標準の料金では使われない（公式 [19]）。使うなら、ブリッジが起動のたびに `MUSE_CONTRIBUTOR_MODE=0` を渡す。`muse serve` に効くかは**未確認**。
- **規約。** 月額は「Muse Code CLI だけで使える」、スクリプトには API キーを、とある（公式 [20][21]）。`muse serve` を別のプログラムから動かしてよいかは書かれていない（**未確認**）。だから従量の API キーから始める。

## 11. リスク

| リスク                                                         | 備え                                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| PC をつないだ dot が、会社の記録や鍵を読む                     | 社長が自分で接続する。Custom Rules を「聞く」にする。別の Windows ユーザーを使う。終わったら切る |
| 外の社員の答えに、ほかの社員への指示が混ざる                   | 同僚の言葉として渡す。承認にしない（7.3）                                                        |
| 社長が「ほかの社員と同じ」と思い、止めたつもりで止まっていない | 画面に、向こうの画面で止めると書く。停止ボタンは出さない                                         |
| dot が取りに来ない                                             | 期限で「答えがありませんでした」と頼んだ人へ返す。最後に来た時刻を出す                           |
| dots・Duet の仕様が変わる（どちらも出て3か月以内）             | OpenCEO 側は受け箱だけにする。つなぎは設定文で、コードに埋めない                                 |
| 知らない提供元が Codex で動く                                  | 9.1 を先に直す                                                                                   |

## 12. だれが、何をするか

| 段階 | だれ                                                                    | 前に要るもの                  | 終わりの条件                                     |
| ---- | ----------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------ |
| 0    | 社長（設定だけ）                                                        | なし                          | 自律の社員が1日、上限の中で動く                  |
| 1    | 社長が接続し、社員1人が表を記録する                                     | PC を dot につなぐ社長の許可  | 第6節の表が埋まり、進むか止まるかが決まる        |
| 2    | OpenCEO 本体を担当する開発の社員1人。別の社員がレビューする             | 段階1の合格、社長の実装の依頼 | `gate` が通り、実機で1往復し、同僚にも答えが届く |
| 3    | 段階2と同じ社員                                                         | 段階2、Duet の用意            | 第8節の3つが確かめられ、1往復する                |
| 4    | Mind Atlas のブリッジを知る社員1人と、OpenCEO 本体の社員1人。順番に行う | Meta の契約か API キー        | 9.5 の実機の6つが通る                            |

- 新しい社員を雇う必要はありません。
- 段階2と段階4は、どちらも `company.ts` と `service.ts` の同じ所を触ります。同時に進めません。
- 段階2の担当は、Codex と Claude Code のどちらの社員でもできます。段階1の記録だけは、Codex の設定に慣れた社員が向いています。

## 13. 社長に決めてほしいこと

今、決めることは1つです。

> **この PC を dot につないで、段階1を試してよいか。**
> つなぐと、dot はこの PC のファイルとアプリを使えるようになります。いつでも切れます。

「いいえ」なら、段階0だけで進めます。Duet と Muse の判断は、段階1の結果のあとで足ります。

## 14. 出典

確認日はすべて 2026-12-20 です。

1. [Introducing dots](https://openai.com/index/introducing-dots/)
2. [Bringing dots to more people in ChatGPT](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/)
3. [dots: Computers and apps](https://learn.chatgpt.com/codex/dots/computers-and-apps)
4. [dots: Tasks and memory](https://learn.chatgpt.com/codex/dots/tasks-and-memory)
5. [dots: Message your dot](https://learn.chatgpt.com/codex/dots/channels)
6. [OpenAI Help Center: 20001530](https://help.openai.com/en/articles/20001530)
7. [dots: Controls](https://learn.chatgpt.com/codex/dots/controls)
8. [openai/codex](https://github.com/openai/codex) の `main`: `codex-rs/features/src/lib.rs`、`codex-rs/tui/src/dot/`
9. [Claude Duet](https://claude.com/resources/articles/claude-duet)
10. [Get started with Claude Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)
11. [Muse Code](https://dev.meta.ai/docs/muse-code)、[Permissions](https://dev.meta.ai/docs/muse-code/permissions)、[Configuration](https://dev.meta.ai/docs/muse-code/configuration)
12. [meta-models/muse-code-sdk](https://github.com/meta-models/muse-code-sdk)
13. 同リポジトリの `schema/msp/msp.d.ts`（`SessionStartParams`・`SessionConfig`・`ApprovalMode`）
14. [Agents API](https://developers.openai.com/api/docs/guides/agents-api/overview)
15. [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview)
16. [Long-running work](https://learn.chatgpt.com/docs/long-running-work)
17. [Claude Code: Remote Control](https://code.claude.com/docs/en/remote-control)
18. [MSP: Approvals](https://meta-models.github.io/muse-code-sdk/1.5/guides/msp-concepts/approvals/)
19. [Meta Model API: Pricing](https://dev.meta.ai/docs/pricing-rate-limits)
20. [Muse Code: Subscriptions](https://dev.meta.ai/docs/muse-code/subscriptions)
21. [Muse Code: Authentication](https://dev.meta.ai/docs/muse-code/auth)
