"use client";

import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type {
  RequestState,
  RequestView,
  RequestWaiting,
  RequestsView,
} from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";

/**
 * The owner's request list (CO-093, ADR 0116): what they asked of whom, the
 * state, what is waited for, the answer, and the pages the work made.
 *
 * Every word and every state here came from the company's records. The page
 * only groups them: what is still open first, what has ended after. A row
 * opens to the full words and answer, and to the ways into the office and
 * the report pages.
 */

const client = new CompanyClient();

export function RequestsPanel(): ReactElement {
  const [view, setView] = useState<RequestsView | null>(null);
  const [bad, setBad] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      setView(await client.requests());
      setBad("");
    } catch (error) {
      setBad((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!view) {
    return h(
      "main",
      { className: "req-page" },
      h(TopBar, { load, loading }),
      bad
        ? h("p", { className: "req-message bad", role: "alert" }, bad)
        : h("p", { className: "req-loading" }, "読み込んでいます…"),
    );
  }

  const open = view.requests.filter(
    (one) => one.state === "running" || one.state === "waiting",
  );
  const ended = view.requests.filter(
    (one) => one.state !== "running" && one.state !== "waiting",
  );

  return h(
    "main",
    { className: "req-page" },
    h(TopBar, { load, loading }),
    bad ? h("p", { className: "req-message bad", role: "alert" }, bad) : null,
    h(
      "div",
      { className: "req-body" },
      h(
        "section",
        { className: "req-section", "aria-labelledby": "req-open" },
        h(
          "h2",
          { id: "req-open" },
          "まだ終わっていない",
          h("span", { className: "req-count" }, `${String(open.length)}件`),
        ),
        open.length === 0
          ? h(
              "p",
              { className: "req-empty" },
              "いま待っていることはありません。",
            )
          : h("ul", { className: "req-list" }, ...rowsOf(open)),
      ),
      h(
        "section",
        { className: "req-section", "aria-labelledby": "req-ended" },
        h(
          "h2",
          { id: "req-ended" },
          "終わったもの",
          h("span", { className: "req-count" }, `${String(ended.length)}件`),
        ),
        ended.length === 0
          ? h("p", { className: "req-empty" }, "まだありません。")
          : h("ul", { className: "req-list" }, ...rowsOf(ended)),
      ),
      view.left !== undefined
        ? h(
            "p",
            { className: "req-left" },
            `古い終わったもの${String(view.left)}件は省いています。`,
          )
        : null,
    ),
  );
}

function topBarActions(load: () => Promise<void>, loading: boolean) {
  return h(
    "button",
    {
      type: "button",
      className: "req-refresh",
      onClick: () => void load(),
      disabled: loading,
    },
    loading ? "読み直しています…" : "読み直す",
  );
}

function TopBar(props: {
  readonly load: () => Promise<void>;
  readonly loading: boolean;
}): ReactElement {
  return h(
    "header",
    { className: "org-top" },
    h("a", { className: "org-back", href: "/" }, "← オフィス"),
    h("h1", { className: "org-title" }, "頼んだこと"),
    topBarActions(props.load, props.loading),
    h(
      "a",
      { className: "org-back req-link", href: "/permissions" },
      "権限と予定 →",
    ),
    h(
      "p",
      { className: "org-lead" },
      "社長が社員に頼んだことを、仕事の記録から並べています。開くと、頼んだ言葉・いまの状態・何を待っているか・返事・報告ページが出ます。",
    ),
  );
}

function rowsOf(rows: readonly RequestView[]): ReactElement[] {
  return rows.map((one) => h(Row, { key: one.id, row: one }));
}

function Row(props: { readonly row: RequestView }): ReactElement {
  const one = props.row;
  return h(
    "li",
    { className: "req-item" },
    h(
      "details",
      { className: "req-row" },
      h(
        "summary",
        { className: "req-summary" },
        h("span", { className: "req-name" }, one.employeeName),
        one.employeeTitle
          ? h("span", { className: "req-title" }, one.employeeTitle)
          : null,
        h(
          "span",
          { className: `req-state req-state-${one.state}` },
          stateText(one.state),
        ),
        one.toAll ? h("span", { className: "req-all" }, "全員に") : null,
        one.unread ? h("span", { className: "req-new" }, "新しい返事") : null,
        h("span", { className: "req-at" }, when(one.at)),
        one.tokens ? tokensBadge(one.tokens) : null,
        h("span", { className: "req-said" }, one.said.replace(/\s+/gu, " ")),
      ),
      h(
        "div",
        { className: "req-detail" },
        h("p", { className: "req-label" }, "社長が頼んだこと"),
        h("p", { className: "req-words" }, one.said),
        one.queued
          ? h(
              "p",
              { className: "req-note" },
              "まだ本人に伝わっていません。手が空きしだい伝えます。",
            )
          : null,
        h("p", { className: "req-label" }, "いま"),
        h(
          "p",
          { className: "req-now" },
          `${stateText(one.state)}${
            waitingText(one.waiting) ? `・${waitingText(one.waiting)}` : ""
          }`,
        ),
        one.waiting.kind === "owner"
          ? h(
              "p",
              { className: "req-owner" },
              "社長の操作が要ります。オフィスで返事をしてください。",
            )
          : null,
        one.helpers.length > 0
          ? h(
              "p",
              { className: "req-helpers" },
              "手伝った人: ",
              ...one.helpers.map((two, index) =>
                h(
                  "span",
                  { key: two.id, className: "req-helper" },
                  index > 0 ? "、" : "",
                  `${two.name}（${helperStateText(two.state)}）`,
                ),
              ),
            )
          : null,
        one.reply
          ? h(
              "div",
              { className: "req-answer" },
              h(
                "p",
                { className: "req-label" },
                one.finishedAt
                  ? `返事（${when(one.finishedAt)}）`
                  : "ここまでの返事",
              ),
              h("p", { className: "req-reply" }, one.reply),
            )
          : null,
        one.error
          ? h(
              "div",
              { className: "req-error", role: "alert" },
              // Said even while somebody else is still working on it: the
              // newest record failed, and the owner should know before the
              // answer arrives.
              h(
                "span",
                { className: "req-error-label" },
                one.state === "failed" || one.state === "stopped"
                  ? "失敗の理由："
                  : "最新の記録：",
              ),
              one.error,
            )
          : null,
        one.pages.length > 0
          ? h(
              "div",
              { className: "req-pages" },
              h("p", { className: "req-label" }, "報告ページ・画面"),
              ...one.pages.map((page) =>
                h(
                  "a",
                  {
                    key: page.id,
                    className: "req-page-link",
                    href:
                      page.kind === "report"
                        ? `/report/${encodeURIComponent(page.id)}/`
                        : `/preview/${page.id}`,
                    target: "_blank",
                    rel: "noreferrer",
                  },
                  `${page.kind === "report" ? "報告" : "画面"}: ${page.title}`,
                ),
              ),
            )
          : null,
        h(
          "p",
          { className: "req-into" },
          h(
            "a",
            {
              href: `/#call=${encodeURIComponent(`employee:${one.employeeId}`)}`,
            },
            `オフィスで${one.employeeName}の会話を開く →`,
          ),
        ),
      ),
    ),
  );
}

function stateText(state: RequestState): string {
  if (state === "running") return "作業中";
  if (state === "waiting") return "待っています";
  if (state === "done") return "終わりました";
  if (state === "failed") return "失敗しました";
  return "止めました";
}

function helperStateText(state: string): string {
  if (state === "starting") return "始めています";
  if (state === "running") return "作業中";
  if (state === "failed") return "失敗しました";
  return "終わりました";
}

function waitingText(waiting: RequestWaiting): string {
  switch (waiting.kind) {
    case "answer":
      return `${waiting.who.join("、")}が作業中`;
    case "free":
      return `${waiting.who}の手が空くのを待っています`;
    case "resume":
      return `${when(waiting.at)}ごろ、自動で続きを始めます`;
    case "result":
      return `${waiting.who.join("、")}へ結果を伝えるのを待っています`;
    case "owner":
      return `社長の操作待ち: ${waiting.what}`;
    case "note":
      return `${waiting.what}${
        waiting.nextCheck ? `（次に見る: ${when(waiting.nextCheck)}）` : ""
      }`;
    case "schedule":
      return `${waiting.what}（${waiting.repeat || "予約"}、次は ${when(
        waiting.at,
      )}）`;
    default:
      return "";
  }
}

/** A time on the owner's clock: 「11/06 12:34」. */
function when(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return `${String(at.getMonth() + 1)}/${String(at.getDate())} ${String(
    at.getHours(),
  ).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/**
 * What a request cost (ADR 0165): measured tokens, and how many of its
 * turns nobody measured, so a small number is not taken for the whole.
 */
function tokensBadge(tokens: {
  readonly measured: number;
  readonly unmeasured: number;
}): ReactElement {
  const amount =
    tokens.measured >= 1_000_000
      ? `${(tokens.measured / 1_000_000).toFixed(1)}M`
      : tokens.measured >= 1_000
        ? `${String(Math.round(tokens.measured / 1_000))}k`
        : String(tokens.measured);
  return h(
    "span",
    {
      className: "req-tokens",
      title: `測ったトークン ${tokens.measured.toLocaleString("ja-JP")}${tokens.unmeasured > 0 ? `、測っていない回 ${String(tokens.unmeasured)}` : ""}`,
    },
    `${amount} トークン${tokens.unmeasured > 0 ? `（未計測 ${String(tokens.unmeasured)}回）` : ""}`,
  );
}
