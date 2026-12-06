# 0152. Codex だけの PC で会社を起こす

- Status: Accepted
- Date: 2026-12-06
- Task: CO-133
- Relates to: [0049](0049-owner-room-and-company-through-mind-atlas.md)、[0057](0057-phone-on-the-home-wifi.md)、[0151](0151-a-public-repository.md)

## Context

オーナー（2026-12-06）：公開した OpenCEO を勤務先の PC に入れて使う。その PC にあるのは Codex（Enterprise）で、Claude Code はない。

公開したリポジトリをまっさらな PC で起動しようとすると、次のところで止まることが分かった。

1. **起動が Python・旧 R10・Astra を必須にしていた。** `scripts/prepare-default-tools.mjs` は、Python が無い、または隣に `r10` と `r10_conpe/astra` のフォルダが無いと例外を投げ、会社は起動しなかった。旧 R10 は公開していない。Astra は Desktop Task Memory という名前で公開しているが、フォルダの名前が違う。
2. **社員の実行ごとに Python を呼んでいた。** サーバーは、仕事の実行に渡す道具を決めるたびに `python` を起動し、無ければ実行が失敗した。
3. **Mind Atlas のフォルダの名前。** 起動は隣の `mind_atlas` だけを探す。公開リポジトリを clone すると、フォルダは `mind-atlas` になる。
4. **スマホの入口。** オフィスは起動のたびに、LAN の上に HTTPS の入口を開ける。LAN のアドレスが無い PC では、オフィスが起動しない。勤務先のネットワークには、入口を開けたくない。
5. **何が足りないかが分からない。** 足りないものは、起動して止まったところで1つずつ分かるだけだった。
6. **README の手順どおりに打つと止まる。** `corepack enable --install-directory node_modules/.corepack-bin pnpm` は、そのフォルダが無いと `ENOENT` で止まる（Node.js 24.16.0 に付いている corepack で確かめた）。clone した直後には、そのフォルダは無い。

## Decision

1. **R10 の記憶と Desktop Task Memory の知識は、あれば使い、無ければ使わない。** 「ある」とは、OpenCEO が実行するスクリプト（`tools/r10_memory_mcp.py`、`tools/r10_knowledge.py`）がそこにあること。フォルダだけがあってスクリプトが無いときは、無いものとして扱う（毎回の実行を失敗させない）。起動時に、どちらが ON でどちらが off かを1行ずつ言う。旧 R10 のペットと受け口は、R10 があるときだけ起動する。
2. **Desktop Task Memory は、公開された名前でも見つける。** 隣の `r10_conpe/astra`（開発しているフォルダ）、次に `desktop-task-memory`（clone したときの名前）。`OPENCEO_ASTRA_DIR` が別の場所を指せるのは、これまでどおり。
3. **Python は、それを使う道具があるときだけ要る。** R10 も Desktop Task Memory も無い PC は、Python なしで起動する。サーバーは Python を1回だけ探し、無ければ、Python が要る2つの道具を渡さない。CodeGraph と管理されたデスクトップの2つは、これまでどおり渡す。
4. **Mind Atlas は、`mind_atlas`、次に `mind-atlas` で探す。** `MIND_ATLAS_DIR` が勝つのは、これまでどおり。
5. **`OPENCEO_PHONE=off` で、スマホの入口を開けない。** LAN のアドレスも証明書も要らず、オフィスはその PC の中（`127.0.0.1`）だけで動く。サーバーには入口のポートを渡さないので、ペアリングの番号は出ない（出しても行き先がない）。既定は、これまでどおり入口を開ける。
6. **`corepack pnpm run company:doctor`。** その PC で会社を起こせるかを、起こす前に言う。Windows、Node.js、OpenCEO のパッケージ、Mind Atlas、Codex、Claude Code、Desktop Task Memory、記録の場所を見て、`[ok]`・`[missing]`・`[optional]` と、足りないときに打つコマンドを出す。読むだけで、入れることも、起動することも、変えることもしない。Codex と Claude Code は、どちらか一方があれば足りる。両方無いときだけ、両方を `[missing]` にする。Node.js は、同じメジャーで少し古いだけなら `[optional]`（会社は動く。厳密な版を求めるのは gate）、メジャーが古いときに `[missing]`。
7. **gate は、`pnpm` の実行ファイルを自分で作る。** 見つからないとき、`node_modules/.corepack-bin` を作ってから corepack に書かせる。clone した直後は `install` と `gate` の2つで足りる。会社の起動は、この実行ファイルを使わない（オフィスの build は、自分を動かしている pnpm を使う）ので、`company:doctor` はこれを求めない。
8. **手順は [会社の PC に入れる](../development/company-setup.md) に書く。** 確かめたことと、確かめていないことを分けて書く。

## Consequences

- R10 も Desktop Task Memory も無い会社の社員は、その2つの道具を持たない。仕事はできるが、R10 の記憶と、画面の操作から学んだ知識は使えない。
- R10 のフォルダがあるのに Python が無い PC では、これまでどおり起動が止まる（R10 のペットが Python を要るため）。
- 勤務先の PC の `~/.openceo`（`OPENCEO_DATA_DIR`）にできる記録は、勤務先のデータである。開発する PC へ持ち出さない（[ADR 0151](0151-a-public-repository.md)）。
- 初回の起動は、道具のパッケージ2つ（`agent-desktop` 1.2.0、`@colbymchenry/codegraph` 1.6.2）を npm から `artifacts/run-tools` に入れる。ネットワークが要る。
- **まっさらな PC での通し確認は、まだしていない。** 確かめたのは下の Verification にあるものだけである。Codex Enterprise の管理された設定、管理された PC での Codex の Windows サンドボックスの初期化、社内プロキシの下での install は、確かめていない。

## Verification

- `tests/optional-tools.test.mjs`：どちらのフォルダも無い PC では両方が無いこと。スクリプトがあるものだけが「ある」こと。Desktop Task Memory を公開の名前で見つけ、開発のフォルダが先であること。変数が別の場所を指せること。Mind Atlas を2つの名前で見つけること。
- `packages/integrations/company/src/default-tools.test.ts`：R10 も Desktop Task Memory も無いと、渡す道具は CodeGraph と管理されたデスクトップの2つで、失敗しないこと。Python が無いと、Python が要る2つを渡さないこと。
- `tests/company-doctor.test.mjs`：Codex だけの PC は起こせること。Claude Code だけでも起こせること。どちらも無いと起こせないこと。Mind Atlas が無い、またはパッケージが入っていないと起こせず、打つコマンドを言うこと。
- 2026-12-06、開発の PC で、Python が無く、隣に R10 も Desktop Task Memory も無い状態にして、起動の準備（`prepareDefaultTools`）を実行した。例外なく終わり、`R10 memory: off`、`Desktop Task Memory knowledge: off` と言った。
- 2026-12-06、開発の PC で、録画のブリッジと空いているポートを使い、`OPENCEO_PHONE=off` でオフィスを起動した。待ち受けは `127.0.0.1` のそのポートだけで、スマホ用のポートには何も開かなかった。`/api/company` は答えた。
- 2026-12-06、`node_modules/.corepack-bin` が無い作業フォルダで `corepack pnpm run gate` を実行し、gate がそれを作って最後まで通った。
