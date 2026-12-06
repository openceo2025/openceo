# 0118. CLIの版ごとに、更新への対応を確かめて残す

- Status: Accepted
- Date: 2026-11-06
- Relates to: [0081](0081-claude-code-too-old-and-more-sleepers.md)、[0082](0082-tools-kept-up-to-date.md)、[0049](0049-owner-room-and-company-through-mind-atlas.md)

## Context

11/02の改善メモで社長は、特にCodex・Claude Codeのアップデートに対応するOpenCEO自体の改善ループを求めた。11/06に未実施の改善メモ全件の実行を依頼した。頻度・担当・自動化の範囲は決まっていない。

起動時のClaude Code更新（ADR 0082）だけでは、版が変わったあとOpenCEOの扱いが正しいか分からない。モデルの必要版をエラーから覚えるADR 0081とも別の課題である。CLIを呼ぶ実adapterは別プロジェクトのMind Atlasにあるため、このrepo内の録画テスト成功を実CLI互換の証拠にはできない。

## Decision

手動で繰り返し動かせる `scripts/provider-maintenance.mjs` を追加する。通常経路はネットワークを使わない。

1. `observe` は指定したCodexまたはClaude Code実行ファイルに固定の `--version` だけを送り、版または未確認理由を記録する。シェルを通さず、時間・出力量を制限する。生の標準出力・診断・実行ファイルの場所は保存しない。ブリッジと同じ本体を `--bin` に指定できる。見つからない場合は未確認で、別の本体を勝手に探さない。
2. 公式リリース情報は、確認した人が渡す小さなJSONで受け取る。確認時刻・公式URL・版・providerを検証し、「渡された情報であり、この道具による取得ではない」と記録する。取得機能やHTMLから最新版を推定する経路は追加しない。入力なしは最新版未確認。
3. 検出した版ごとに安定IDの確認課題を作る。同じ版で繰り返しても課題は増えない。過去の版・失敗・未確認の観測は保持する。新しい版は `review_needed`。
4. `verify` は、指定した版が実際に `--version` で読めることを先に確認し、このrepoの固定された録画・イベント変換・SSE・使用量の回帰テストをオフラインで実行する。版と入力ソースが途中で変わらず、全検査に成功したときだけ、その版・入力ソースに `offline_verified` を付ける。失敗やtimeoutは `failed` / `unknown` として記録し確認待ちに戻す。以前の成功を別の版へ転用しない。
5. 根拠には検査名・結果・時刻・source commit・入力ソースdigestを残す。未コミット変更もdigestへ含める。入力が変われば確認待ちへ戻る。`liveCliCompatibility` は常に `unknown` で、別途ブリッジ側での確認が必要。
6. 状態はGit対象外の `artifacts/provider-maintenance/state.json` に保存する。排他ロックと同一ディレクトリ内のatomic renameを使う。破損ファイル・リンク先への書き込みは拒否し、状態を初期化して上書きしない。

この道具はCLI更新、推論、会社の再起動、社員・モデル・権限・予約の変更、投稿や外部公開を行わない。ADR 0082の既存起動処理は変更しない。自動実行の頻度は社長が決めるまで作らない。

## Official evidence

2026-11-06に公式の [Codex changelog](https://learn.chatgpt.com/docs/changelog) と [Claude Code changelog](https://code.claude.com/docs/en/changelog) を開いて確認した。更新情報は版ごとに掲載される。特定の最新版をコードやfixtureに採用する判断はしていない。

## Verification

[実行手順](../development/provider-maintenance.md) と `tests/provider-maintenance.test.mjs`。通常テストはfake processと一時ファイルで決定的に検証する。実CLIを起動する試験は通常gateへ入れない。

## Consequences

ローカルの手動改善ループは実行可能になった。頻度が決まっていないため、定期的な自動確認・自動割当は未実施。初回も基準版の回帰確認が必要。リリース文の評価、実ブリッジadapter修正、実CLIとの接続確認は担当者が別に行い、オフライン成功を導入成功と読み替えない。
