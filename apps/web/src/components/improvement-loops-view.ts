"use client";

import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import {
  POSTING_KPI_LABELS,
  type ImprovementView,
  type PostingTemplateSummary,
  type ToolTrialView,
} from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";

/**
 * The owner's improvement screen (ADR 0181): the three loops the company runs
 * to get better, one section each.
 *
 * 1. 道具: the agent tools' versions at the last start, and the newest trial
 *    of each kind of model.
 * 2. コンテンツ: each poster's templates and how they did, and what it tries
 *    next.
 * 3. 狙い: each account, its KPI and the owner's words, and who posts for it.
 *
 * Read-only. A trial's recommendation is not a change: the owner decides.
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

export function ImprovementLoopsPanel(): ReactElement {
  const [view, setView] = useState<ImprovementView | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        setView(await client.improvement());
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
          h(Tools, { view }),
          h(Content, { view }),
          h(Aims, { view }),
        )
      : null,
  );
}

function TopBar(): ReactElement {
  return h(
    "header",
    { className: "org-top" },
    h("a", { className: "org-back", href: "/" }, "← オフィス"),
    h("h1", { className: "org-title" }, "改善ループ"),
    h(
      "a",
      { className: "org-back dream-link", href: "/dreaming" },
      "発信の記憶 →",
    ),
    h(
      "p",
      { className: "org-lead" },
      "会社がよくなっていく3つの輪：道具（モデル）、コンテンツ（テンプレート）、狙い（テーマとアカウント）。記録は社員が書き、変えるかどうかは社長が決めます。",
    ),
  );
}

function Tools(props: { view: ImprovementView }): ReactElement {
  const { tools, trials } = props.view;
  return h(
    "section",
    { className: "loop-section", "aria-labelledby": "loop-tools" },
    h("h2", { id: "loop-tools" }, "1. 道具"),
    h(
      "p",
      null,
      tools.at
        ? `社員が使う道具の版（${when(tools.at)} の起動で読んだもの）と、新しいモデルを試した記録です。`
        : "社員が使う道具の版は、OpenCEO の次の起動で読みます。下は新しいモデルを試した記録です。",
    ),
    tools.rows.length > 0
      ? h(
          "table",
          { className: "loop-table" },
          h(
            "thead",
            null,
            h("tr", null, h("th", null, "道具"), h("th", null, "版")),
          ),
          h(
            "tbody",
            null,
            ...tools.rows.map((row) =>
              h(
                "tr",
                { key: row.provider },
                h("td", null, row.provider),
                h("td", null, row.version || "不明"),
              ),
            ),
          ),
        )
      : null,
    trials.latestByPurpose.length > 0
      ? h(
          "table",
          { className: "loop-table" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "用途"),
              h("th", null, "いま → 候補"),
              h("th", null, "分かったこと"),
              h("th", null, "勧め"),
            ),
          ),
          h(
            "tbody",
            null,
            ...trials.latestByPurpose.map((one) =>
              h(TrialRow, { key: one.id, one }),
            ),
          ),
        )
      : h(
          "p",
          { className: "loop-none" },
          "まだ試しの記録はありません。道具係の社員が record_tool_trial で記録すると、ここに用途ごとの最新が出ます。",
        ),
    h("p", null, trials.note),
  );
}

function TrialRow(props: { one: ToolTrialView }): ReactElement {
  const { one } = props;
  const found = [
    one.quality ? `品質: ${one.quality}` : "",
    one.speed ? `速さ: ${one.speed}` : "",
    one.cost ? `費用: ${one.cost}` : "",
  ].filter(Boolean);
  return h(
    "tr",
    null,
    h("td", null, one.purpose),
    h("td", null, `${one.current || "（なし）"} → ${one.candidate}`),
    h(
      "td",
      null,
      ...found.map((line, index) => h("div", { key: String(index) }, line)),
      h(
        "div",
        { className: "loop-none" },
        `${one.by}・${when(one.at)}・${one.evidence}`,
      ),
    ),
    h("td", { className: `loop-verdict ${one.verdict}` }, one.verdictLabel),
  );
}

function templatesText(list: readonly PostingTemplateSummary[]): string {
  return list
    .map((one) => {
      const figures = [
        one.impressions !== undefined
          ? `インプ ${String(one.impressions)}`
          : "",
        one.engagement !== undefined ? `反応 ${String(one.engagement)}` : "",
        one.followers !== undefined
          ? `フォロワー ${String(one.followers)}`
          : "",
      ].filter(Boolean);
      return `${one.template}: ${String(one.posts)}件${
        figures.length > 0 ? `（平均 ${figures.join("・")}）` : "（未計測）"
      }`;
    })
    .join(" ／ ");
}

function Content(props: { view: ImprovementView }): ReactElement {
  const { content } = props.view;
  return h(
    "section",
    { className: "loop-section", "aria-labelledby": "loop-content" },
    h("h2", { id: "loop-content" }, "2. コンテンツ"),
    h(
      "p",
      null,
      "発信する社員ごとの、テンプレートごとの結果（計測した投稿の平均）と、次に試すこと。",
    ),
    content.length > 0
      ? h(
          "table",
          { className: "loop-table" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "社員"),
              h("th", null, "テンプレート"),
              h("th", null, "次に試すこと"),
            ),
          ),
          h(
            "tbody",
            null,
            ...content.map((row) =>
              h(
                "tr",
                { key: row.id },
                h(
                  "td",
                  null,
                  row.name,
                  h(
                    "div",
                    { className: "loop-none" },
                    `${row.account || "アカウント未記録"}・投稿 ${String(row.posts)}件・計測待ち ${String(row.unmeasured)}件${
                      row.principlesVersion !== null
                        ? `・原則 v${String(row.principlesVersion)}`
                        : ""
                    }`,
                  ),
                ),
                h(
                  "td",
                  null,
                  row.templates.length > 0
                    ? templatesText(row.templates)
                    : "テンプレートの記録なし",
                ),
                h(
                  "td",
                  null,
                  row.tryNext.length > 0
                    ? row.tryNext.map((one, index) =>
                        h("div", { key: String(index) }, one),
                      )
                    : "まだありません",
                ),
              ),
            ),
          ),
        )
      : h(
          "p",
          { className: "loop-none" },
          "まだ発信の記憶を持つ社員はいません。",
        ),
  );
}

function Aims(props: { view: ImprovementView }): ReactElement {
  const { accounts } = props.view;
  return h(
    "section",
    { className: "loop-section", "aria-labelledby": "loop-aims" },
    h("h2", { id: "loop-aims" }, "3. 狙い"),
    h(
      "p",
      null,
      "アカウントごとの KPI と社長の言葉、出している社員。KPI とアカウントを変えるのは社長です。",
    ),
    accounts.length > 0
      ? h(
          "table",
          { className: "loop-table" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "アカウント"),
              h("th", null, "KPI"),
              h("th", null, "狙い"),
              h("th", null, "社員"),
            ),
          ),
          h(
            "tbody",
            null,
            ...accounts.map((row) =>
              h(
                "tr",
                { key: row.account },
                h(
                  "td",
                  null,
                  row.account,
                  h(
                    "div",
                    { className: "loop-none" },
                    `投稿 ${String(row.posts)}件`,
                  ),
                ),
                h(
                  "td",
                  null,
                  row.kpis.length > 0
                    ? row.kpis.map((one) => POSTING_KPI_LABELS[one]).join("・")
                    : "未記録",
                ),
                h("td", null, row.goal || "—"),
                h("td", null, row.people.join("、")),
              ),
            ),
          ),
        )
      : h(
          "p",
          { className: "loop-none" },
          "まだアカウントの記録はありません。",
        ),
  );
}
