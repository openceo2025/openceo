# 0084. 前の会社が動いたままでも起動できるようにする

- Status: Accepted
- Date: 2026-10-17
- Relates to: [0082](0082-tools-kept-up-to-date.md)

## Context

社長が `start-company.bat` を起動したところ、すぐに止まりました。起動の画面には「Mind Atlas bridge cannot start because 127.0.0.1:8787 is already in use」と出ていました。

- 前の日に起動した会社が止められないまま動いていて、ブリッジのポート 8787 をふさいでいました。Mind Atlas の 5173、オフィスの 3000、スマホの入口の 3443 も同じでした。
- 新しい会社はブリッジを起動できないので、全体が止まりました。社長には、何を止めればよいのか分かりませんでした。

あわせて、[0082](0082-tools-kept-up-to-date.md) の Claude Code の更新が、黙って飛ばされていたことも分かりました。

- winget の本体（`%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe`）は、アプリ実行エイリアスです。Node の `existsSync` は、これを「ない」と答えます。`lstatSync` なら、あると分かります。
- そのため、起動の画面に更新の行が1つも出ていませんでした。

## Decision

- `scripts/company.mjs` は、起動するとまず 8787、5173、3000、3443 を握っているプログラムを調べます。調べ方は、PowerShell の `Get-NetTCPConnection` でポートを見て、`Win32_Process` でそのプログラムの起動コマンドを読みます。
  - OpenCEO か Mind Atlas のプログラム（ブリッジ、Mind Atlas の vite、オフィスの next、スマホの入口）だけなら、前の会社です。
    - 起動の画面に「前に起動した会社がまだ動いていたので、止めてから起動します」と出します。
    - そのプログラムをまとめて止め（`taskkill /T /F`）、ポートが空くまで待ってから起動します。
  - 別のソフトがポートを使っているときは止めません。ポートとソフトの名前を出し、閉じてからもう一度起動するよう伝えて、起動しません。
  - 待ってもポートが空かないときは、そう伝えて起動しません。
- winget があるかどうかは `lstatSync` で調べます。winget がないときも、「winget がないので、Claude Code の更新はしません」と1行出します。

## Consequences

- `start-company.bat` は、何度押しても、前の会社と入れ替わって起動します。
- 止める相手は、起動コマンドが OpenCEO と Mind Atlas のものと分かるプログラムだけです。同じポートを使うほかのソフトは止めません。

## Verification

- 2026-10-17: 社長の PC で次のことを確かめました。
  - ポートを握っている4つ（ブリッジ、vite、next、スマホの入口）を見つけて、どれも OpenCEO と Mind Atlas のものと見分けられました。
  - 前の会社が動いたまま `start-company.bat` を起動すると、次の順に出ました。
    1. 「前に起動した会社がまだ動いていたので、止めてから起動します」
    2. 「Claude Code を最新にしています…」と「Claude Code は最新です」
    3. ブリッジ、Mind Atlas、オフィスの起動
  - そのあと、オフィスが新しいプロセスで答えました。
