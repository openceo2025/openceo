# Codex への引継ぎ: 2026-10-19 の変更と、残っている確認・修正

- 作成日: 2026-10-19
- 作成: コハル（秘書）
- 対象リポジトリ: `C:\work\OpenCEO`、`C:\work\mind_atlas`
- この文書の状態: 引継ぎ用。決定ではない。社長の指示と、各リポジトリの `AGENTS.md`・ADR・テストが優先する。

## 0. 最初に読むこと

- この作業の変更は、**どちらのリポジトリも未コミット**のまま残っている。作業ツリーの変更は社長のものとして扱い、破棄・退避（stash）・整形・移動・コミットをしない。コミットは社長から明示の指示があったときだけ行う。
- メインの会社は **3000（PC）/ 3443（スマホHTTPS）/ 5173（Mind Atlas）/ 8787（Mind Atlas bridge）** で動いたまま。社長の許可なく止めたり再起動したりしない。
- 外部公開、送信、課金 API、Roblox への公開、GitHub への push / PR はしない。
- 秘密情報（API キー、token、cookie、秘密鍵）をファイル・ログ・コミットに残さない。
- この文書に「動かした」と書いてあること以外は、実際には動かしていない。推測で「確認済み」にしない。
- 迷ったら `C:\work\OpenCEO\AGENTS.md` の Start-of-task protocol と Verification に従う。

作業開始時点の状態:

| リポジトリ | ブランチ                | HEAD      | 未コミット                        |
| ---------- | ----------------------- | --------- | --------------------------------- |
| OpenCEO    | `claude/office-company` | `a437418` | 変更 24 ファイル、新規 7 ファイル |
| mind_atlas | `main`                  | `9352827` | 変更 4 ファイル、新規 6 ファイル  |

---

## 1. 今回の変更の全体像

### 1.1 呼び出しの通知（ADR 0090）

- 「呼び出し」を、社長がまだ読んでいない返事（`lastTurnSeen` がない社長への返事）と、新しい承認待ちの2つとした。
- オフィスの最初の表示では知らせず、前の表示から新しく現れたものだけを1件につき1回、ブラウザ通知で知らせる（PC は Notification API、スマホは Service Worker `apps/web/public/notify-sw.js`）。
- 通知を許可していなくても見逃さないよう、部屋に「返事アリ {n}」の黄色い印と、メニューボタンの横に未読数のバッジを出した。読むと即座に消える。
- 通知の土台（許可メニュー、Service Worker、承認待ちの通知）は ADR 0088 のコミットに既に入っている。今回の未コミット変更で足したのは、**未読の返事を呼び出しに加えたこと**と、部屋・メニューの印。
- 通知が届くのは、オフィスのタブを開いているあいだだけ（サーバーを定期的に見ているため）。閉じている間の通知は今回の範囲外。

### 1.2 秘書の任命（ADR 0090）

- 社員管理の役割欄の1行目が「秘書」で始まるとき（「秘書」「秘書・開発リーダー」など）、役職の保存と同時に、その社員を組織の `secretary` に任命するようにした。
- 逆方向は変えない。秘書の役職を別の名前に変えても、社長が別の人を秘書にするか外すまで `secretary` は外れない（ADR 0080 のまま）。
- 役職が「秘書」なのに任命されていない社員には、説明（CLAUDE.md / organization brief）で「社長に『メニューから秘書を任命して』と伝えてください」と出す。
- メニューの「秘書にたのむ」を「秘書を設定する」に変え、いまの秘書の表示・その人に頼む導線・ほかの人への交代・秘書を置かない、を同じ画面にまとめた。現在の秘書（コハル）の設定は変えていない。

### 1.3 枠切れの眠り（ADR 0090）

- 利用枠を使い切って寝ている理由を `resting.json`（`RestNote`: 枠 id、戻る時刻、寝た時刻、確かめた回数）に残すようにした。毎回、提供元の数字から計算し直さない。
- 起きるのは、その枠が使える証拠があるときだけ（残りが1%以上、または使えるという返事）。
- リセット時刻を過ぎても枠が空のままなら、すぐには起こさず15分後にもう一度見る。それを最大8回（約2時間）繰り返し、それでも確認できなければ一度だけ起こして試させる。
- Mind Atlas が一時的に数字を言えないだけでは起こさない。起床時刻はこれまでどおりベッドに表示する。

### 1.4 子ども部屋（ADR 0091）

- LAN の中の子ども用に、Roblox のゲーム作りだけを手伝う AI 社員1人の、メインとは別の部屋を作った。同じプログラムを別の設定で動かす別の会社で、表示だけを隠すのではない。
- ポートは PC `3100`、スマホ・タブレット `3543`、部屋専用の Mind Atlas bridge `8888`。メインの 3000 / 3443 / 5173 / 8787 は使わない。
- 記録は `~/.openceo-child`、ビルドは `.next-child`、Roblox のフォルダは `~/OpenCEO-Child/Roblox`（それぞれ `OPENCEO_CHILD_DATA_DIR` / `OPENCEO_NEXT_DIST`（内部）/ `OPENCEO_CHILD_WORKSPACE` で変更可）。メインの `~/.openceo` と Mind Atlas の記録は読まない。
- 社員は「ロビー」1人だけ。派遣元は `deepseek-api`、道具は `claude-code`、モデルは `deepseek-flash` 固定、承認は `trusted`、役職は「Robloxゲーム作り担当」、プロジェクトは Roblox フォルダ1つだけ。
- サーバーは、採用・役職・秘書・モデル・承認・名前・休職・解雇・プロジェクト追加・振り返り・Mind Atlas の受け入れ・API 予算・自動振り返り・努力の量・担当・プロジェクトの置き場所・改善の削除/決定を **403 で断る**。同僚の道具も6つ（`list_projects`、`set_my_effort`、`schedule_later`、`list_my_schedules`、`cancel_schedule`、`assign_work`）だけを渡し、ほかは名前で呼ばれても断る。
- 画面のメニューは「AI社員」「会話ログ」「アイコンの意味」「通知を受け取る」の4つだけ。ドア（採用）と PC（Mind Atlas）は、子ども部屋用の説明を返す。
- LAN からの GET はペアリングなしで受け、POST は正しい Origin が必要。PC 専用の操作は 403 のまま。
- `child:setup` / `child:start` / `child:stop` を追加した。`child:start` は `DEEPSEEK_API_KEY`（または `MIND_ATLAS_CLAUDE_DEEPSEEK_AUTH_TOKEN`）がないと起動せず、ポートがふさがっていても起動しない。`child:stop` は自分が起動したプロセスだけを止める。

### 1.5 Mind Atlas ローカル版: 保存ファイルの改名・上書き（アオイ担当）

- ローカルの「クラウドに保存」が毎回 `-001`、`-002` と新しいファイルを作っていた。保存済み一覧から **読み込み・改名・上書き・別名保存** をできるようにした。
- 既存の物理ファイル名を安定した ID とし、改名は表示名（`.cloud-titles.json`）だけを変える。物理ファイル名と中身は変えない。
- 上書きは確認を出し、前の内容を `.overwrite-backups/` に退避してから、同じ一覧の項目を置き換える。形式が同じことと、一覧に出ていた更新時刻（`expectedUpdatedAt`）が一致することを要求する。
- 途中バージョンのファイルは勝手に消さない・まとめない。既存204ファイル（358,445,044 バイト）は `artifacts/local-cloud-backups/2026-10-19T09-46-32-733Z/` に SHA-256 照合つきでバックアップ済み（git 管理外）。
- 変更はローカル版の bridge と画面だけ。VPS 版・公開版のコードと設定は変えていない。

---

## 2. 変更したファイルと主な入口

### 2.1 OpenCEO（`C:\work\OpenCEO`）

`git diff --stat`（未コミット、2026-10-19 時点）: 24 ファイル、+1178 / -86。

変更ファイル:

```text
apps/web/src/app/office.css
apps/web/src/office/data/index.ts
apps/web/src/office/data/lines.ts
apps/web/src/office/data/menu.ts
apps/web/src/office/engine/company.test.ts
apps/web/src/office/engine/office.ts
apps/web/src/office/engine/screens.ts
docs/decisions/README.md
docs/development/phone.md
package.json
packages/integrations/company/src/brief.ts
packages/integrations/company/src/colleague-mcp.test.ts
packages/integrations/company/src/colleague-mcp.ts
packages/integrations/company/src/organization.test.ts
packages/integrations/company/src/organization.ts
packages/integrations/company/src/records.ts
packages/integrations/company/src/server.test.ts
packages/integrations/company/src/server.ts
packages/integrations/company/src/service.test.ts
packages/integrations/company/src/service.ts
packages/integrations/company/src/store.ts
packages/integrations/company/src/types.ts
packages/integrations/company/src/work.ts
scripts/office-phone.mjs
```

新規（未追跡）:

```text
docs/decisions/0090-the-owners-notes-of-10-19.md
docs/decisions/0091-the-childs-room.md
scripts/child-config.mjs
scripts/child-setup.mjs
scripts/child-stop.mjs
scripts/child.mjs
docs/vps-public-service-discussion.md   ← 今回の作業とは無関係（10/18 の議論ドラフト）。触らない。
```

主な入口:

| ファイル                                                    | 役割                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `packages/integrations/company/src/server.ts`               | `childMode()`（`OPENCEO_CHILD_MODE=1`）、`accessOf()` の子ども部屋の LAN 入口                                                  |
| `packages/integrations/company/src/service.ts`              | `refuseInChildRoom()` と各設定操作の 403、`setRole()` の秘書任命、`restingOf()` の眠り、子ども用 brief / work brief の切り替え |
| `packages/integrations/company/src/records.ts` / `store.ts` | `RestNote` と `restingNote` / `saveRestingNote` / `clearRestingNote`（`employees/<id>/resting.json`）                          |
| `packages/integrations/company/src/organization.ts`         | `SECRETARY` の公開、「秘書」の役職と任命のずれの説明                                                                           |
| `packages/integrations/company/src/brief.ts` / `work.ts`    | 子ども部屋用の説明（会社・同僚・Mind Atlas・公開を出さない）                                                                   |
| `packages/integrations/company/src/colleague-mcp.ts`        | `OPENCEO_CHILD_ROOM=1` のとき道具を6つに絞り、`CHILD_OFF` を名前でも拒否                                                       |
| `packages/integrations/company/src/types.ts`                | `CompanyView.child`                                                                                                            |
| `apps/web/src/office/engine/office.ts`                      | メニューの未読バッジ、「返事アリ {n}」、秘書設定画面、子ども部屋での設定メニュー非表示・ドア/PCの説明                          |
| `apps/web/src/office/engine/screens.ts` / `data/menu.ts`    | `CHILD_MENU` の切り替え、子ども部屋でプロジェクト追加・置き場所の行を出さない                                                  |
| `apps/web/src/office/data/lines.ts`                         | 新しい文言（`alerts.replies`、秘書、子ども部屋のドア/PC）                                                                      |
| `scripts/child-config.mjs`                                  | ポート 3100 / 3543 / 8888、`.next-child`、データと作業フォルダの既定                                                           |
| `scripts/child-setup.mjs`                                   | 一度だけの準備（記録・社員・プロジェクト・`RULES.md`・`child.json`）                                                           |
| `scripts/child.mjs`                                         | 部屋の bridge（8888）とオフィス（3100 / 3543）の起動、`child.pid`                                                              |
| `scripts/child-stop.mjs`                                    | `child.pid` のプロセスとその下だけを停止                                                                                       |
| `scripts/office-phone.mjs`                                  | `OPENCEO_NEXT_DIST` を外から指定できるようにした（子ども部屋は `.next-child`）                                                 |
| `package.json`                                              | `child:setup` / `child:start` / `child:stop`                                                                                   |
| `docs/development/phone.md`                                 | 子ども部屋の入口と手順                                                                                                         |
| `docs/decisions/0090-...` / `0091-...`                      | 決定の記録                                                                                                                     |

### 2.2 mind_atlas（`C:\work\mind_atlas`）

`git diff --stat`（未コミット、2026-10-19 時点）: 4 ファイル、+113 / -54。

変更ファイル:

```text
package.json                     （verify:local-cloud を追加）
scripts/mind-atlas-bridge.mjs    （rename ルート、上書き受付、新規作成の排他）
src/App.tsx                      （ローカルの保存一覧・改名・上書き・別名保存）
src/ai/bridgeClient.ts           （target 付き保存、rename API）
```

新規（未追跡）:

```text
docs/local-cloud-files.md
scripts/audit-local-notebooks.mjs
scripts/backup-local-notebooks.mjs
scripts/local-cloud-files.mjs
scripts/verify-local-cloud-files.mjs
scripts/verify-local-cloud-ui.mjs
```

主な入口:

- bridge: `POST /api/cloud/notebooks`（`targetName` と `expectedUpdatedAt` があれば上書き）、`POST /api/cloud/notebooks/rename`（`{ name, title }`）。
- 実装本体: `scripts/local-cloud-files.mjs`（表示名、退避、時刻照合、形式照合、space 置換拒否、同時改名）。
- 画面: `src/App.tsx` の `manageLocalCloudSave` / `handleLocalRenameCloudNotebook` / `CloudLoadDialog`。
- 検査: `npm run verify:local-cloud`。

---

## 3. すでに検証したこと

### 3.1 OpenCEO

- `corepack pnpm run gate`: すべて通過（repository 契約、architecture boundary、external I/O、生成物の鮮度、Prettier、ESLint、全 package の typecheck・test・build、golden slice trace、offline vertical slice、Git 差分の空白検査）。
- 会社のテスト: **155件すべて通過**。子ども部屋の設定拒否、会話、仕事、渡す道具6つ、LAN の入口を含む。
- 画面のテスト: **159件すべて通過**。子ども用メニュー、通知、未読の印、秘書の設定画面を含む。
- `corepack pnpm run typecheck`: **32/32 成功**。
- `node scripts/child-setup.mjs` を一時フォルダ（`OPENCEO_CHILD_DATA_DIR` / `OPENCEO_CHILD_WORKSPACE`）で **2回** 実行。
  - 2回目も社員は1人、`deepseek-flash`、`trusted`、役職「Robloxゲーム作り担当」、プロジェクト1つ。
  - `child.json` に 3100 / 3543 / 8888 / `.next-child` が記録された。
  - 一時フォルダは確認後に消した。
- `node scripts/child.mjs`: `DEEPSEEK_API_KEY` がないとき、何も起動せずに止まることを確認。
- `node scripts/child-stop.mjs`: 動いていないときの空振り（安全に終わる）を確認。

### 3.2 mind_atlas

- `npm run typecheck`: 成功。
- `npm run build`: 成功（ローカルモード）。公開フラグ `VITE_MIND_ATLAS_PUBLIC_SERVICE=true` のビルドも成功。最後のビルドはローカルモード。
- `node scripts/verify-local-cloud-files.mjs`: **17 チェック成功**（KIF / PGN / SGF を含む形式、改名の永続化、退避の中身、古い/消えたファイル、形式不一致、パス拒否、同時改名、live space の保護）。
- `node scripts/verify-local-cloud-ui.mjs`: 隔離した fixture bridge と Vite ポートで、1280px と 390px の画面確認。改名、上書き、取消、履歴保持、別名保存、一覧の再表示、ローカルに Delete が無いこと、space の保護を確認。**5173 / 8787 と社長のノートブックは使っていない。**
- `npm run verify:hosted-service` と `npm run verify:hosted-public-ui`: 既存のオフライン検証で成功。
- 既存の総合 `npm run verify:ui` を隔離環境で実行: desktop、locale 切り替え、search、layout 切り替え、calendar まで成功。`verifyLocalDeveloperModeSurface` の **Bind this branch** で停止（オフライン fixture に実 bridge の repository/provider API がないため）。**全件成功は未確認。**

### 3.3 まだ動かしていないこと（共通）

- Git へのコミットはしていない。外部公開・送信・課金・Roblox 公開もしていない。

---

## 4. まだ検証していないこと

1. Mind Atlas の**実 bridge（8787）**での改名・上書き。bridge を再起動していないので、新しいルートはまだ動いているプロセスに入っていない。実ノートブックに対する改名・上書きも未実施。
2. OpenCEO メインの**新しいサーバーコードの反映**。再起動していない（3000 / 3443 は古いコードのまま動いている）。
3. 実機の通知（Windows、iPhone）が実際に表示されること。通知の許可、オフィスを前面に出したときに出さないこと、閉じている間は届かないこと。
4. 子ども部屋の**実際の起動**（`child:start`）。メインの会社が動いているため。
5. 子ども部屋の URL を、実際のスマホ・タブレットから開くこと（`https://<PCのIP>:3543/`）。
6. 実際の `DEEPSEEK_API_KEY` を使った、子ども部屋での会話。
7. 既存総合 UI 検証の **Bind this branch** で止まった1項目（Mind Atlas、オフライン fixture の制約）。
8. 204 個の履歴ファイルの整理（意図的に未実施。勝手に消さない）。

---

## 5. Codex にやってほしいこと

### (a) Mind Atlas bridge（8787）の再起動と、実機での改名・上書き確認

- 社長の都合のよいタイミングで bridge を再起動する（手順は §8.2）。メインの会社も一緒に動いている場合は、どのプロセスを止めるか先に確認する。
- 再起動後、ブラウザを更新し、**まず捨ててよい新しい保存**で試す。
  - 改名: 一覧の表示名が変わり、物理ファイル名と中身が変わらないこと。
  - 上書き: 同じ一覧の項目が置き換わり、前の内容が `.overwrite-backups/` に残ること。
  - わざと古い `expectedUpdatedAt` や違う形式で試し、拒否されること。
  - `space-...` の項目は置換が拒否され、改名だけできること。
- 既存のノートブックとバックアップは消さない。

### (b) OpenCEO メイン（3000 / 3443）の再起動

- **タイミングは社長の指示に従う。** 勝手に再起動しない。
- 再起動の手順は §8.1。再起動後に、オフィスが開くこと、社員と話せること、スマホの入口が生きていることを確認する。

### (c) 実機の通知の確認

- Windows と iPhone で、メニューの「通知を受け取る」から許可する。
- 社員に返事をさせる（または承認待ちを出す）。オフィスを前面から外した状態で、通知が1件だけ届くこと。
- 同じ返事で二度通知されないこと。別の端末で読むと、こちらの印が消えること。
- 通知を許可しない状態でも、部屋の「返事アリ {n}」とメニューのバッジが残ること。
- オフィスのタブを閉じている間は届かないこと（仕様どおり）を確認し、報告に「仕様」と書く。

### (d) 子ども部屋（3100 / 3543 / 8888）の起動確認

- 起動前に、その端末の環境へ `DEEPSEEK_API_KEY` を入れる（値を表示・保存しない）。
- `corepack pnpm run child:setup`（初回のみ）→ `corepack pnpm run child:start`。
- 確認すること:
  - PC `http://localhost:3100/` と、スマホ・タブレット `https://<PCのIP>:3543/` が開くこと。
  - 社員が「ロビー」1人だけで、モデルが `deepseek-flash` であること。
  - メニューが4つだけで、採用・設定・プロジェクト追加・振り返りが出ないこと。
  - 設定操作を直接送っても 403 になること。
  - メインの会社と Mind Atlas の記録が見えないこと。
  - `corepack pnpm run child:stop` で子ども部屋だけが止まり、メインの 3000 / 3443 / 5173 / 8787 が動き続けること。
  - 実際に1往復、DeepSeek と会話できること（課金が発生するので、社長の許可の範囲で）。

### (e) 今回の実装で見つかったバグの修正と、追加テスト

- バグを見つけたら、**失敗を再現する test を先に、または同じ変更で追加**する（OpenCEO `AGENTS.md` §6）。
- 直したら `corepack pnpm run gate` を通す。Mind Atlas 側は `npm run typecheck`、`npm run build`、`npm run verify:local-cloud` を通す。
- 特に見てほしいところ:
  - 通知: 初回表示で鳴らないこと、同じ呼び出しを二度知らせないこと、別端末で既読になったときの印、通知不許可時のバッジ。
  - 秘書: 役職「秘書」で任命されること、既存の秘書（コハル）を壊さないこと、役職を別名にしても任命が外れないこと（ADR 0080）。
  - 眠り: `resting.json` がない社員の後方互換、`until` が空のとき、15分×8回の見直し、証拠が出たときだけ起きること、数字が一時的に取れない1分で起きないこと。
  - 子ども部屋: サーバーの全ルートと `refuseInChildRoom()` の対応漏れがないか、道具6つの拒否、LAN GET と POST の Origin、`child:setup` の二重実行、`child:stop` がメインを止めないこと、ポート衝突時の止まり方。
  - 画面: メニューの未読バッジ、秘書の設定画面、子ども部屋で設定行が出ないこと。
  - Mind Atlas: 改名で物理名が変わらないこと、上書き前の退避、時刻・形式不一致の拒否、`space-...` の保護、同時改名。
- 見つけたが今回は直さないものは、`tasks/backlog.json`（OpenCEO）または Mind Atlas の課題として記録し、勝手に範囲へ混ぜない。

---

## 6. 守ること

- **メインの会社（3000 / 3443 / 5173 / 8787）を、社長の許可なく止めない・再起動しない。**
- 外部への公開・送信・課金 API の呼び出し・Roblox への公開をしない。
- 秘密情報を保存・表示しない。`DEEPSEEK_API_KEY` は環境変数のまま扱い、ファイル・ログ・コミットに出さない。
- 既存のノートブックデータと、204ファイル（358,445,044 バイト）のバックアップを消さない。`.overwrite-backups/` も消さない。
- git の未コミット変更を破棄・退避・整形・移動しない。コミットは社長の指示があってから。
- Mind Atlas の VPS 版・公開版（`server/` の hosted 実装、`mind-atlas.org`、VPS への SSH、デプロイ）には触れない。変更はローカル版だけ。
- メインの会社のデータ（`~/.openceo/companies/default`）を、子ども部屋の作業から読み書きしない。
- Mind Atlas のフォルダで **pnpm を実行しない**（npm 管理。pnpm で入れると依存が壊れる）。
- 判断が要ることは社長に返す。取り返しのつかない操作（削除、公開、送信、支払い、権限変更）は、社長の明示の承認なしに行わない。

---

## 7. 参照先

- OpenCEO:
  - `docs/decisions/0090-the-owners-notes-of-10-19.md`（通知・秘書・眠り）
  - `docs/decisions/0091-the-childs-room.md`（子ども部屋）
  - `docs/decisions/0088-the-owners-notes-of-10-18.md`（通知の土台）
  - `docs/decisions/0080-assignments-leave-and-a-quieter-room.md`（秘書・役割）
  - `docs/decisions/0074-what-the-owners-log-showed.md`（枠切れ）
  - `docs/development/phone.md`（スマホの入口、子ども部屋の追記）
  - `AGENTS.md`、`README.md`
- Mind Atlas:
  - `docs/local-cloud-files.md`（設計、バックアップ、検証、再起動）
  - `scripts/local-cloud-files.mjs`、`scripts/verify-local-cloud-files.mjs`、`scripts/verify-local-cloud-ui.mjs`
  - `AGENTS.md`（あれば）
- Mind Atlas の記録:
  - スペース「OpenCEO」>「仕事: OpenCEO改善4件＋子供用隔離Roblox部屋（2026-10-19）」
  - スペース「mind_atlas」>「[needs_review] ローカル保存ファイルの改名・上書き（2026-10-19）」
  - スペース「openceoの開発メモ」>「改善要望まとめ」>「10/19」（要望の原文）

---

## 8. 再起動手順

> すべて PowerShell で、社長が自分で実行できる形。`corepack pnpm run company` は、前の会社が残っていれば認識して止めてから起動する（ADR 0084）。別のソフトがポートを使っているときは、何も起動せずに止まる。

### 8.1 OpenCEO メイン（3000 / 3443）と、一緒に動いている Mind Atlas（5173）・bridge（8787）

いま `corepack pnpm run company`（または `start-company.bat`）で3つを1つの窓で動かしている場合:

1. その窓で **Ctrl+C**。3つとも止まる。
2. もう一度、次を実行する。

```powershell
cd C:\work\OpenCEO
corepack pnpm run company
```

- `company` は起動前に Claude Code を最新にする（`OPENCEO_UPDATE_TOOLS=0` で省略できる）。
- Mind Atlas は npm で起動される。Mind Atlas のフォルダで pnpm を実行しない。
- オフィスだけを起動し直したいとき（Mind Atlas と bridge を別の窓で動かしている場合。`company` を止めると3つとも止まるので注意）:

```powershell
cd C:\work\OpenCEO
corepack pnpm run office:phone
```

- ポートを変えている場合は `OPENCEO_WEB_PORT` / `OPENCEO_PHONE_PORT` を使う。

### 8.2 Mind Atlas bridge（8787）だけを再起動する

`company` ではなく Mind Atlas 側で起動している場合:

- `npm run dev:all` の窓: **Ctrl+C** で止めて、同じ窓で次を実行。

```powershell
cd C:\work\mind_atlas
npm run dev:all
```

- bridge だけを別の窓で動かしている場合: その窓を **Ctrl+C** で止めて、次を実行。

```powershell
cd C:\work\mind_atlas
npm run dev:bridge
```

- 再起動後、ブラウザを更新する。Mind Atlas の「クラウドに保存」「クラウドから読み込み」で一覧を開き、**捨ててよいファイル**で改名・上書きを試す。
- 5173（Mind Atlas の画面）は再起動しなくても、bridge の新しいルートは使える。ただし `dev:all` を止めると画面も止まるので、その場合は両方起動し直す。

### 8.3 子ども部屋（3100 / 3543 / 8888）

```powershell
cd C:\work\OpenCEO
corepack pnpm run child:setup    # 最初の1回だけ
corepack pnpm run child:start    # 起動（DEEPSEEK_API_KEY が必要）
corepack pnpm run child:stop     # 止める
```

- 起動前に、同じ PowerShell の環境へキーを入れる（値は画面に出さない・保存しない）。

```powershell
$env:DEEPSEEK_API_KEY = "<キー>"
```

- 起動すると、PC の URL と、スマホ・タブレット用の `https://<PCのIP>:3543/` が表示される。
- メインの 3000 / 3443 / 5173 / 8787 とは別のプロセス・別の記録・別の bridge。`child:stop` はメインを止めない。
- ポートがふさがっているときは、そのソフトを閉じてからやり直す（`child:start` は何も起動せずに止まる）。

---

## 9. 既知の注意点

### 9.1 子ども部屋のデータ分離

- 記録: `~/.openceo-child`（`OPENCEO_CHILD_DATA_DIR`）。メインの `~/.openceo/companies/default` は読まない。
- ビルド: `.next-child`（`OPENCEO_NEXT_DIST`）。メインの `.next-office`、gate の `.next` と混ざらない。
- Roblox のフォルダ: `~/OpenCEO-Child/Roblox`（`OPENCEO_CHILD_WORKSPACE`）。プロジェクトはこの1つだけ。
- 部屋専用 bridge: `127.0.0.1:8888`。`MIND_ATLAS_ATLAS_MCP=false` で、ノートの道具は社員に渡さない。
- 分離は「別の記録・別のプロセス・別の bridge・渡さない道具」で行っている。Windows の同じユーザーで動くので、OS の権限で分けたものではない。`.claude/settings.json` の deny 規則（`~/.openceo`、`~/sato/mind_atlas`、`~/sato/OpenCEO`、`~/.claude`、`~/.ssh`、`~/.aws`、`~/.gnupg`）は補助。

### 9.2 child mode の制限

- サーバーが 403 で断る操作: 採用、役職、秘書、モデル、承認、名前、休職、解雇、プロジェクト追加、振り返り、Mind Atlas の受け入れ、API 予算、自動振り返り、努力の量、担当、プロジェクトの置き場所、改善の削除・決定。
- 同僚の道具: 6つだけ。`add_project` / `create_project` / `set_role` / `assign_project` / `list_colleagues` / `talk_to_colleague` / `list_practices` / `propose_improvement` / `retire_practice` は渡さず、名前で呼ばれても断る。
- 画面: メニュー4つ、設定行なし。ドアは採用の代わりに子ども向けの説明、PC は Mind Atlas を開かず説明を返す。
- LAN の GET はペアリングなし。POST は正しい Origin が必要。PC 専用の操作は 403。**家の中だけで使う。**

### 9.3 ポートの衝突

- メイン: 3000（PC）、3443（スマホ HTTPS）、5173（Mind Atlas）、8787（bridge）。
- 子ども部屋: 3100（PC）、3543（スマホ HTTPS）、8888（部屋専用 bridge）。
- `child:start` は 3100 / 3543 / 8888 が空いていることを確かめ、ふさがっていれば起動しない。メインのポートは見ない・触らない。
- `company` は 8787 / 5173 / 3000 / 3443 が空いていることを確かめる。別のソフトが使っていれば、そのソフトを名指しして止まる。

### 9.4 通知

- 届くのは、オフィスのタブを開いているあいだだけ（サーバーを定期的に見ている）。閉じていれば、次に開いたときの黄色い印で分かる。
- スマホの iPhone は、Safari の共有から「ホーム画面に追加」したオフィスで通知が使える。
- 通知を許可しなくても、部屋の「返事アリ {n}」、メニューの未読数、社員ごとの印は残る。

### 9.5 Mind Atlas のローカル保存

- 既存のファイル名が安定した ID。改名は表示名だけ。
- 上書きは同じ形式・同じ更新時刻のときだけ。前の内容は `.overwrite-backups/` に残る。整理（削除）の仕組みはない。
- live の `space-...` は表示名の改名だけ。一覧からの置換は拒否される。
- 既存の非対話の保存は、これまでどおり新しいファイルを作る。
- 204 ファイルのバックアップと履歴は消さない。

### 9.6 その他

- Windows のファイアウォールで、Node.js の受信を「プライベート ネットワーク」で許可しておく（スマホ・タブレットの入口に必要）。
- Mind Atlas は npm 管理。OpenCEO は pnpm（`corepack pnpm`）。取り違えない。
- 新しいサーバーコードは、プロセスを再起動して初めて反映される。`next dev` ではないので、ファイルを変えただけでは反映されない。

---

## 10. Codex の作業開始チェックリスト

1. `git status --short --branch` と `git diff --stat` を、OpenCEO と mind_atlas の両方で読む。
2. この文書の §6（守ること）を確認する。メインの会社を止めない。
3. 社長から、いま触ってよい範囲（bridge 再起動、メイン再起動、実機確認、子ども部屋の起動）を確かめる。
4. 対象ごとに、§5 の (a)〜(e) のどれかを選ぶ。同時に複数を触らない。
5. 変更したら、OpenCEO は `corepack pnpm run gate`、Mind Atlas は `npm run typecheck` / `npm run build` / `npm run verify:local-cloud` を通す。
6. 実際に動かしたこと、動かしていないこと、失敗したことを分けて報告する。

---

作成日 2026-10-19、作成 コハル
