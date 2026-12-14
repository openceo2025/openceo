# 0157. 仕事グラフと学びの候補の道具を消す

- Status: Accepted
- Date: 2026-12-14
- Tasks: CO-145
- 実装の状態（2026-12-14）: 実装済みです。道具の一覧が変わるのは、OpenCEO の再起動のあとです。
- Supersedes: [0134](0134-checked-work-graphs-and-learning.md)、[0137](0137-work-and-learning-progress.md) のうち仕事グラフと学びの候補の部分

## Context

[0134](0134-checked-work-graphs-and-learning.md)（2026-11-10、CO-115）で、仕事グラフの道具5個（`create_work_graph`、`read_work_graph`、`advance_work_graph`、`check_work_graph_node`、`link_work_graph_run`）と、学びの候補の道具4個（`write_learning_candidate`、`read_learning_batch`、`promote_learning_candidate`、`retire_learning_candidate`）を足しました。[0137](0137-work-and-learning-progress.md) で、それを見る画面 `/work-graphs` を足しました。

2026-12-14 の週の点検で、会社の記録を数えました。

- 2,535 回のやりとりのうち、9個の名前が出るのは、2026-12-14 の社長の依頼と、それへの返事の2回だけでした。どの社員も一度も呼んでいません。
- 保存のファイル `coordination.json` は、仕事グラフ 0 件、学びの候補 0 件、読んだ位置 0 でした。中身は、プロジェクトの実行が終わるたびに自動で書かれた「結果は未検査」の記録 413 件（2026-11-10 から 2026-12-14）だけでした。
- 9個は、全社員の道具の一覧と説明に載り続け、毎回の会話の分量を増やしていました。

社長は 2026-12-14 に「②のA（work graphと学びの候補の道具）は消して」と決めました。

## Decision

- 9個の道具を、MCP の一覧、会社の道具の受け口、サービスから外します。呼ばれても「そんな道具はありません」と断ります。
- 仕事グラフと学びの候補の仕組み（`coordination.ts`）、その保存（`coordination()`、`saveCoordination()`）、実行が終わるたびに書いていた記録、新しい会話の頭に足していた文脈を外します。
- 会社のデータの `coordination.json` は、読まず、書かず、消しません。あとで戻すときのために、そのまま残します。
- [0137](0137-work-and-learning-progress.md) の画面のうち、定期実行の記録（実行の数と、報告された結果）だけは、ほかに見る場所がないので残します。画面は `/schedule-runs`（「定期実行の記録」）、読み口は `GET /api/company/schedule-runs` に名前を変えます。仕事グラフと学びの部分は外します。
- 次のものは同じ仲間に見えますが、消しません: 投稿の学び（`read_posting_learning_batch`、`write_posting_principles`、`retire_posting_principles`、投稿の経験）、仕事の状態（`read_work_state`、`write_work_state`、[0124](0124-work-state-layer-phase-1.md)）、会社のやり方（`propose_improvement`、`retire_practice`）、Publisher の送信の印（`publication-attempts.jsonl`）。

## Consequences

- 社員の道具の一覧が9個減ります。効くのは OpenCEO の再起動のあとです。
- 仕事を依存つきで分けて回すときは、これまでどおり `assign_work` と仕事の状態を使います。
- 戻すときは、このコミットを取り消せば、残した `coordination.json` をそのまま読み直せます。

## Verification

- オフラインのテストで、9個とも断られること、プロジェクトの実行が終わっても `coordination.json` が変わらないことを確かめます。
- MCP の一覧のテストから9個を外しました。
- 実際の社員の道具の一覧は、再起動のあとに確かめます。
