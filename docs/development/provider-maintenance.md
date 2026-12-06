# Codex・Claude Code更新対応の手動ループ

実行できるものは版の読取、版ごとの確認課題の保存、固定オフライン回帰検証です。自動更新・推論・スケジュールは実行しません。[ADR 0118](../decisions/0118-manual-provider-maintenance-loop.md) が範囲と判断を定めています。

## 1. インストール済みの版を記録する

repoのルートで実行します。各worktreeはそれぞれ独立した状態を持ちます。

```powershell
node scripts/provider-maintenance.mjs observe --provider codex --bin "C:\path with spaces\codex.exe"
node scripts/provider-maintenance.mjs observe --provider claude --bin "C:\path\claude.exe"
```

`--bin` を省くとPATHの `codex` / `claude` に `--version` を送ります。実際のブリッジと同じ実行ファイルを選んでください。Windowsの `.cmd` / `.ps1` shimをシェル経由で実行することはしません。実行できない場合は `command_failed`、知らない表示形式なら `unrecognized_version` です。どちらも版は `null`、状態は `unknown` になります。標準出力やエラー全文は残しません。

このコマンドは指定された実行ファイルを起動します。信頼するCLI本体を指定してください。発行する引数は `--version` のみです。

## 2. 公式の更新情報を渡す

公式の [Codex](https://learn.chatgpt.com/docs/changelog) / [Claude Code](https://code.claude.com/docs/en/changelog) 更新履歴を読み、確認した版をJSONで `artifacts/provider-maintenance/release.json` などに置きます。下の版は入力形式の例で、最新版の主張ではありません。

```json
{
  "format": "openceo.provider-release.v1",
  "provider": "codex",
  "version": "0.167.0",
  "sourceUrl": "https://learn.chatgpt.com/docs/changelog",
  "retrievedAt": "2026-11-06T12:00:00.000Z"
}
```

```powershell
node scripts/provider-maintenance.mjs observe --provider codex --bin "C:\path\codex.exe" --release-file artifacts/provider-maintenance/release.json
```

Claude Codeはproviderを `claude`、sourceUrlを `https://code.claude.com/docs/en/changelog` にします。URLはこの2つの完全一致だけを受け付けます。JSONに別の命令・未知のキーがあれば拒否します。取得時刻・URLを保持し、この道具自身が公式サイトから取得したとは表示しません。何も渡さなければリリース情報は未確認です。実CLI版とリリース版にそれぞれ確認課題を1件ずつ作り、同じ版は再利用します。

## 3. その版でオフラインの回帰を確かめる

依存install・repoローカルpnpm shimを [setup](setup.md) のとおりに用意し、通常gateを実行します。`verify` 自体も、テストが参照するdomain・contractsをローカルのTypeScriptで先にbuildし、古いdistだけで成功しないようにします。package managerやnetworkは呼びません。

```powershell
corepack pnpm run gate
node scripts/provider-maintenance.mjs verify --provider codex --version 0.167.0 --bin "C:\path\codex.exe"
node scripts/provider-maintenance.mjs status
```

`--version` には手順1で読めた完全な版を指定します。`verify` はCLIを最初と最後に `--version` で読み、それ以外では起動しません。任意のコマンドや検証成功の自己申告を受け取るオプションはありません。次の4ファイルを `node --test` で実行します。

- `packages/integrations/mind-atlas/src/mapping.test.ts`: ブリッジイベントと安全な変換
- `packages/integrations/mind-atlas/src/sse.test.ts`: stream frameと再開の読取
- `packages/integrations/company/src/recorded.test.ts`: Codex・Claudeの録画run、失敗・承認拒否の経路
- `packages/integrations/company/src/run-usage.test.ts`: 使用量の集計・重複の回帰

buildと各検査はそれぞれ45秒で打ち切り、起動失敗・timeoutは `unknown`、失敗終了は `failed`。buildが失敗・未確認なら検査だけ通っても成功扱いにしません。指定版が読めなければ検査を実行せず未確認の観測を保存し、終了コード1を返します。全成功でも実CLIプロトコルの互換性を検証したことにはなりません。別のMind Atlasブリッジの公式adapter変更や実接続の確認は別に必要です。

## 状態の読み方と次の作業

`current` は各providerの直近観測です。`workItems` は版ごとの履歴で、`review_needed` は未確認・失敗・ソース変更、`offline_verified` は同じ版と同じ入力ソースでの上記4検査の成功を意味します。実CLI互換は `liveCliCompatibility: unknown` のままです。

確認待ちを見つけた担当者は、更新履歴を読み、影響するadapterとテストを確認し、自分のworktreeで修正・gate・再検証を行います。課題IDはproviderと版から決まり、同じ確認を繰り返しても課題を増やしません。各検査結果にはsource commitと入力ソースdigestがあり、未コミット変更も検知します。検査結果の生出力や会社の会話は保存しません。

保存先は `artifacts/provider-maintenance/state.json` です。Gitへ追加しないでください。破損状態は上書きせず停止します。別実行中はロックで拒否します。異常終了で `state.lock` が残った場合は元の実行が終了済みか確かめてからロックだけを片付けます。別の状態ファイルやrepo外へ書き込むオプションはありません。

頻度・自動実行・担当者の選択は未決定です。定期予約や自動更新の完了とは扱いません。
