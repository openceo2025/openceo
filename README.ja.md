# OpenCEO

[English](README.md)

OpenCEO は、自分の PC の上で動く AI 社員の会社です。あなたがオーナーです。社員はそれぞれ名前と机を持ち、会話をまたいで続く記憶を持ちます。仕事は本物です。社員の1回の仕事は、あなたのプロジェクトのフォルダで Codex か Claude Code を実行することで、OpenCEO がそれを始め、見守り、許可を求められたら止めてあなたに聞き、あとで続きをさせます。画面の2Dオフィスは、裏側が記録したことだけを映します。

**いまはアルファ版です。** 1人が Windows 11 で毎日使いながら作っています。頼る前に[いま動くもの](#いま動くもの)を読んでください。

## なぜ作っているか

社員はモデルではありません。社員は続いていく記憶で、仕事をするモデルと道具は机の設定、だれに払うかは契約（派遣元）です。机を Codex から Claude Code に替えても、社員も記憶もプロジェクトもそのままです。どのモデルが座っても変わらない決まりごと、つまり、だれが何をしてよいか、何にオーナーの許可が要るか、何を覚えておくか、オーナーに何が見えるか、がこの製品です。

## 4つのリポジトリ

| リポジトリ                                                      | 何か                                                                                                            | OpenCEO でのいまの使い方                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **OpenCEO**（ここ）                                             | 部屋、社員、決まり、予定、許可                                                                                  |                                                                          |
| [Mind Atlas](https://github.com/openceo2025/mind-atlas)         | 人とエージェントが共有する木の形のノートと、この PC で Codex と Claude Code を動かして記録するブリッジ          | 必須です。社内の社員の実行はこのブリッジを通り、社員のノートもここです   |
| [Qolony](https://github.com/openceo2025/qolony)                 | LAN で使う、チーム・タスク・工数・進捗・評価の管理                                                              | まだつながっていません。チーム・プロジェクト・タスクの正本にする予定です |
| [R10 Astra](https://github.com/openceo2025/desktop-task-memory) | ふだんの画面操作から手順を覚えて、同じ仕事をくり返す Windows のエージェント（Desktop Task Memory の名前で公開） | 覚えた知識を社員が読めます。画面の操作はまだつながっていません           |

## いま動くもの

| 分野          | 動く                                                                                                                                                                                                                                                        | 動かない                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 社員          | [外の社員（ChatGPT dot・Claude Duet）の受け箱](docs/decisions/0180-outside-employees.md)、採用、机、チーム、プロジェクト、1人との会話と全員への会話、社員どうしの質問                                                                                       |                                                                                                                                    |
| 本物の仕事    | Mind Atlas のブリッジを通した Codex（`codex app-server`）と Claude Code の実行。実行ごとに作業フォルダを分けます                                                                                                                                            | 各社の Agent SDK や API を直接呼ぶこと                                                                                             |
| 許可          | 許可を求めた実行は止まってオーナーを待ちます。オーナーは、OpenCEO にすべて許可させることもできます。オーナーしか通せない確認（人間確認やログイン）が出たアカウントは、オーナーが外すまで全員が触らず、投稿もしません                                        | 支払い・出金・ストア公開に結びついた許可（その経路自体がありません）                                                               |
| 仕事を続ける  | 予定、利用枠が切れたあとの自動の続きとリーダーへの引き継ぎ、オーナーの停止、忙しいあいだの伝言、全員が止まったときの再起動予約、オーナーの判断を1問とボタンで聞くこと、朝と夜の3行の報告、決まった間隔で OpenCEO が起こす自律的社員                         | 自律的社員が本物のモデルでどう動くかは、まだ確かめていません（テストで確かめたのは、起こす・起こさないの決まりと報告です）         |
| 記憶          | 社員のメモと会社の会話ログ。`~/.openceo` と Mind Atlas に置きます                                                                                                                                                                                           |                                                                                                                                    |
| オフィス      | canvas 2D の部屋。机が増えたら下へ延ばせます。部屋を足して、社員・チーム・秘書を部屋ごとに分け、扉で行き来できます。ロビーでは全部の部屋を見渡せ、あなたを待っているものが1列に並び、総合窓口に秘書を置けます。LAN の中のスマホから、番号でつないで使えます | ロビーの窓に子供部屋を並べること（設計だけ）。複数のオーナーのアカウント。本人確認は、開発用の仮のものとスマホのペアリングだけです |
| 利用状況      | 各プランの枠の残り（提供元が返すものだけ）                                                                                                                                                                                                                  | お金の台帳。費用と残高は、監査できる形では記録していません                                                                         |
| Control Plane | オフラインの縦切り（コマンド、ワークフロー、fixture のエージェント、版つきのイベント、投影）と、ローカルの PostgreSQL・Temporal 版                                                                                                                          | GitHub App、Godot、Stripe、Cloudflare。Daytona とモデル提供者は、記録を再生するだけのアダプターです                                |
| 動く環境      | Windows 11                                                                                                                                                                                                                                                  | macOS と Linux での会社の起動（試していません）                                                                                    |

テストが通ることは、テストが調べた性質の証拠です。提供元の動作、安全性、役に立つかどうかの証明ではありません。

## 外の社員

**本人の会話**　成人会社の社長は [本人モード](docs/decisions/0181-native-conversations.md) で [PC からの手渡し](docs/decisions/0183-desktop-conversation-panel.md) を使えます。[Duet の下書き窓口](docs/development/duet-through-openceo.md) は許可対象と期限を指定して登録します。宛先なしの下書きだけでは起動せず、接続担当が本人の会話で一度だけ合図します。結果が不明なときは同じ依頼 ID を照合し、手渡しを重ねたり通常の Claude Code に代行させたりしないでください。右欄の額は接続担当の確認時点の記録です。自動取得はせず、受付には依頼別の確認が必要です。

### 旧方式の受け箱

採用で ChatGPT dot または Claude Duet を選び、会社の記録やリポジトリの外に社員ごとに専用の空フォルダを用意します。「受け箱・直近の回答」で案内をコピーできます。依頼はクラウドに渡り得ます。機密を含めず、回答は未検証として扱ってください。

**Duet をつなぐ前に**、この PC から通常の会社 API を使うと社長扱いになることに注意してください。Remote Control では専用の受け箱の Claude Code セッションだけを使い、見つからなければ中止します。会社 API や OpenCEO の作業フォルダは使いません。[手動モードの試験](docs/development/outside-agents-plan.md)では毎回、送信と新規保存に別々の確認が必要でした。別の試験で、指揮担当は Claude Code のセッション内予定による初回の巡回と自動受領を確認しました。長期運転と再起動後の復帰は未検証です。

## 試す

**1. 検査（オフライン）。** アカウントは要りません。Node.js 24.19.0 と corepack が要ります。

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm run gate
corepack pnpm run demo:smoke
```

`gate` は、リポジトリの検査、lint、全パッケージの型検査・テスト・ビルド、オフラインの縦切りを順に行います。ネットワークを使うのはインストールだけです。

**2. 録画で動くオフィス。** アカウントは要りません。先に 1 を実行してください（パッケージがビルドされます）。社員は手書きの録画3本で答え、オフィスにもそう表示されます。

```powershell
$env:OPENCEO_COMPANY_BRIDGE = "recorded"
corepack pnpm --filter @openceo/web run dev
```

<http://127.0.0.1:3000/> を開きます。

**3. 本物の会社。** Windows と、このフォルダの隣に置いた [Mind Atlas](https://github.com/openceo2025/mind-atlas)（`mind-atlas` か `mind_atlas`。別の場所なら `MIND_ATLAS_DIR` で指定。依存は `npm install` で入れます）、それに、サインイン済みの Codex か Claude Code のどちらかが要ります。Python、R10、Desktop Task Memory は、あれば使い、無くても動きます。

```powershell
corepack pnpm run company:doctor
corepack pnpm run company
```

`company:doctor` は読むだけで、この PC で会社を起こせるか、足りないなら何を打てばよいかを言います。Codex だけの PC に入れる手順と、勤務先の PC での設定（`OPENCEO_PHONE=off` で LAN に何も開けません）は、[会社を PC に入れる](docs/development/company-setup.ja.md) にあります。

Mind Atlas のブリッジ、Mind Atlas、オフィスが起動し、ブラウザでオフィスが開きます。くわしくは[ローカルセットアップ](docs/development/setup.md)、[スマホ](docs/development/phone.md)、[再起動](docs/development/restart-company.md)を見てください。これまで何も入れたことのない PC での通し確認は、まだしていません。代わりに確かめたことは、下の手順のページの最後にあります。

## どこに何があるか

```text
apps/web                         オフィス（canvas 2D）と API
packages/integrations/company    会社：社員、会話、許可、予定
packages/integrations/mind-atlas Mind Atlas のクライアント
scripts/company.mjs              ブリッジ、Mind Atlas、オフィスの起動
packages/domain, contracts,
  application, workflows,
  database, apps/api, apps/worker Control Plane の縦切り（Fastify、Temporal、PostgreSQL）
docs/decisions                   120本あまりの決定の記録（ほとんど日本語）
tasks/backlog.json               すべてのタスクと、その範囲と証拠
```

このリポジトリには2つのものがあります。毎日使っているのは会社（`packages/integrations/company`、`apps/web`）です。Control Plane の縦切りは、会社が移っていく先の、長く持つ設計です。その中核の制約は [AGENTS.md](AGENTS.md) と[全体アーキテクチャ](docs/architecture/overview.md)にあります。

Codex を作っている方へ：OpenCEO が `codex app-server` をどう使っているか、何が分からなかったかを [Codex の技術者向けのメモ](docs/for-codex-engineers.md)に書きました。

## 安全

- すべて、この PC の中だけで待ち受けます。例外はスマホ用の入口で、LAN の中だけです。オフィスに出る番号でペアリングした端末しか入れません。
- 社員の実行は、プロジェクトごとに決めたサンドボックスの設定と許可の方針で始まります。オーナーなしでしてはいけないことは、オフィスで聞かれます。
- 記録はリポジトリの外、`~/.openceo`（`OPENCEO_DATA_DIR`）に置きます。
- 本番の認証情報、個人情報、決済情報は入れないでください。[SECURITY.md](SECURITY.md) を見てください。

## ライセンス

OpenCEO は `AGPL-3.0-only` です。[LICENSE](LICENSE) と [NOTICE.md](NOTICE.md) を見てください。書面での合意があれば、別の条件も可能です（[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)）。コントリビューションには [CLA](CLA.md) が要ります。名前は [TRADEMARKS.md](TRADEMARKS.md) の対象です。
