# 0049. 社長室を元のオフィスの上に作り、社員は Mind Atlas のブリッジを通して働かせる

- Status: Accepted
- Date: 2026-10-04
- Relates to: [0036](0036-office-renderer.md)、[0038](0038-personas-agencies-and-employments.md)、[0041](0041-web-composes-the-transport.md)、[0044](0044-mind-atlas-read-only-overlay.md)
- Supersedes: none（ADR 0044 の「書き込みは範囲外」に対して、会社の経路だけを例外として決める）

## Context

所有者が決めた OpenCEO の形は、次のとおりです。

- 自己改善する AI 組織です。憲法（`docs/constitution-draft.md`、所有者承認済み）は、自己改善でも書き換えられない規則を定めます。
- 作業の背骨は Mind Atlas です。プロジェクト、進捗、タスクのカード、エージェントへの文脈、そして Claude Code・Codex・ローカル AI を動かすブリッジがあります。
- OpenCEO は人間のための窓口です。ドット絵のオフィスで社員が見え、社長が社員と話します。主な端末はスマホで、入力はキーボードの音声入力です。

Codex による作り直し（`codex/founding-room-2026-10-04` に保存）は、元のゲームを79行の四角い部屋と HTML のフォームに置き換えていました。所有者はこれを改悪と判断しました。固定のフォームが並び、UI が下へ積み重なり、歩く手触りが失われたからです。

社員の定義も所有者が決めています。

- 社員の正体は、名前と見た目を持つ、連続した記憶です。
- 派遣元は支払いの契約です。道具（Claude Code / Codex）は、派遣元ごとに使ってよいものが決まります。たとえば OpenAI の社員は Claude Code を使いません。DeepSeek は Claude Code を使えます。
- 社員ごとのトークン使用量が見えます。
- 接続が切れても、それは「今は働けない」ということです。解雇ではありません。

## Decision

### 1. 元のゲームの上に社長室を作る

元のエンジン（`apps/web/src/office`、ADR 0036）を土台に戻します。地図・タイル・A/B ボタン・番号付きの選択肢・メニュー枠の仕組みは、そのまま使います。

- 開始地図を社長室にします。机・PC・空の額縁は、タイル（`frame`、`table`）と地図上の「物」（`objects`）として置きます。
- 額縁が空なのは意図です。企業理念は社長があとで入れます。
- 社員は、雇われた人だけが部屋に立ちます。fixture の雇用や台本は、社長室では再生しません。
- 採用はメニューの「社員を迎える」から始めます。入口に、ランダムな候補（名前と見た目）が来ます。社長は話しかけて、派遣元と道具を選び、迎えます。フォームは作りません。
- 会話は、元の会話パネルの中に入力欄を1つ開いて行います。スマホのキーボードのマイクが、そのまま入力手段になります。

### 2. PC は Mind Atlas を別のタブで開く

Mind Atlas はノートブックを自分のオリジンのブラウザストレージに保存しています。そのため iframe で埋め込むと、ストレージが分割されて空の写しが表示されます。

同じタブで切り替える方法も試しました。しかし Mind Atlas は、スマホ（`pointer: coarse` かつ幅 980px 以下）でブラウザの「戻る」を押さえています。誤って閉じないためです。そのため、オフィスから来た社長が戻れません。

- PC を使うと、Mind Atlas（既定 `http://127.0.0.1:5173/`）を名前付きのタブ（`openceo-mind-atlas`）に開きます。オフィスは元のタブに残ります。もう一度 PC を使うと、同じタブを使います。
- ブラウザが新しいタブを拒んだときだけ、このタブで移動します。そのために、立っていた位置を `sessionStorage` に残してから開きます。読み込み直すと、社長は PC の前に立っています。
- 行き先は、このマシン上の http(s) だけを受け付けます。それ以外の値は既定値に戻します。
- Mind Atlas の画面に「オフィスに戻る」を置くには、Mind Atlas 側の変更が必要です。この決定には含めません。

### 3. 会社の記録は OpenCEO のファイルに持つ

`packages/integrations/company`（`@openceo/integration-company`）を作ります。

- 保存先は `OPENCEO_DATA_DIR`（既定 `~/.openceo`）の下の `companies/<id>/` です。中身は、社員のプロフィール・追記型の記憶（`memory.jsonl`）・セッション・トークン合計・会話（turn）です。書き込みは、一時ファイルを作ってから rename します。
- 社員ごとに「部屋」フォルダを持たせます。そこに `CLAUDE.md` / `AGENTS.md`（自己紹介と最近の記憶）と `CONSTITUTION.md` を置きます。Claude Code と Codex は、作業ディレクトリのこれらを自分で読みます。
- 派遣元と道具の組み合わせの規則は、`packages/domain/src/company.ts` に純粋関数として置きます。

### 4. 社員は Mind Atlas のブリッジを通して働く（ADR 0044 に対する例外）

ADR 0044 では、書き込みを範囲外にしていました。この決定では、**会社の会話に限って**ブリッジで run を開始します。

- ブラウザはブリッジに触れません。ブラウザが呼ぶのは、同一オリジンの `/api/company/*`（Next.js の route handler）だけです。ブリッジへの接続は、サーバー側の `HttpBridge` だけが行います。宛先は loopback に限ります。
- 会話は読み取り専用で動かします。
  - Codex：`sandboxMode: read-only`、`approvalPolicy: never`
  - Claude Code：`permissionMode: default` で、承認要求はすべて自動で拒否します。質問には空で答えます。
- Codex は、ブリッジが `codex-app-server` 経路を available と報告したときだけ使います。run が `route_fallback` の警告を出したら、その場で中断し、失敗として記録します。
- まだ経路がない派遣元は、理由つきで「今は働けない」と表示します。対象は OpenAI API で動かす Codex と、GLM です。社員は消しません。
- 資格情報は OpenCEO に置きません。API キーや DeepSeek のトークンは、Mind Atlas 自身の環境変数から Mind Atlas が読みます。OpenCEO が送るのは、`authMode` と、DeepSeek の場合の `baseUrl` だけです。
- トークン使用量は、ブリッジが報告した値だけを足します。報告がなければ「未確認」と表示し、推定値を作りません。

### 5. どのオフィスを出すか

`NEXT_PUBLIC_OPENCEO_SOURCE` で選びます。

| 値                       | 表示されるもの                       |
| ------------------------ | ------------------------------------ |
| 未設定、または `company` | 社長室                               |
| `mind-atlas`             | ADR 0044 の読み取り専用オーバーレイ  |
| `events`                 | 台本、または Control Plane の stream |

### 6. 会社は、この PC からだけ使える

> 2026-10-10: [ADR 0057](0057-phone-on-the-home-wifi.md) が置き換えました。同じ Wi-Fi の、PC でペアリングしたスマホからも使えます。

まだサインインの仕組みがありません。そして会話は、社長の契約枠を使います。そのため `/api/company/*` は、次の条件を満たす依頼だけに答えます。

- `Host` が `localhost`、`127.0.0.1`、`[::1]` のどれかであること。`next dev` は既定で LAN にも開きます。また route handler に渡る URL は `localhost` に書き換えられます。そのため、URL ではなく `Host` を見ます。
- 何かを変える依頼（POST）は、`Origin` がこの PC のものであり、かつ `content-type: application/json` であること。社長がたまたま開いている別のサイトは、`localhost` に plain text の POST なら黙って送れます。しかし JSON は事前確認なしには送れず、この PC の `Origin` を名乗ることもできません。

スマホから使うには、サインインと、PC までの経路（LAN、トンネルなど）を別に決める必要があります。スマホから見た `127.0.0.1` はスマホ自身なので、PC の Mind Atlas も同じ問題を抱えます。

## Consequences

- `BOUNDARY-002` の例外に `packages/integrations/company/**` を足します。web 層が使うのは次の2つの入口だけです。
  - `./client`：同一オリジンへの `fetch` だけを行います。
  - `./server`：route handler だけが import します。
- Codex の安全でない旧経路（Windows のサンドボックス初期化に失敗すると `danger-full-access` で再試行する）は、Mind Atlas 側に残っています。OpenCEO は app-server が使えないと Codex を動かさないので、この経路には入りません。ただし Mind Atlas 側の修正は、所有者の許可を得てから別に行います。
- 会社の記録はローカルのファイルです。台帳（LED-001）や PostgreSQL の outbox とは、まだつながっていません。費用は監査可能な形で記録されません。
- 会話は読み取り専用です。社員がファイルを書く・コマンドを実行するといった「実作業」を許すには、承認の設計（INV-007）とあわせて別の決定が必要です。
- 生成ファイル（`tiles.png`、`characters.png`）は、`scripts/generate-office-assets.mjs` から作り直します。

## Alternatives considered

- **Codex の四角い部屋を直して使う。** 元のゲームの地図・メニュー・会話の手触りを、作り直すことになります。所有者が改悪と判断した点そのものなので、採用しません。
- **Mind Atlas を iframe で埋め込む。** ストレージが分割され、ノートブックが空に見えます。
- **ブラウザから直接ブリッジを呼ぶ。** CORS とリモート操作の危険があります。また、ADR 0041 の「web 層は network に直接触れない」に反します。
- **OpenCEO の Control Plane（PostgreSQL / Temporal）に会社を載せる。** 将来の正道です。ただし、所有者が今すぐ触れる状態にはなりません。ファイルの記録は、後で移すことを前提にした一時的な正本です。

## Verification

次がオフラインで通ること。

- `pnpm --filter @openceo/domain run test`：派遣元と道具の規則、候補の抽選。
- `pnpm --filter @openceo/integration-company run test`：
  - 雇用、記憶、会話の開始・追従・完了。
  - 承認の自動拒否。
  - `route_fallback` による中断。
  - 届かない派遣元の理由表示。
- `pnpm --filter @openceo/web run test`（`company.test.ts`、`company-room.test.ts`）：
  - 社長室に雇った人だけが立つこと。
  - PC が位置を残してから Mind Atlas を開き、読み込み直すと同じ位置に立つこと。
  - 候補を呼び、迎えると会社に依頼が届くこと。
  - 会話・未読の返事・履歴・働けない理由が表示されること。
- 生きているブリッジでの確認（手動）：社員に話しかけ、返事が会話パネルに出ること。その会話が社員の記憶に追記されること。
