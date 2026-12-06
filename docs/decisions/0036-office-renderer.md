# 0036. オフィスの描画をcanvas 2Dとデータファイルに置く

- Status: Accepted
- Date: 2026-08-23
- Supersedes: [0008](0008-web-framework-pinning.md) のPhaser固定部分のみ。Next.js 16.3.0とReact 19.2.8の固定は維持する。

## Context

[ADR 0008](0008-web-framework-pinning.md) はオフィス描画にPhaser 4.2.1を固定し、`OFF-001` はその方針で `apps/web/src/office/scene.ts` を実装しました。

2026-08-23時点で実測した結果は次の通りです。

- `apps/web` を起動して表示されるDOMに `canvas` は0個、`window.Phaser` は `undefined` です。`scene.ts` はどのモジュールからもimportされていません。ページが読むのは `scene-model.ts`（見た目をデータとして返す純関数）までで、canvasへ適用する側が接続されていません。
- `scene.ts` はテストからも意図的に除外されています。canvasとWebGL contextを要するため、通常のテスト経路へheadless browserを入れるか、何も証明しないmock Phaserを書くかの二択になるからです（INV-018）。
- 同じ期間に `prototypes/office/`（`OFF-002` で `apps/web/src/office/` へ移設）で、素のcanvas 2Dによる歩けるオフィスが実装されました。2マップ、カメラ追従、A/Bボタンのメニュー、図鑑、スマホ向けレイアウトを持ち、テスト72件が通っています。描画に必要な外部ライブラリはありません。
- 両者の活動語彙は一致しています。`OFFICE_ACTIVITIES`（`idle`、`reading`、`typing`、`running_command`、`building`、`waiting_for_approval`、`carrying_artifact`、`finished`、`failed`、`unknown`）と、プロトタイプの活動idは `unknown` を除いて同一です。

つまり、固定したエンジンは一度も画面を描いておらず、描いている実装はそのエンジンを使っていません。

## Decision

オフィスの描画は、Phaserではなく素のcanvas 2Dで行います。

1. `apps/web` からPhaser依存を外し、`scene.ts` を削除します。失われる実装はこの1ファイルだけで、テスト対象ではありませんでした。
2. 描画対象の内容（マップ、登場人物、セリフ、メニュー、図鑑）はコードではなくデータファイルに置きます。エンジンは内容を持ちません。
3. 何を表示するかの判断は、これまで通り純関数に置きます。`projection.ts` が「イベント列からオフィスの状態」を、presentation側が「状態から見た目」を決め、canvasはその結果を適用するだけにします。canvasを必要とする層にルールを置きません。
4. Next.js 16.3.0とReact 19.2.8の固定は変更しません。ページとシェルはReactのまま、canvasはmount時に接続します。

## Consequences

- 描画がテストしやすくなります。canvasを持たない環境でも、エンジンのモジュールを直接importして、入力・移動・当たり判定・メニュー遷移・図鑑の中身を検査できます。プロトタイプの72件はこの形で書かれています。
- 依存が1つ減ります。ゲームエンジンの更新に追随する義務がなくなります。
- 得られない機能があります。物理、タイルマップのローダー、パーティクル、シーン管理、WebGLのバッチ描画は自前になります。現在の要件（16px タイル、少数のスプライト、カメラ追従）ではどれも必要ありません。将来、演出のためにこれらが必要になった場合は、このADRをsupersedeして再検討します。
- `OFF-001` のevidenceにあるPhaser scene実装は、履歴としては正しい記録です。この決定はそれを誤りとしません。接続されないまま別の実装が先に動いた、という事実を記録して方針を合わせます。

## Verification

- `apps/web` のdependenciesに `phaser` が存在しないこと。
- `apps/web/src` に `scene.ts` が存在せず、`from "phaser"` を含むsourceが無いこと。
- オフィスの描画・入力・メニューのテストが、canvas無しの通常テスト経路で走ること。
