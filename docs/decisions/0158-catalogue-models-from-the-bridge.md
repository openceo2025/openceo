# 0158. 図鑑の AIモデルを、ブリッジの一覧から作る

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-146
- 実装の状態（2026-12-14）: 実装済みです。オフィスの画面と会社のサーバーの両方が変わるので、反映は OpenCEO の再起動のあとです。
- Supersedes: [0038](0038-personas-agencies-and-employments.md) のうち「人格（モデル）が図鑑の項目を持つ」部分、[0044](0044-mind-atlas-read-only-overlay.md) のうち「model を図鑑の ID に変換する」部分、[0042](0042-first-agent-provider.md) のうち料金表の置き場所

## Context

図鑑（`apps/web/src/office/data/catalogue.ts`）の「AIモデル」は、2026-08-15 に手で書いた一覧でした。Anthropic は Fable 5・Opus 5・Sonnet 5・Haiku 4.5、OpenAI は gpt-5.6 の4つ、ほかに Google・xAI・Meta・DeepSeek・Alibaba・Z.ai のモデルです。2026-12-14 の週の点検の時点で、社員が実際に使っているのは Opus 5.5・Sonnet 5.5・Fable 5.2・gpt-6.1／6.2 で、どれも図鑑にありませんでした。料金表（`packages/integrations/agents/src/pricing.ts`）も同じ古さでした。

一方、社員のモデルを選ぶ画面は、すでに Mind Atlas のブリッジの一覧から作っていました（[0079](0079-models-access-and-erasing.md)、`modelChoices`）。モデルが出るたびに古くなるのは、手で書いた図鑑の側だけです。

社長は 2026-12-14 に「②のC: 図鑑のモデル欄をブリッジの一覧から作るようにして」と決めました。

## Decision

### 図鑑の AIモデルは、選ぶ画面と同じ一覧から作る

- `catalogue.ts` から「AIモデル」の分類と、その評価の軸（`scales.ai`）を消します。手で書いたモデル名はリポジトリに残しません。`catalogue.ts` に残るのは、派遣元（契約の枠）の説明とサービスです。
- 会社のサービスに `modelCatalogue()`（`GET /api/company/models/catalogue`）を足します。派遣元（`AGENCY_KINDS`）ごとに、その派遣元の選ぶ画面が出すもの（`modelChoices` と同じ中身）を、ブリッジを1回だけ読んで返します。このPCのモデル（LM Studio・llama.cpp）は、選ぶ画面と同じく、そのサーバーに聞きます。
- オフィスは、図鑑を開くたびにこれを読み直し、名前を持ち越しません。並びは「派遣元（契約の枠）→ AIモデル → サービス…」のままです。AIモデルの中は 派遣元 → モデル → モデルのページ で、左右のページ送りはブリッジのモデルの中だけを回ります。
- モデルのページに出すのは、ブリッジが返した名前・モデルID・力の入れ方の段階と、下の料金だけです。手で付けていた評価のバーと絵は、モデルには出しません。
- 一覧が取れないときは、古い名前を出さずに「いまは一覧を取れません」と出し、理由（ブリッジが動いていない、サーバーに届かない など）を添えます。会社につながっていないオフィス（台本の再生、Mind Atlas の重ね表示）も同じです。

### 料金は、根拠のある料金表に同じモデルIDがあるときだけ

- 料金表を `packages/domain/src/model-rates.ts` に移します。純粋なデータと整数の計算だけなので domain に置け、図鑑（`apps/web`）と Control Plane のアダプター（`@openceo/integration-agents`、ここからは再エクスポート）が同じ表を読みます。会社のパッケージやオフィスが Anthropic の SDK に依存することはありません。
- 2026-12-14 に公式の料金ページ（`https://platform.claude.com/docs/en/about-claude/pricing`）で確かめ、Claude Fable 5.2（入力 $8・出力 $40・キャッシュ読み $0.20・5分の書き込み $10）、Claude Opus 5.5（$4・$20・$0.20・$5）、Claude Sonnet 5.5（$2・$10・$0.10・$2.50）を足しました。前からの3つ（Opus 5・Sonnet 5・Haiku 4.5）も同じ日に同じ値であることを確かめ、`RATES_CHECKED` を 2026-12-14 にしました。
- Claude Haiku 5.5 は載せません。5分の書き込みが $0.125（整数のセントにならない）で、10万トークンを境に料金が変わるからです。丸めた値や、片方の段だけを載せることはしません。
- 図鑑の料金の行は次のとおりです。
  - 月額プランの派遣元: 「月額プランの枠で使う（トークンごとの請求なし）」
  - このPCの派遣元: 「このPCで動く（料金なし）」
  - Anthropic の API の派遣元: 料金表に**同じモデルID**があれば、その料金と出典・確認日。なければ「料金未登録」
  - それ以外の API の派遣元（OpenAI・DeepSeek・GLM）: 「料金未登録」
- 名前が近いだけのモデルの料金は使いません。たとえばブリッジは Haiku 4.5 を `claude-haiku-4-5-20251001` と日付付きで返し、料金表は `claude-haiku-4-5` なので、図鑑では「料金未登録」です。
- 会社の費用の集計は、もともと料金表を使っていません。ブリッジが返す実費（`costUsd`）を台帳に記録しています（`packages/integrations/company/src/service.ts` の `microUsdOf`）。この変更で集計は変わりません。料金表を使う計算は Control Plane のアダプター（`costInCents`）だけで、表の場所が変わっても中身と結果は同じです。

### 社員の名前

- 台本のオフィスの雇用（`data/world.ts`）は、図鑑の項目の代わりにモデルIDを持ち、それを名前として出します。
- Mind Atlas の重ね表示は、Mind Atlas が記録したモデル名をそのまま出します。図鑑の ID への変換と「（図鑑に未登録）」の表示はなくなります。
- 社員の「使用モデル」の行は、図鑑が開かれて、その社員の派遣元の一覧にそのモデルがあれば、モデルのページへ開けます。

## Consequences

- 新しいモデルは、ブリッジが一覧に載せた時点で図鑑に出ます。2026-12-14 に main に入った Mind Atlas のブリッジの修正（Fable を、使える API キーなら出す。プランで見えたモデルを覚える）が効けば、Fable 5.2 と 5.5 系が API の派遣元にも出ます。修正前のブリッジでも、図鑑はブリッジが返すものだけを出すので、おかしくはなりません（2026-12-14 の時点で、月額プランの一覧にはすでに Fable 5.2 が出ています）。
- 料金は、だれかが公式の値を確かめて料金表に足すまで「料金未登録」です。OpenAI・DeepSeek・GLM の料金表はありません。
- 図鑑から Google・xAI・Meta・Alibaba・Z.ai など、契約していない会社のモデルの紹介が消えます。派遣元のない会社のモデルは、どの社員も使えないからです。
- 図鑑の絵（`public/office/catalogue.png`）は、モデルの絵を除いて作り直しました。

## Verification

- `packages/domain/src/model-rates.test.ts`: 現行の3モデルの料金、同じモデルIDだけを見ること、整数のセント。
- `packages/integrations/company/src/service.test.ts`: `modelCatalogue()` がブリッジを1回だけ読み、各派遣元が選ぶ画面と同じであること。ブリッジがないとき、どの派遣元もモデル名を出さず理由を言うこと。
- `apps/web/src/office/engine/catalogue-models.test.ts`: 一覧から作られる・空のとき・読み込み中・失敗・会社なし・料金あり・料金未登録・月額プラン・社員のモデルからページへ。
- `apps/web/src/office/data/data.test.ts`: `catalogue.ts` に AIモデルの分類がないこと。
