# agent-desktop を Windows で試した記録

2026-11-07。11/01 の改善メモ「やりたいこと３つ」の2番目、Vercel Labs の agent-desktop を試した記録です。アオイが 11/06 に始め、試験専用の窓のコードを書いたところで利用枠が切れたので、社長の依頼で Claude Code が続きを行いました。OpenCEO の社員にはまだつないでいません。

## 何をするものか

アプリの画面を写真で見るのではなく、OS のアクセシビリティの木（UI Automation）を JSON で読み、部品ごとの ref を使って値を入れたり押したりする CLI です。押したあとにもう一度読み、結果を確かめます。

- 配布：npm の `agent-desktop`（公開者 vercel-release-bot、リポジトリ vercel-labs/agent-desktop、Apache-2.0）
- 試した版：1.2.0（2026-11-05 公開、展開後 約 31MB、Windows 用の実行ファイル 3.8MB）
- Windows 10 1809 以降、x64・ARM64。状態は `C:\Users\<名前>\.agent-desktop` に置かれます。

## 試し方

社長のアプリ（メモ帳、ブラウザなど）では試しません。アオイが最初にメモ帳で試したとき、メモ帳が既存の文書を開き直したので、本文に触らずに止めています。試しは、[試験専用の窓](../../tests/fixtures/desktop-poc.cs) だけで行います。この窓は、文字欄・確認ボタン・閉じるボタン・結果の表示だけを持ち、ネットワーク・ファイル・クリップボード・シェルを使いません。

```powershell
# 1. 専用の空のフォルダに入れる（グローバルには入れない。インストール時のスクリプトも動かさない）
npm install agent-desktop@1.2.0 --ignore-scripts --no-audit --no-fund
# 同梱の bin\agent-desktop-win32-x64.exe.sha256 と、実行ファイルの SHA-256 が一致することを確かめる

# 2. 試験専用の窓をコンパイルして開く
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe -nologo -target:winexe -out:desktop-poc.exe tests\fixtures\desktop-poc.cs
Start-Process .\desktop-poc.exe

# 3. 読む・入れる・押す・読み直す・閉じる（PowerShell では ref を引用符で囲む）
$AD = ".\node_modules\agent-desktop\bin\agent-desktop-win32-x64.exe"
& $AD snapshot --app desktop-poc -i
"OpenCEOの試し" | & $AD set-value '@<snapshot_id>:e1' --stdin
& $AD click '@<snapshot_id>:e2'
& $AD snapshot --app desktop-poc
& $AD click '@<snapshot_id>:e3'
```

## 結果（2026-11-07、社長の PC、Windows 11 Pro）

| 確かめたこと        | 結果                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------- |
| `status`            | accessibility は granted。追加の許可は不要                                              |
| `list-windows`      | 試験の窓を、題名・プロセス・位置つきで1つだけ見つけた                                   |
| `snapshot -i`       | 文字欄（SetValue）、2つのボタン（Click）、タイトルバーの部品を、名前と ref つきで返した |
| `set-value --stdin` | 日本語の文字「OpenCEOの試し 2026-11-07」が、そのまま入った                              |
| `click`             | 確認ボタンが押され、結果の表示が「Verified: OpenCEOの試し 2026-11-07」になった          |
| 読み直し            | `snapshot` で、文字欄と結果の表示の中身を読めた                                         |
| 閉じる              | 閉じるボタンで窓が消え、プロセスも終わった                                              |

どの操作も既定の headless で行い、本物のマウスとキーボードは動かしていません（`--headed` を付けたときだけ、物理的な入力や前面への切り替えが起きます）。押したあとの返事は `delivered_unverified` で、届いたことまでしか言いません。結果は、読み直して確かめる必要があります。

## 気をつけること

- 読んだ木やスクリーンショットには、画面の中身がそのまま入ります。ログ・会話・公開する場所に貼りません。
- 秘密の文字は引数に書かず、`--stdin` で渡します。引数はプロセスの一覧に見えるためです。
- 失敗を出し直すのは、返事の `error.disposition.retry` が `safe` のときだけにします。
- 画面が変わると ref は古くなります（`STALE_REF`）。そのときは読み直します。

## まだしていないこと

- 本物のアプリ（Chrome、X、note）での試し。社長のアカウントと画面の中身が関わるので、社長と範囲を決めてからにします。
- 社員への接続。`agent-desktop mcp` で MCP の道具として渡せますが、PC を同時に1人だけが使う決まり（R10 の順番、ADR 0096・0102）と、社長が PC を使っているあいだは動かさない決まりに、どう合わせるかが決まっていません。
- R10 の画面読み取りの置き換え。11/06 にレンが、X の URL とアカウントを OCR で読もうとして、手前の別の窓が写って読めませんでした。アクセシビリティの木なら、前面にない窓の URL 欄も読める可能性があります。R10 は別のリポジトリなので、ここでは試していません。
