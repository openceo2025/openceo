# 0146. 社員の Codex スレッドを社長の Codex アプリに出さない

- 状態: Accepted
- 日付: 2026-11-26

## 背景

社長（2026-11-25）:「openceo起因のcodex通知がやたら多くでるようになった。openceoからたのんだやつが通知でcodexのアプリに数字が未読通知として出るのはやめてほしい」

OpenCEO の社員の Codex 実行は、Mind Atlas の bridge が `codex app-server` の `thread/start` / `thread/resume` で走らせる。スレッドは社長と同じ `~/.codex` に、source `vscode`・originator `mind_atlas` の対話スレッドとして残る。Codex デスクトップアプリ（26.1117）はこれを一覧に出し、見ていないあいだにターンが終わると未読にする。bridge 側は最近変わっていない。

確かめたこと（codex-cli 0.162.0-alpha.17.2、2026-11-26、使い捨ての CODEX_HOME で実測）:

- `thread/archive` したスレッドは `thread/list`（既定）から消え、`archived: true` の一覧にだけ出る。
- アーカイブしたスレッドの `thread/resume` は「session ... is archived」で断られる。`thread/unarchive` のあとなら同じスレッド ID・同じ rollout ファイルで再開できる。
- アーカイブされていないスレッドの `thread/unarchive` は「no archived rollout found」のエラーになる。
- `ephemeral` のスレッドは rollout を残さないので、会話の続き（resume）に使えない。

## 決定

- OpenCEO は Codex の実行を頼むとき、bridge に `archiveCodexThread: true` を送る（`HttpBridge.startRun`）。
- bridge（Mind Atlas 242d78b）は Origin のない呼び出し元からだけこれを受け、実行の終わりを記録したあとでスレッドをアーカイブし、resume / fork の前にアンアーカイブする（失敗は「アーカイブされていない」として無視）。アーカイブの失敗は診断に残すだけで、実行の結果は変えない。
- 社長の `~/.codex/config.toml` も、Codex の保存先（CODEX_HOME）も変えない。Mind Atlas の画面から社長が自分で走らせる Codex は、これまでどおり一覧に残る。

## 結果

- 効くのは、OpenCEO と Mind Atlas の bridge を再起動したあと。
- 実行中のあいだは一覧に出て、終わるとアーカイブで消える。
- これまでにたまった社員のスレッドは、そのまま残る（消すかどうかは社長が決める）。
- テスト: OpenCEO は Codex の実行にだけ `archiveCodexThread` を付ける。bridge は終わったスレッドをアーカイブし、アーカイブ済みのスレッドを戻してから再開し、頼まれていない実行には触らない。

## 追記（2026-12-03）：アーカイブの前に既読にする

オーナー（2026-12-03）:「OpenCEO 経由でやったやつが Codex 側で未読通知として出てしまう。タスクバーのアイコンに数字が出ちゃう」

- アーカイブで一覧からは消えたが、Codex の状態の記録（`thread_read_receipts`）には未読の印が残り、アプリの未読の数に数えられていた。11/26 以降のアーカイブ済みの社員のスレッドも、すべて未読のままだった。
- Codex app-server には、試験中の `thread/readState/update`（`operation: { type: "read" }`、`expectedRevision`）がある。版の印は、ターンの終わり（`turn/completed`）の直前に届く `thread/readState/changed` に入っている。codex-cli 0.171.0-alpha.13.2 で、本物のターン1回と、アーカイブ済みのスレッドで確かめた（2026-12-03）。
- bridge（Mind Atlas 53b70f8）は、`archiveCodexThread` の実行が終わったとき、その版の印で既読にしてからアーカイブする。すでに既読なら何もしない。頼まれていない実行（オーナーが Mind Atlas から自分で動かした Codex）は、未読のまま残す。失敗は診断に残すだけ。
- それまでにたまっていた、bridge が始めた社員のスレッド（originator が `mind_atlas` のもの）の未読19件は、同じ app-server の要求で一度だけ既読にした。Codex のデータベースを直接は書き換えていない。`codex exec` の未読（10月の別の作業のもの）と、オーナー自身のスレッドには触れていない。
- 効くのは、OpenCEO（と bridge）を立ち上げ直したあと。
