"use client";

import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import {
  POSTING_KPI_LABELS,
  type DreamingRow,
  type DreamingView,
} from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";

/**
 * The owner's dreaming screen (ADR 0131): for each employee who posts, the
 * account and its KPI, the principles its last consolidation wrote, and
 * whether another one is due. Read-only: the employee writes the principles
 * itself, and the owner sees them here.
 */

const client = new CompanyClient();

function when(at: string): string {
  return new Date(at).toLocaleString("ja-JP", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function DreamingPanel(): ReactElement {
  const [view, setView] = useState<DreamingView | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        setView(await client.dreaming());
      } catch (error) {
        setProblem((error as Error).message);
      }
    })();
  }, []);

  return h(
    "main",
    { className: "dream-page" },
    h(TopBar, null),
    problem
      ? h("p", { className: "dream-message bad", role: "alert" }, problem)
      : null,
    !view && !problem
      ? h("p", { className: "dream-loading" }, "読み込んでいます…")
      : null,
    view
      ? h(
          "div",
          { className: "dream-body" },
          view.employees.length === 0
            ? h(
                "p",
                { className: "dream-empty" },
                "まだ発信の記憶を持つ社員はいません。発信チームの社員が note_posting_kpi でアカウントと KPI を記録すると、ここに出ます。",
              )
            : null,
          ...view.employees.map((row) => h(Card, { key: row.id, row })),
          h(
            "p",
            { className: "dream-lead" },
            "原則は、投稿の記録（型・題材・結果）を社員が読み返して書き直したものです（dreaming）。投稿そのものは消さず、原則はその圧縮です。KPI は社長が決めたもので、社員は変えません。",
          ),
        )
      : null,
  );
}

function TopBar(): ReactElement {
  return h(
    "header",
    { className: "org-top" },
    h("a", { className: "org-back", href: "/" }, "← オフィス"),
    h("h1", { className: "org-title" }, "発信の記憶"),
    h(
      "a",
      { className: "org-back", href: "/schedule-runs" },
      "定期実行の記録 →",
    ),
    h(
      "a",
      { className: "org-back dream-link", href: "/permissions" },
      "権限と予定 →",
    ),
    h(
      "a",
      { className: "org-back", href: "/improvement-loops" },
      "改善ループ →",
    ),
    h(
      "p",
      { className: "org-lead" },
      "発信する社員が、自分の投稿の記録から学んだこと（dreaming）。アカウントごとに KPI と原則が別々です。",
    ),
  );
}

function Card(props: { row: DreamingRow }): ReactElement {
  const { row } = props;
  return h(
    "section",
    { className: "dream-card", "aria-labelledby": `dream-${row.id}` },
    h(
      "header",
      { className: "dream-card-head" },
      h(
        "h2",
        { id: `dream-${row.id}` },
        row.name,
        row.title ? h("span", { className: "dream-title" }, row.title) : null,
      ),
      h(
        "p",
        { className: "dream-account" },
        row.account ? `${row.account}` : "アカウント未記録",
        row.kpi
          ? h("span", { className: "dream-kpi" }, POSTING_KPI_LABELS[row.kpi])
          : h("span", { className: "dream-kpi missing" }, "KPI 未記録"),
      ),
    ),
    row.goal ? h("p", { className: "dream-goal" }, `狙い: ${row.goal}`) : null,
    row.principles
      ? h(
          "div",
          { className: "dream-principles" },
          h(
            "p",
            { className: "dream-version" },
            `原則 v${String(row.principles.version)}・${when(row.principles.at)}・${String(row.principles.basedOn)}件の記録から`,
          ),
          h(
            "ul",
            null,
            ...row.principles.principles.map((one, index) =>
              h("li", { key: `p-${String(index)}` }, one),
            ),
          ),
          row.principles.tryNext.length > 0
            ? h(
                "div",
                { className: "dream-next" },
                h("p", { className: "dream-version" }, "次に試すこと"),
                h(
                  "ul",
                  null,
                  ...row.principles.tryNext.map((one, index) =>
                    h("li", { key: `n-${String(index)}` }, one),
                  ),
                ),
              )
            : null,
        )
      : h(
          "p",
          { className: "dream-none" },
          "まだ原則はありません。投稿の記録がたまると、社員が読み返してまとめます。",
        ),
    h(
      "div",
      { className: "dream-foot" },
      h(
        "span",
        null,
        `投稿 ${String(row.counts.posts)}件・計測待ち ${String(row.counts.unmeasured)}件・前回の整理から ${String(row.counts.sinceDreamPosts)}件`,
      ),
      h(
        "span",
        {
          className: `dream-state${
            row.due ? " due" : row.dreamedToday ? " done" : ""
          }`,
        },
        row.due
          ? "整理の時期"
          : row.dreamedToday
            ? "今日は整理済み"
            : "整理まで待ち",
      ),
    ),
  );
}
