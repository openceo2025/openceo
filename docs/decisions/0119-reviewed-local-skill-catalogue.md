# 0119. ジャンル別スキル台帳と、審査済み内容だけの社員別参照

- Status: Accepted
- Date: 2026-11-06
- Task: CO-095
- Relates to: [0080](0080-assignments-leave-and-a-quieter-room.md)、[security baseline](../security/baseline.md)

## Context

社長は11/02、ネットのスキルをマンガ・画像・動画・ホームページなどのジャンルごとに定期収集し、社員へ簡単に付与したいとメモした。11/06に未実施改善の実行を依頼した。収集先、定期実行の頻度、外部内容の審査方法、実社員への自動適用は未決定だった。

外部の SKILL.md は指示であり、同梱スクリプトは実行可能なコードを含み得る。収集と審査と利用を分け、取得しただけで権限を与えない。会社の社員・役割・モデル・契約・権限・予定は変更しない。

2026-11-06 に公式一次資料の [Agent Skills specification](https://agentskills.io/specification)、[OpenAI skills](https://github.com/openai/skills)、[Anthropic skills](https://github.com/anthropics/skills) を確認した。仕様は SKILL.md の name / description と任意の scripts / references / assets を定めている。個別スキルのライセンス・対応環境・安全性の確認は、リポジトリの存在確認と別である。

## Decision

既存の Node repository tooling に依存追加なしのローカルCLIを置く。`init / list / import / refresh / review / assign / brief` で、指定された既存workspace内の `.openceo-skills` だけを書き換える。`refresh` は明示入力ファイルの再取込であり、networkやタイマーを内蔵しない。

台帳は manga / image / video / website、出典HTTPS URL、個別license、immutable revision、取込時刻、内容digest、審査状態を持つ。公式リポジトリ2件を探索先として添えるが、個別の配布物を承認済み扱いにはしない。ジャンルは探索対象であり、そのリポジトリに各ジャンルのスキルが存在する保証ではない。

利用者が用意したメタデータと同じworkspace内のディレクトリを読み、SKILL.mdと全同梱ファイルを検証する。name / description は plain / quoted scalar に限定した安全なfrontmatter subsetを受理し、対応外のYAMLを黙って解釈しない。nameはディレクトリ名に一致することを要求する。全ファイル名と長さとbytesをSHA-256で固定し、内容別snapshotへコピーする。リンク、パス越境、Windows特殊名、mutable revision、過大ファイル・深い木・過大件数を拒否する。

すべての取込は quarantined。明示的な `review` に exact digest、審査者、所見を渡し、個別licenseがunknownでない場合だけ reviewed にする。これは審査者の所見を記録するもので、自動安全性証明ではない。再取込は同じIDでも審査を解除し、旧revisionとdigestの履歴を残す。

`assign` は利用者が指定したローカル社員台帳の既知IDだけを対象とし、exact digestと現在snapshotを再照合する。manifestを社員別に作り、`brief` が関連ジャンルだけの短い説明・選択SKILL.md参照・revision・digestを返す。取り込み後の変更や旧版割当を検出した場合は参照生成も止める。設定ファイルを自動発見して実社員へ書く経路は作らない。`.agents` / `.codex` / `AGENTS.md` / `CLAUDE.md` には触れない。

## Consequences

ローカル台帳、ジャンル検索、隔離取込、版固定、明示審査、社員別参照の割当と生成は実際に使える。参照先の内容は自動実行しない。呼出元は生成した短い参照を仕事に明示して渡せるが、現在の会社runtimeがこのmanifestを自動注入する実装はない。

定期的なネット取得、社員画面のボタン、実社員runtimeへの自動注入、個別外部スキルの実導入は未実装。定期取得には収集先allowlist、頻度、更新版の再審査・撤回方針を具体化した別タスクが必要である。この限定CLIの完了を、11/02改善メモ全体の完了とは扱わない。

## Verification

`node --test tests/skill-catalog.test.mjs` は日本語workspaceでCLIを実行し、初期化からジャンル検索、取込、審査、割当、参照生成まで検証する。未審査・unknown license・未知社員・パストラバーサル・リンク越境・改変済みスクリプト・mutable revision・旧版割当・不正metadata・容量制限の拒否を含む。fixtureの同梱コードは実行しない。通常のroot gateとCO-095 scope検査を合わせる。実社員の設定と稼働会社は変更しない。
