# 会社を PC に入れる

English: [company-setup.md](company-setup.md).

Codex があるだけの Windows の PC で、本物の会社を起こす手順です。判断は [ADR 0152](../decisions/0152-a-company-on-a-pc-with-codex-only.md) にあります。

**確かめたことと、確かめていないことは最後に書いてあります。これまで何も入れたことのない PC での通し確認は、まだしていません。**

## 要るもの

| 要るもの                                          | 理由                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| Windows 11、PowerShell、Git                       | 起動の仕組みは Windows でだけ使っています。                               |
| Node.js `24.19.0`（corepack が付いています）      | `.node-version` の版です。                                                |
| Codex（デスクトップアプリか CLI）、サインイン済み | OpenAI の契約の社員は `codex app-server` を通して働きます。               |
| ネットワーク（install と初回の起動）              | パッケージを npm から入れます。そのあと呼ぶのは、モデルの提供元だけです。 |

要らないもの：Claude Code（Codex と Claude Code のどちらか一方で足ります）、Python、R10、Desktop Task Memory、データベース、Docker、こちらのクラウドのアカウント。

## 手順

**1. 2つのフォルダを隣に置く。**

```powershell
git clone https://github.com/openceo2025/openceo.git
git clone https://github.com/openceo2025/mind-atlas.git
```

Mind Atlas は、OpenCEO の隣の `mind-atlas` か `mind_atlas` を探します。別の場所なら `MIND_ATLAS_DIR` で指定します。

**2. Mind Atlas のパッケージ。** pnpm ではなく npm で入れます。

```powershell
cd mind-atlas
npm install
cd ..
```

**3. OpenCEO のパッケージ。**

```powershell
cd openceo
corepack pnpm install --frozen-lockfile
```

**4. この PC で起こせるかを確かめる。** 読むだけです。入れることも、起動することも、変えることもしません。

```powershell
corepack pnpm run company:doctor
```

各行は `[ok]`・`[missing]`・`[optional]` のどれかです。`[missing]` の行には、打つコマンドが出ます。`[optional]` は、無くてもよいものです。

**5. 起動する。**

```powershell
corepack pnpm run company
```

初回は、オフィスを build し、道具のパッケージ2つ（`agent-desktop` 1.2.0、`@colbymchenry/codegraph` 1.6.2）を `artifacts/run-tools` に入れるので、数分かかり、ネットワークが要ります。そのあと <http://localhost:3000/> でオフィスが開きます。Ctrl+C で全部止まります。

## ほかの人のネットワークにある PC で使うとき

勤務先の PC では、3つの設定が大事です。手順5の前に、そのウィンドウで設定します。

```powershell
$env:OPENCEO_PHONE = "off"
$env:OPENCEO_UPDATE_TOOLS = "0"
```

- `OPENCEO_PHONE=off` — LAN の上に、スマホ用の HTTPS の入口を開けません。全部が `127.0.0.1` だけで待ち受けます（オフィス 3000、Mind Atlas 5173、ブリッジ 8787）。設定しないと、オフィスに出る番号でペアリングしたスマホのために、ポート 3443 で入口を開けます。
- `OPENCEO_UPDATE_TOOLS=0` — 起動のとき、Claude Code の `winget upgrade` をしません。
- `OPENCEO_DATA_DIR` — 会社の記録を置く場所。設定しないと `~/.openceo` です。

**記録は、その仕事の持ち主のデータです。** 勤務先の PC では、勤務先のものです（社員との会話、記憶、承認、ノート）。その PC にとどめます。OpenCEO を開発している PC へコピーしません。ある会社の業務の手順・データ・タスクを、この公開リポジトリに入れません。その会社の非公開のリポジトリに置きます。

## 足せるもの

| 足すもの                                                                                                                      | 得られるもの                                   | ほかに要るもの |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------- |
| Claude Code（サインイン済み）                                                                                                 | Anthropic の契約の社員                         |                |
| [Desktop Task Memory](https://github.com/openceo2025/desktop-task-memory) を OpenCEO の隣に clone、または `OPENCEO_ASTRA_DIR` | 見ていた作業から学んだ知識を、仕事の実行に渡す | Python         |
| R10 を OpenCEO の隣に `r10` として置く、または `OPENCEO_R10_DIR`（公開していません）                                          | R10 の記憶、ペット、受け口                     | Python         |

起動のとき、どれが ON かを言います。

```text
[features] R10 memory: off (no R10 folder on this PC; OPENCEO_R10_DIR names one)
[features] Desktop Task Memory knowledge: off (no folder on this PC; OPENCEO_ASTRA_DIR names one)
```

## 確かめたこと、確かめていないこと

確かめたこと（2026-12-06、OpenCEO を開発している PC で）：

- Python が無く、隣に R10 も Desktop Task Memory も無い状態にして、起動の準備を実行しました。止まらずに終わり、両方が off だと言いました。
- 録画のブリッジと空いているポートを使い、`OPENCEO_PHONE=off` でオフィスを起動しました。待ち受けは `127.0.0.1` だけで、スマホ用のポートには何も開きませんでした。
- `node_modules/.corepack-bin` が無いフォルダで gate を実行し、gate がそれを作って最後まで通りました。
- テスト：そういう PC では、仕事の実行に渡す道具が4つではなく2つになり、失敗しないこと。Codex だけの PC を、確かめのコマンドが「起こせる」と言うこと。Mind Atlas と Desktop Task Memory を、clone したときの名前で見つけること。

確かめていないこと：

- これまで何も入れたことのない PC で、手順1から5を通すこと。
- Enterprise のワークスペースの管理された設定の下での Codex と、管理された PC での Codex の Windows サンドボックスの最初の初期化。
- 社内プロキシの下での install。
- それぞれを、その会社の決まりが許すかどうか。これは、その会社が決めることです。

手順が止まったときは、出た行と `company:doctor` の出力が、issue に要るものです。名前、アドレス、勤務先のものは入れないでください。
