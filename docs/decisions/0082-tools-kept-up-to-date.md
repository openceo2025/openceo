# 0082. 起動のたびに Claude Code を最新にする

- Status: Accepted
- Date: 2026-10-17
- Relates to: [0081](0081-claude-code-too-old-and-more-sleepers.md)

## Context

[0081](0081-claude-code-too-old-and-more-sleepers.md) では、Claude Code が古いときに、社長が自分で更新するよう案内しました。しかし、社長の PC では次の理由で更新できませんでした。

- `claude` も `winget` も、ふだんの PowerShell の PATH にありませんでした。
- 案内どおりに `claude update` を打っても、コマンドが見つかりませんでした。

そのため、2026-10-17 に私が winget の本体を直接指定して、2.1.178 から 2.1.296 へ更新しました。そのうえで社長は「今後は自動でアップデートできるようにして」と頼みました。

この PC での道具の入り方は次のとおりです。

- **Claude Code**：winget で入れたもの（`Anthropic.ClaudeCode`）で、自動では新しくなりません。ブリッジは、Mind Atlas の `.env.local` の `MIND_ATLAS_CLAUDE_BIN` が指す、この winget の `claude.exe` を使います。
- **Codex**：ブリッジは、VS Code の拡張（`openai.chatgpt-*`）に入っている `codex.exe` を、新しい版から順に探して使います。拡張は VS Code が自動で更新します。

## Decision

- `start-company.bat`（`scripts/company.mjs`）は、ブリッジを起動する前に `winget upgrade --id Anthropic.ClaudeCode` を実行します。
  - 起動する前に行うのは、ブリッジが使っているあいだは `claude.exe` を入れ替えられないからです。
  - 更新直前に Windows で `claude.exe` の稼働を確認します。使用中または確認できない場合は、起動用リンクの消失を防ぐため、理由を表示して今回の更新だけを見送ります。
  - winget は、PATH ではなく `%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe` から直接呼びます。
  - 結果は1行で知らせます。「新しい版にしました」「最新です」「winget で入れた Claude Code はありません」「更新できませんでした」のどれかです。どの場合も、会社はそのまま起動します。古い Claude Code でも、知っているモデルでは働けるからです。
  - 時間の上限は5分です。`OPENCEO_UPDATE_TOOLS=0` を付けると、この更新を飛ばします。
- Codex は何もしません。VS Code が拡張と一緒に更新するからです。
- Claude Code が古いときの案内は、「start-company.bat で起動し直すと、自動で最新になります」に変えました。

## Consequences

- 起動に、winget の確認の数秒が加わります。更新があれば、ダウンロードの時間も加わります。
- winget 以外の方法で入れた Claude Code は、自動では更新されません。案内では「claude update」と出します。
- 会社を動かし続けているあいだは更新されません。新しいモデルが出たら、起動し直すと最新になります。

## Verification

- 2026-10-17: 社長の PC で次のことを確かめました。
  - winget 本体を直接呼ぶと、Claude Code が 2.1.178 から 2.1.296 になりました。ブリッジの `MIND_ATLAS_CLAUDE_BIN` が指す `claude.exe` も 2.1.296 です。
  - 会社を起動し直すと、Opus 5.5 のナオが返事しました。
  - 更新がないとき、winget は「利用可能なアップグレードが見つかりませんでした」と答えました。`company.mjs` は、これを「最新です」と表示します。
