"use client";
import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type {
  CoordinationView,
  GraphNode,
  WorkGraph,
} from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";
const client = new CompanyClient();
const status: Record<GraphNode["status"], string> = {
  pending: "依存先・着手待ち",
  starting: "開始を照合中",
  running: "作業中",
  checking: "成果の検査待ち",
  done: "検査を通過",
  blocked: "停止・照合待ち",
};
const counts = (values: Readonly<Record<string, number | null>>): string =>
  Object.entries(values)
    .map(
      ([key, value]) => `${key}: ${value === null ? "未確認" : String(value)}`,
    )
    .join(" / ");
export function WorkGraphsPanel(): ReactElement {
  const [view, setView] = useState<CoordinationView | null>(null),
    [problem, setProblem] = useState(""),
    [loading, setLoading] = useState(false);
  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      setView(await client.coordination());
      setProblem("");
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "読み込めませんでした。",
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const nodes = view?.state.graphs.flatMap((graph) => graph.nodes) ?? [];
  return h(
    "main",
    { className: "work-page" },
    h(
      "header",
      { className: "org-top" },
      h("a", { className: "org-back", href: "/" }, "← オフィス"),
      h("h1", { className: "org-title" }, "仕事と学習"),
      h(
        "nav",
        { className: "work-nav" },
        h("a", { href: "/requests" }, "頼んだこと"),
        h("a", { href: "/dreaming" }, "発信の記憶"),
        h(
          "button",
          { type: "button", onClick: () => void load(), disabled: loading },
          loading ? "更新中…" : "更新",
        ),
      ),
    ),
    h(
      "div",
      { className: "work-body" },
      h(
        "p",
        { className: "work-lead" },
        "作業が終わったあと、成果を検査して次へ進みます。結果不明の操作は繰り返さず、既存の実行と根拠を照合します。",
      ),
      problem
        ? h("p", { role: "alert", className: "work-warning" }, problem)
        : null,
      !view && !problem ? h("p", null, "読み込んでいます…") : null,
      view
        ? h(
            "div",
            { className: "work-summary" },
            ...[
              ["仕事グラフ", view.state.graphs.length],
              [
                "検査を通過",
                nodes.filter((node) => node.status === "done").length,
              ],
              [
                "検査待ち",
                nodes.filter((node) => node.status === "checking").length,
              ],
              [
                "停止・照合待ち",
                nodes.filter((node) => node.status === "blocked").length,
              ],
              ["学習の未読", view.state.episodes.length - view.state.cursor],
            ].map(([label, value]) =>
              h(
                "div",
                { key: label },
                h("span", null, label),
                h("strong", null, value),
              ),
            ),
          )
        : null,
      view?.state.graphs.length === 0
        ? h(
            "section",
            { className: "work-card" },
            h("h2", null, "まだ仕事グラフはありません"),
            h(
              "p",
              null,
              "担当者が仕事を分けると、依存関係・担当・検査結果がここに表示されます。既存の社員や予定は、そのまま使えます。",
            ),
          )
        : null,
      ...(view?.state.graphs ?? []).map((graph) =>
        h(Graph, { key: graph.id, graph, names: view?.names ?? {} }),
      ),
      view
        ? h(
            "section",
            { className: "work-card" },
            h("h2", null, "経験からの学習"),
            h(
              "p",
              null,
              `未読 ${String(view.state.episodes.length - view.state.cursor)}件 ／ 検査待ちの候補 ${String(view.state.candidates.filter((one) => one.status === "candidate").length)}件`,
            ),
            view.state.candidates.length === 0
              ? h(
                  "p",
                  { className: "work-muted" },
                  "仕事の検査結果がたまると、根拠を持つ学習候補を作れます。",
                )
              : null,
            ...view.state.candidates
              .slice(-12)
              .reverse()
              .map((candidate) =>
                h(
                  "details",
                  { key: candidate.id, className: "work-learning" },
                  h(
                    "summary",
                    null,
                    `${candidate.status === "active" ? "使用中" : candidate.status === "candidate" ? "候補・別担当の検査待ち" : "退役済み"} — ${candidate.project}`,
                  ),
                  h(
                    "p",
                    null,
                    `作成: ${view.names[candidate.writer] ?? candidate.writer} ／ 検査: ${candidate.reviewer ? (view.names[candidate.reviewer] ?? candidate.reviewer) : "未実施"}`,
                  ),
                  h(
                    "ul",
                    null,
                    ...candidate.principles.map((principle, index) =>
                      h("li", { key: index }, principle),
                    ),
                  ),
                  h(
                    "p",
                    { className: "work-muted" },
                    `根拠: ${candidate.sources.join(" / ")}`,
                  ),
                ),
              ),
            h(
              "p",
              { className: "work-muted" },
              "学習は次の仕事の参考です。社長の権限・KPI・モデルを変更しません。原則を退役させても、元の経験と読了位置は残ります。",
            ),
          )
        : null,
      view && view.schedules.length
        ? h(
            "section",
            { className: "work-card" },
            h("h2", null, "定期実行と、その結果"),
            h(
              "p",
              { className: "work-muted" },
              "実行の終了数は、投稿や業務成果の件数とは別です。予定と実行間隔は、この画面では変更しません。",
            ),
            ...view.schedules.map((schedule) =>
              h(
                "details",
                { key: schedule.id, className: "work-learning" },
                h(
                  "summary",
                  null,
                  `${schedule.id} — 実行記録 ${String(schedule.runs)}件 / 終了 ${String(schedule.ended)}件`,
                ),
                h(
                  "p",
                  null,
                  `同じ結果の連続記録: ${String(schedule.unchanged)}件`,
                ),
                schedule.result
                  ? h(
                      "div",
                      null,
                      h(
                        "p",
                        null,
                        `状態: ${schedule.result.state} ／ ${schedule.result.reason}`,
                      ),
                      h("p", null, `今回: ${counts(schedule.result.current)}`),
                      h("p", null, `当日: ${counts(schedule.result.daily)}`),
                      h(
                        "p",
                        { className: "work-muted" },
                        `観測: ${schedule.result.observedAt} ／ 根拠: ${schedule.result.evidence}`,
                      ),
                    )
                  : h("p", null, "業務成果の構造化記録はありません。"),
              ),
            ),
          )
        : null,
      view
        ? h(
            "p",
            { className: "work-muted" },
            `取得: ${new Date(view.at).toLocaleString("ja-JP")}`,
          )
        : null,
    ),
  );
}
function Graph({
  graph,
  names,
}: {
  graph: WorkGraph;
  names: Readonly<Record<string, string>>;
}): ReactElement {
  const passed = graph.nodes.filter((node) => node.status === "done").length;
  return h(
    "section",
    { className: "work-card" },
    h(
      "div",
      { className: "work-card-head" },
      h("h2", null, graph.title),
      h(
        "span",
        null,
        `${String(passed)} / ${String(graph.nodes.length)} 作業が検査を通過`,
      ),
    ),
    h("progress", {
      max: graph.nodes.length,
      value: passed,
      "aria-label": `${graph.title}の進捗`,
    }),
    h(
      "div",
      { className: "work-flow" },
      ...graph.nodes.map((node) =>
        h(
          "details",
          {
            key: node.id,
            id: `${graph.id}-${node.id}`,
            className: `work-node work-node-${node.status}`,
            open: node.status === "blocked",
          },
          h(
            "summary",
            null,
            h("span", { className: "work-badge" }, status[node.status]),
            h("strong", null, node.task),
          ),
          h(
            "p",
            null,
            `担当: ${names[node.assignee] ?? node.assignee} ／ 試行 ${String(node.attempts)} / ${String(node.maxAttempts)}`,
          ),
          h(
            "p",
            null,
            "先に必要な作業: ",
            node.dependencies.length
              ? node.dependencies.map((id, index) =>
                  h(
                    "span",
                    { key: id },
                    index ? " / " : "",
                    h("a", { href: `#${graph.id}-${id}` }, id),
                  ),
                )
              : "なし",
          ),
          h("p", null, `共有資源: ${node.resources.join(" / ") || "指定なし"}`),
          h(
            "ul",
            null,
            ...node.criteria.map((criterion, index) =>
              h("li", { key: index }, criterion),
            ),
          ),
          node.reason
            ? h("p", { className: "work-warning" }, node.reason)
            : null,
          node.evidence.length
            ? h(
                "p",
                { className: "work-muted" },
                `根拠: ${node.evidence.join(" / ")}`,
              )
            : null,
          node.turnId
            ? h("p", { className: "work-muted" }, `実行: ${node.turnId}`)
            : null,
          node.noRetry
            ? h(
                "p",
                { className: "work-warning" },
                "再実行せず、既存の実行と結果を照合します。",
              )
            : null,
        ),
      ),
    ),
  );
}
