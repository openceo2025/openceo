# 0169. プラン変更で報告される窓が変わったら、残りのある窓で寝ている社員を起こす

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-157
- 実装の状態（2026-12-14）: 実装済みです。会社のサーバーが変わったので、反映は OpenCEO の再起動のあとです。
- 関係: [0074](0074-what-the-owners-log-showed.md)、[0090](0090-the-owners-notes-of-10-19.md)、[0161](0161-who-used-the-plan-and-a-limit-the-windows-hide.md)

## Context

2026-12-14 15:04 UTC（12/15 00:04 JST）、社長は ChatGPT のプランを Plus から Pro に切り替えました。ChatGPT（`openai-plan` / Codex）の社員7人（アオイ、レン、ミツキ、ユイ、トワ、もる発信、アサヒ）は、Plus 時代の週次上限で寝たままの記録（`resting.json`、`window: "openai-rate-secondary"`、`until: 2026-12-19T04:00:07.000Z`）を持っていました。

切り替え後に Mind Atlas のブリッジが返す数字は、次のとおりでした。

- `openai-rate-primary` は利用可能で残り 94%（`resetAt: 2026-12-21T12:49:48.000Z`、detail は "Codex PROLITE plan remaining"）。
- `openai-rate-secondary` は利用不可（`available: false`、"Codex rate limit window unavailable"）。

`restingOf()` は、寝る原因になった窓（`note.window`）そのものが利用可能と報告されたときだけ起こしていました。古い窓が報告から消えた・利用不可になったプラン変更では、別の窓に残りがあっても、記録の時刻まで起きませんでした。Claude 月額の6人（カイ、ナオ、ソラ、シオリ、サクラ冠、マオ）は本当に `claude-plan-seven-day` が 0%（`resetAt: 2026-12-15T02:00:00.000Z`）で、これは枠切れとしてそのまま寝ています。

## Decision

1. **古い窓が利用不可または報告から消え、同じ派遣元の別の窓に残りがあるなら起こす。** `restingOf()` は、`note.window` の窓が `available: false` か provider の数字に存在せず、かつ同じ派遣元の別の窓が利用可能で残りがある（`value > 0` または `status: "allowed"`）と報告されたとき、`resting.json` を消して起こします。
2. **数字が言えないだけでは起こさない。** provider の数字が取れない（`null`）、どの窓にも残りの報告がない、窓が 0% のまま、のいずれかでは、これまでどおり記録の時刻まで寝ています。
3. **すでに古い記録で寝ていた7人は、記録を消して起こした。** 7人の `resting.json` を削除し、動いている OpenCEO が7人とも寝ていない（`available: true`）ことを確かめました。Claude の6人には触れていません。

## しないこと

- 窓が 0% のままの社員を起こすこと。
- Mind Atlas のブリッジや provider-usage の形を変えること。
- Claude 月額プランの窓（5時間・7日）の判定を変えること。

## Consequences

- プランを切り替えて報告される窓の形が変わっても、残りのある窓があれば社員は起きられます。
- 記録を消した7人はすぐ起きました。コードの変更は会社のサーバーが読み直したあと（OpenCEO の再起動後）から効きます。
- テスト: `service.test.ts` — 古い窓が利用不可または消えたとき、別の窓に残りがあれば起こす／どの窓にも残りの報告がなければ寝たままにする。
