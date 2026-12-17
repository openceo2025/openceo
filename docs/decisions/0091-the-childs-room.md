# 0091. 子ども用の、Roblox だけの部屋

- Status: Accepted
- Date: 2026-10-19
- Relates to: [0057](0057-phone-on-the-home-wifi.md)、[0063](0063-company-conversation.md)、[0064](0064-real-work-with-approvals.md)、[0080](0080-assignments-leave-and-a-quieter-room.md)、[0089](0089-spaces-for-projects-and-people.md)、[0090](0090-the-owners-notes-of-10-19.md)、[0179](0179-rooms-in-one-company-and-a-lobby.md)
- 2026-12-17: [0179](0179-rooms-in-one-company-and-a-lobby.md) で、この部屋は会社の部屋の1つ（「離れ」）として社長のロビーに並ぶことになりました。この ADR の分離（記録・プロセス・道具・ブリッジ、子どもに会社と Mind Atlas を見せない）はそのままです。

## Context

社長の頼みです。 LAN の中の子どもに、Roblox のゲーム作りだけを手伝う AI を1人使わせたい。モデルは deepseek-flash に固定する。子どもは、社長が使っている会社と Mind Atlas には入れず、見えないようにする。別の URL（別ポート）で開き、メインの会社は止めずに使えるようにする。

メインの会社は、社長がそのとき使っています。この変更でメインを止めたり再起動したりしません。変更はソースとオフラインの検査までです。

## Decision

子ども用の部屋は、同じプログラムを別の設定で動かす、別の会社にします。表示だけを隠すのではなく、記録・道具・ブリッジを分けます。

### 分けるもの

- 記録: `OPENCEO_DATA_DIR=~/.openceo-child`（`OPENCEO_CHILD_DATA_DIR` で変更可）。メインの `~/.openceo/companies/default` は読みません。
- ビルド: `OPENCEO_NEXT_DIST=.next-child`。メインの `.next-office` と混ざりません。
- ポート:
  - PC: `http://localhost:3100/`（`127.0.0.1`）
  - スマホ・タブレット: `https://<この PC の IP>:3543/`（LAN）
  - 部屋専用の Mind Atlas ブリッジ: `127.0.0.1:8888`
  - メインの 3000 / 3443 / 5173 / 8787 は使いません。
- ブリッジ:
  - `MIND_ATLAS_ATLAS_MCP=false`。ノートの道具（`mind_atlas`）を社員に渡しません。メインのスペース・ノート・検索は見えません。
  - `MIND_ATLAS_AGENT_RUNTIME_DIR`、`MIND_ATLAS_CLOUD_DIR`、`MIND_ATLAS_AGENT_RUN_INBOX_DIR`、`MIND_ATLAS_CLAUDE_LOG_DIR` を、すべて部屋のデータフォルダの下にします。
  - `MIND_ATLAS_CLAUDE_WORKSPACE` は Roblox のフォルダです。
- Roblox のフォルダ: `~/OpenCEO-Child/Roblox`（`OPENCEO_CHILD_WORKSPACE` で変更可）。プロジェクトはこの1つだけです。

### 部屋の中身

- 社員は1人だけです。`child:setup` が「ロビー」を雇います。
  - 派遣元: `deepseek-api`、道具: `claude-code`、モデル: `deepseek-flash`
  - 役職: 「Robloxゲーム作り担当」
  - 承認: `trusted`。Roblox のフォルダの中の仕事は、そのまま書き換え・実行します。
- 会話は、これまでどおり読むだけです（`default`）。書き込みは、プロジェクトの仕事のときだけ、Roblox のフォルダの中で行います。
- 社員の説明（CLAUDE.md）と仕事の説明は、子ども向けの文面に置き換えます。会社・同僚・秘書・Mind Atlas・練習（practices）の話はしません。
- 会社名は「ロボックス工作室」です。社長が名前を変えていれば、作り直しません。

### 子どもにできないこと

- サーバーが断ります（403）。採用、役職の変更、秘書の設定、モデルの変更、承認の変更、名前の変更、休職、解雇、プロジェクトの追加、振り返り、Mind Atlas の受け入れ、API の予算、自動の振り返り、努力の量、担当の割り当て、プロジェクトを置く場所、改善の削除・決定。
- 同僚の道具からも断ります。部屋で使えるのは、次の6つだけです。
  - `list_projects`、`set_my_effort`、`schedule_later`、`list_my_schedules`、`cancel_schedule`、`assign_work`
  - `add_project`、`create_project`、`set_role`、`assign_project`、`list_colleagues`、`talk_to_colleague`、`list_practices`、`propose_improvement`、`retire_practice` は渡しません。名前で呼ばれても断ります。
- 画面のメニューは「AI社員」「会話ログ」「アイコンの意味」「通知を受け取る」だけです。採用・プロジェクト・台帳・振り返り・組織図・会社情報・設定は出ません。
- 使用量、Mind Atlas の状態、提案は表示しません。

### LAN からの入口

- 子ども用の部屋では、LAN からの GET を、ペアリングなしで受けます（`viewer: "phone"`）。家の中の1人用の部屋で、変える操作がないためです。
- POST はこれまでどおり、正しい Origin が必要です。PC 専用の操作（`admits: "pc"`）は受けません。

### 起動と停止

- 2026-10-19 の社長の追加指示により、`start-company.bat` は自分用と子ども用をまとめて起動します（`company --with-child`）。Ctrl+Cで両方を停止します。記録とポートの分離は維持します。メインのbuild完了後に子ども用を起動し、共有packageを同時にbuildしません。自分用だけの `company` と、下記の子ども用だけの操作も残します。

- `corepack pnpm run child:setup`：一度だけ。記録・社員・プロジェクト・`RULES.md`・`child.json` を作ります。何度実行しても、社員を増やさず、決めた派遣元・道具と違えば止まります。
- `corepack pnpm run child:start`：部屋のブリッジとオフィスを起動します。`DEEPSEEK_API_KEY` が必要です。ポートがふさがっていれば起動しません。PID を `child.pid` に残します。
- `corepack pnpm run child:stop`：`child.pid` のプロセス識別情報を起動日時・実行ファイル・コマンドラインの fingerprint と照合し、一致したプロセスと、その下だけを止めます。古いPIDだけの記録や確認できないプロセスは止めません。メインの会社には触れません。
- どれも `DEEPSEEK_API_KEY` の値を表示せず、保存しません。

### しないこと

- 外部への公開・送信・課金・Roblox への公開はしません。
- メインの会社のプロセス・ポート・記録には触れません。

## Consequences

- 分離は、記録・プロセス・道具・ブリッジの単位です。Windows の同じユーザーで動くので、OS の権限で分けたわけではありません。
  - `.claude/settings.json` に、メインのフォルダ（`~/.openceo`、`~/sato/mind_atlas`、`~/sato/OpenCEO` など）を読まない・書かない規則を置きますが、これは補助です。確かな分離は、別の記録、別のブリッジ、渡さない道具です。
- 子ども用の部屋は、LAN の中でペアリングなしで開けます。家の中の入口として許容します。
- 部屋の起動時には、Web のビルド（`.next-child`）が走ります。会社の共通パッケージの `dist` も作り直します。メインのサーバーが動いたままでも書き込みはできますが、メインに新しいサーバーのコードを反映するには、あとでメインの再起動が要ります。
- Mind Atlas の公開版（mind-atlas.org）や VPS は使いません。

## Alternatives considered

- 画面からリンクと設定を消すだけ：社長の「ツールからも見えないように」に足りません。採りませんでした。
- 別の Windows ユーザーや VM で動かす：分離は強くなりますが、この PC の LAN 公開と起動の手間が増えます。今回は採りませんでした。将来、子どもが自分でコマンドを書くようになったら検討します。

## Verification

- `packages/integrations/company/src/server.test.ts`
  - LAN からペアリングなしで開けること
  - 正しい Origin の POST だけが通り、ほかは 403 になること
  - PC 専用の操作は 403 のままであること
- `packages/integrations/company/src/service.test.ts`
  - 設定の操作がすべて 403 で、何も変わらないこと
  - 会話が DeepSeek の API・`deepseek-flash`・社員の部屋で、子ども向けの説明になること
  - 仕事は `trusted` で、Roblox のフォルダの中だけであること
- `packages/integrations/company/src/colleague-mcp.test.ts`
  - 渡す道具が6つだけで、ほかは名前で呼んでも断ること
- `apps/web/src/office/engine/company.test.ts`
  - メニューが4つだけで、設定の行がないこと
- 2026-10-19 の引継ぎ後の検証:
  - 隔離データでsetupを2回実行し、起動・設定の403拒否・HTTP/HTTPSの応答を確認しました。stop後は子ども用3ポートだけが閉じ、メインの4ポートは継続しました。
  - 通常の子ども部屋も起動し、実ブラウザの1280px / 390pxで、メニュー・利用状況非表示・QR非表示・Mind AtlasのHUD非表示を確認しました。ペアリングの要求は0件でした。
  - 詳細は [引継ぎ後の確認・修正](../development/codex-followup-2026-10-19.md) にあります。
- まだ確かめていないこと:
  - 子ども用の URL を、実際のスマホ・タブレットから開いていません。
  - DeepSeek の API キーを使った、実際の会話はしていません。
