"use client";
import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { ScheduleRunsView } from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";
const client = new CompanyClient();
const counts = (values: Readonly<Record<string, number | null>>): string =>
  Object.entries(values)
    .map(
      ([key, value]) => `${key}: ${value === null ? "未確認" : String(value)}`,
    )
    .join(" / ");
/** Each schedule's runs and the result it last reported (ADR 0137, ADR 0157). */
export function ScheduleRunsPanel(): ReactElement {
  const [view, setView] = useState<ScheduleRunsView | null>(null),
    [problem, setProblem] = useState(""),
    [loading, setLoading] = useState(false);
  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      setView(await client.scheduleRuns());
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
  return h(
    "main",
    { className: "work-page" },
    h(
      "header",
      { className: "org-top" },
      h("a", { className: "org-back", href: "/" }, "← オフィス"),
      h("h1", { className: "org-title" }, "定期実行の記録"),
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
      problem
        ? h("p", { role: "alert", className: "work-warning" }, problem)
        : null,
      !view && !problem ? h("p", null, "読み込んでいます…") : null,
      view && view.schedules.length === 0
        ? h(
            "section",
            { className: "work-card" },
            h("h2", null, "まだ定期実行の記録はありません"),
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
