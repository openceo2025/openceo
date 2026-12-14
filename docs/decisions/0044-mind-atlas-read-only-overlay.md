# 0044. Mind Atlas のローカル run を、Mind Atlas に触れずに読み取り専用でオフィスへ重ねる

- Status: Accepted
- Date: 2026-09-13
- Relates to: [0038](0038-personas-agencies-and-employments.md)、[0039](0039-browser-stream-transport.md)、[0041](0041-web-composes-the-transport.md)、[0042](0042-first-agent-provider.md)
- 一部の更新: model を図鑑の ID に変換する部分は [0158](0158-catalogue-models-from-the-bridge.md) でなくなりました。Mind Atlas が記録したモデル名をそのまま出します。

## Context

`AGENTS.md` は Mind Atlas を別システムとし、「参照・変更・統合を暗黙に行わない」と定めています。この ADR は、その統合を**明示的に**、しかも範囲を絞って行う決定です。きっかけは、所有者から「Mind Atlas に触れないことを条件に、OpenCEO をかぶせてみてほしい」という依頼がありました。

Mind Atlas のローカルモードは、OpenCEO に欠けている「本物のエージェント実行」を既に持っています。ローカルのブリッジ（既定で `127.0.0.1:8787`）が Codex と Claude Code を実際に動かし、run を記録しています。調べた時点で実 run は54件あり、モデル別では `gpt-5.6-sol` 17、`claude-opus-5` 16、`gpt-5.6-luna` 12 でした。manifest には provider・model・authMode・effort があり、ADR 0038 の「人格 × 派遣元 × 力の入れ方」にそのまま対応します。

読み取りに使える面を実際に確かめました。

- `GET /api/agent-runs`、`GET /api/agent-runs/{id}/events`（SSE、`Last-Event-ID` / `since` で再開、終了した run は `event: end` で閉じる）は、保存済みデータを読むだけで何も書きません。
- 既読（`acknowledgedAt`）を書くのは `POST …/ack` だけです。
- ブリッジは他オリジンに `Access-Control-Allow-Origin: http://127.0.0.1:5173` を返すため、`:3000` の画面からブラウザで直接は読めません。

## Decision

**Mind Atlas のコード・設定・データには一切触れません。OpenCEO 側だけで、GET だけを使って重ねます。**

### 1. 経路

- ブラウザは同一オリジンの `/api/mind-atlas/*` を読みます。`next.config.ts` の rewrite が、**3つのパスだけ**を Mind Atlas に中継します: 一覧、1件、イベント。
- `apps/web/src/proxy.ts` が rewrite より先に動き、**GET と HEAD 以外、および許可した3形以外のパスを拒否します**。rewrite はメソッドを区別できないので、この門が無いと POST が素通りします。
- 中継先は `OPENCEO_MIND_ATLAS_ORIGIN` が設定されたときだけ有効です。

### 2. アダプタ

`packages/integrations/mind-atlas` を作ります。

- トランスポートのポートには `listRuns` と `openEvents` の**読み取り2つしかありません**。開始・停止・承認・回答・既読の手段が型にありません。
- run 識別子は Mind Atlas 自身のルートと同じ `^[A-Za-z0-9-]{6,80}$` で検査し、パスの組み立てに使える値を絞ります。
- 一覧を定期的に読み直し、run ごとに SSE を追います。進行中の run を優先し、同時に追う数を絞って一覧を読む余地を残します。

### 3. 翻訳

- **本文は捨てます。** プロンプト、応答、推論、コマンドライン、出力、差分、ファイル内容は OpenCEO のイベントに入りません（`INV-016`）。ツールの登録名だけは名前なので残します。
- 同じ意味の連続イベントは1つにまとめます（1回の応答は数十の `message_delta` です）。
- 終了は既存の `run.completed` / `run.failed` に翻訳します。`workItemId` には Mind Atlas の `requestNodeId` を使います。
- それ以外の進行中の状態には、新しい `agent.activity` を使います（下記）。
- イベント ID は Mind Atlas の run とイベント連番から作ります。再生し直しても同じ ID になり、重複除去が効きます（`INV-004`）。

### 4. 新しいイベント種別 `agent.activity`

既存の種別はどれも Control Plane が証拠を持つ事実です（ダイジェスト、自分のサンドボックスのパス、自分が持つ承認）。Mind Atlas の run についてはそれを持っていないので、証拠を装って既存の種別を埋めることはしません。代わりに「外から観測した作業の種類」を表す種別を1つ足します。

- `activity`: `starting` / `reasoning` / `responding` / `reading` / `editing` / `running_command` / `using_tool` / `waiting_for_approval` / `waiting_for_input`
- `tool`: ツールの登録名、または `null`

**証拠ではありません。** 描画には使ってよいですが、作業が行われた証明としては扱いません。

### 5. 誰として立つか

- 雇用 ID は `ma.<provider>.<authMode|unrecorded>.<model>` です。
- **プランは推測しません。** Mind Atlas は Claude について `subscription` / `api` しか記録せず、Codex については何も記録しません。したがって「Claude Pro」「ChatGPT Plus」などとは表示しません。
- model は図鑑の ID に変換します（`gpt-5.6-sol` → `gpt-5-6-sol`）。図鑑に無いモデルは「未登録」と表示し、パラメータを作りません。
- ネイティブアプリへ引き継ぎ中の run（`native_owned` など）は、ここで観測できる作業ではないので人物として描かず、件数だけを示します。

### 6. オフィス側は読み取り専用

重ねている間、オフィスでの承認や成果物の受け取りは**何も書き出しません**。オフィスで「承認」しても Mind Atlas は待ち続けるので、画面だけが食い違ってしまうからです。会話は「Mind Atlas で操作してください」と案内します。クレジットの fixture も、この間は表示しません。

## Consequences

- ADR 0041 の `BOUNDARY-002` の例外に `packages/integrations/mind-atlas/**` を1つ足します。web 層が見てよい integrations パッケージは、これで2つになります。
- **Mind Atlas の GET の形は約束された公開 API ではありません。** 形が変われば壊れます。録画形の再生テストを置き、壊れたら気づけるようにします。
- **ブリッジが止まっていれば何も映りません。** オフィスは「接続なし」と表示し、読み直しを続けます。後から Mind Atlas を起動すれば埋まります。
- **ライセンス:** Mind Atlas は AGPL-3.0 です。別プロセスを HTTP で読むだけで、Mind Atlas のコードは OpenCEO に取り込みません。Mind Atlas 自身の方針文書が求める「API やプロトコルで繋ぐ」境界に沿っています。
- **LAN への再公開に注意:** OpenCEO の開発サーバーは 127.0.0.1 にだけ置きます。LAN に開くと、中継を通して run の存在や状態が LAN から見えてしまいます（本文は運びませんが、run の一覧はそれ自体が情報です）。
- **書き込み（指示・承認・中断）はこの決定の範囲外です。** 実際にシェルが動き、サブスクリプションの枠を消費するので、必要になったら別の決定として扱います。

## Verification

- `pnpm --filter @openceo/integration-mind-atlas run test` が、翻訳（本文が漏れない、連番が連続する、再生で ID が一致する）と、クライアントが GET 以外を要求しないことを示すこと。
- proxy の判定を純関数としてテストし、POST と許可外パスが拒否されること。
- 生きているブリッジに対して、オフィスに人物が立ち、状態が変わり、Mind Atlas の既読状態が変わらないこと。
