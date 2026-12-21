"use client";

import { createElement as h, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  readRepeat,
  repeatText,
  type MeasureFigures,
  type PermissionDefinition,
  type PermissionsRow,
  type PermissionsView,
  type ScheduleView,
  type TurnComparison,
} from "@openceo/integration-company";
import { toolAllowed } from "@openceo/domain";
import { CompanyClient } from "@openceo/integration-company/client";

/**
 * The owner's permission panel (ADR 0109, ADR 0130): one row per employee,
 * with model, effort, access and posting level as dropdowns, and every
 * schedule.
 *
 * The choices come from the server: the models their agency offers, the
 * efforts their model takes, and the permission definitions. What is shown
 * is what the server keeps: each change is sent at once, checked there, and
 * the panel shows the answer. Posting is one of three levels; there are no
 * destinations or daily counts to fill in.
 */

const client = new CompanyClient();

interface NewSchedule {
  readonly employeeId: string;
  readonly repeat: string;
  readonly project: string;
  readonly text: string;
}

export function PermissionsPanel(): ReactElement {
  const [view, setView] = useState<PermissionsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    readonly bad: boolean;
    readonly text: string;
  } | null>(null);
  const [adding, setAdding] = useState<NewSchedule>({
    employeeId: "",
    repeat: "",
    project: "",
    text: "",
  });

  const run = async (
    action: () => Promise<PermissionsView | unknown>,
    done: string,
  ) => {
    setBusy(true);
    try {
      const answer = await action();
      const next =
        answer && typeof answer === "object" && "definitions" in answer
          ? (answer as PermissionsView)
          : await client.permissions();
      setView(next);
      setMessage({ bad: false, text: done });
      return true;
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const loaded = await client.permissions();
        setView(loaded);
        // From the organization table: a schedule to make from a row.
        const asked = new URLSearchParams(window.location.search);
        if (asked.has("repeat") || asked.has("text")) {
          const named = asked.get("employee") ?? "";
          const row = asked.get("text") ?? "";
          const who =
            loaded.employees.find(
              (one) => one.id === named || one.name === named,
            ) ??
            loaded.employees.find((one) => one.name && row.includes(one.name));
          setAdding({
            employeeId: who?.id ?? "",
            repeat: asked.get("repeat") ?? "",
            project:
              loaded.projects.find((one) => row.includes(one.name))?.id ?? "",
            text: row,
          });
          window.setTimeout(
            () =>
              document
                .getElementById("perm-add")
                ?.scrollIntoView({ block: "start" }),
            0,
          );
        }
      } catch (error) {
        setMessage({ bad: true, text: (error as Error).message });
      }
    })();
  }, []);

  if (!view) {
    return h(
      "main",
      { className: "perm-page" },
      h(TopBar, null),
      message
        ? h("p", { className: "perm-message bad", role: "alert" }, message.text)
        : h("p", { className: "perm-loading" }, "読み込んでいます…"),
    );
  }

  const names = new Map(view.employees.map((one) => [one.id, one.name]));
  const reading = adding.repeat.trim() ? readRepeat(adding.repeat) : null;
  const access = view.definitions.find((one) => one.id === "access");
  const posting = view.definitions.find((one) => one.id === "posting");
  const artifact = view.definitions.find((one) => one.id === "artifact");

  return h(
    "main",
    { className: "perm-page" },
    h(TopBar, null),
    message
      ? h(
          "p",
          {
            className: `perm-message${message.bad ? " bad" : ""}`,
            role: message.bad ? "alert" : "status",
          },
          message.text,
        )
      : null,
    h(
      "div",
      { className: "perm-body" },
      h(
        "section",
        { className: "perm-section", "aria-labelledby": "perm-who" },
        h("h2", { id: "perm-who" }, "社員と権限"),
        h(
          "div",
          { className: "perm-scroll" },
          h(
            "table",
            { className: "perm-grid perm-people" },
            h(
              "thead",
              null,
              h(
                "tr",
                null,
                h("th", { scope: "col" }, "社員"),
                h("th", { scope: "col" }, "モデル"),
                h("th", { scope: "col" }, "エフォート"),
                h(
                  "th",
                  { scope: "col", title: access?.help },
                  access?.label ?? "作業中の確認",
                ),
                h(
                  "th",
                  { scope: "col", title: posting?.help },
                  posting?.label ?? "外への発信",
                ),
                h(
                  "th",
                  { scope: "col", title: artifact?.help },
                  artifact?.label ?? "Artifact",
                ),
              ),
            ),
            h(
              "tbody",
              null,
              ...view.employees.map((row) =>
                h(
                  "tr",
                  { key: row.id },
                  h(
                    "th",
                    { scope: "row", className: "perm-name" },
                    row.name,
                    row.title
                      ? h("span", { className: "perm-title" }, row.title)
                      : null,
                  ),
                  h(
                    "td",
                    { "data-label": "モデル" },
                    h(
                      "select",
                      {
                        value: row.model,
                        disabled: busy || toolAllowed(row.agency, "outside"),
                        "aria-label": `${row.name} のモデル`,
                        onChange: (event: { target: { value: string } }) =>
                          void run(
                            () => client.setModel(row.id, event.target.value),
                            `${row.name} のモデルを変えました。`,
                          ),
                      },
                      ...row.models.map((one) =>
                        h(
                          "option",
                          { key: one.model || "default", value: one.model },
                          one.label,
                        ),
                      ),
                    ),
                  ),
                  h(
                    "td",
                    { "data-label": "エフォート" },
                    h(
                      "select",
                      {
                        value: row.effort,
                        disabled: busy || toolAllowed(row.agency, "outside"),
                        "aria-label": `${row.name} のエフォート`,
                        onChange: (event: { target: { value: string } }) =>
                          void run(
                            () => client.setEffort(row.id, event.target.value),
                            `${row.name} のエフォートを「${event.target.value || "既定"}」に変えました。`,
                          ),
                      },
                      h("option", { value: "" }, "既定"),
                      ...(row.effort && !row.efforts.includes(row.effort)
                        ? [row.effort]
                        : []
                      ).map((one) =>
                        h("option", { key: one, value: one }, one),
                      ),
                      ...row.efforts.map((one) =>
                        h("option", { key: one, value: one }, one),
                      ),
                    ),
                  ),
                  h(
                    "td",
                    { "data-label": access?.label ?? "作業中の確認" },
                    select(
                      row,
                      access,
                      row.access,
                      busy || toolAllowed(row.agency, "outside"),
                      (value) =>
                        void run(
                          () => client.setPermission(row.id, "access", value),
                          `${row.name} の${access?.label ?? "作業中の確認"}を変えました。`,
                        ),
                    ),
                  ),
                  h(
                    "td",
                    { "data-label": posting?.label ?? "外への発信" },
                    select(
                      row,
                      posting,
                      row.postingLevel,
                      busy || toolAllowed(row.agency, "outside"),
                      (value) =>
                        void run(
                          () => client.setPermission(row.id, "posting", value),
                          `${row.name} の外への発信を「${posting?.options?.find((one) => one.value === value)?.label ?? value}」にしました。`,
                        ),
                    ),
                    row.postingSetAt
                      ? h(
                          "span",
                          { className: "perm-set" },
                          `${new Date(row.postingSetAt).toLocaleString("ja-JP")}・${row.postingSetFrom ?? ""}`,
                        )
                      : null,
                  ),
                  h(
                    "td",
                    { "data-label": artifact?.label ?? "Artifact" },
                    select(
                      row,
                      artifact,
                      row.artifact,
                      busy || toolAllowed(row.agency, "outside"),
                      (value) =>
                        void run(
                          () => client.setPermission(row.id, "artifact", value),
                          `${row.name} の Artifact を「${artifact?.options?.find((one) => one.value === value)?.label ?? value}」にしました。`,
                        ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        h(
          "dl",
          { className: "perm-help" },
          ...view.definitions.flatMap((one) => [
            h("dt", { key: `${one.id}-t` }, one.label),
            h("dd", { key: `${one.id}-d` }, one.help),
          ]),
        ),
      ),
      h(ComparisonTable, { comparison: view.comparison }),
      h(
        "section",
        { className: "perm-section", "aria-labelledby": "perm-when" },
        h("h2", { id: "perm-when" }, "予定（時間で始まる仕事）"),
        h(
          "p",
          { className: "perm-lead" },
          `その時刻に、OpenCEO が社員を起こします（${view.timeZone} の時刻）。プロジェクトが付いた予定は、その作業として始まります。止まっていたあいだ（再起動など）に過ぎた回は、いつもどおりなら12時間以内に1回だけ追いかけ、それより前なら次の回を待ちます。繰り返しの予定ごとに「すぐ1回」「飛ばす」「割安の時間まで待つ」にも変えられます。`,
        ),
        view.schedules.length === 0
          ? h("p", { className: "perm-empty" }, "予定はまだありません。")
          : h(
              "div",
              { className: "perm-scroll" },
              h(
                "table",
                { className: "perm-grid perm-schedules" },
                h(
                  "thead",
                  null,
                  h(
                    "tr",
                    null,
                    ...[
                      "社員",
                      "いつ",
                      "何を",
                      "プロジェクト",
                      "作った人",
                      "",
                    ].map((label) =>
                      h("th", { key: label, scope: "col" }, label),
                    ),
                  ),
                ),
                h(
                  "tbody",
                  null,
                  ...view.schedules.map((one) =>
                    scheduleRow(one, names, busy, {
                      pause: (paused) =>
                        void run(
                          () => client.pauseSchedule(one.id, paused),
                          paused
                            ? "予定を止めました。"
                            : "予定を再開しました。",
                        ),
                      ifLate: (wanted) => {
                        let late: Parameters<
                          typeof client.setScheduleIfLate
                        >[1] = { do: wanted };
                        if (wanted === "cheap") {
                          const window_ = window.prompt(
                            "割安の時間を「01:30-09:30」の形で（社員の派遣元の割安の時間帯。日をまたいでかまいません）",
                            one.ifLate?.from && one.ifLate.to
                              ? `${one.ifLate.from}-${one.ifLate.to}`
                              : "",
                          );
                          const found =
                            /^\s*(\d{1,2}:\d{2})\s*[-〜~]\s*(\d{1,2}:\d{2})\s*$/u.exec(
                              window_ ?? "",
                            );
                          if (!found) return;
                          late = {
                            do: "cheap",
                            from: found[1]!,
                            to: found[2]!,
                          };
                        }
                        void run(
                          () => client.setScheduleIfLate(one.id, late),
                          "遅れたときの扱いを変えました。",
                        );
                      },
                      cancel: () => {
                        if (
                          !window.confirm(
                            `${names.get(one.employeeId) ?? ""} の予定「${one.text.slice(0, 40)}」を消しますか？`,
                          )
                        )
                          return;
                        void run(
                          () => client.cancelSchedule(one.id),
                          "予定を消しました。",
                        );
                      },
                    }),
                  ),
                ),
              ),
            ),
        h(
          "form",
          {
            id: "perm-add",
            className: "perm-add",
            onSubmit: (event: { preventDefault(): void }) => {
              event.preventDefault();
              void run(
                () =>
                  client.createSchedule({
                    employeeId: adding.employeeId,
                    text: adding.text,
                    repeat: adding.repeat,
                    ...(adding.project ? { project: adding.project } : {}),
                  }),
                "予定を足しました。",
              ).then((ok) => {
                if (ok) setAdding({ ...adding, text: "", repeat: "" });
              });
            },
          },
          h("h3", null, "予定を足す"),
          field(
            "社員",
            h(
              "select",
              {
                value: adding.employeeId,
                required: true,
                onChange: (event: { target: { value: string } }) =>
                  setAdding({ ...adding, employeeId: event.target.value }),
              },
              h("option", { value: "" }, "選んでください"),
              ...view.employees.map((one) =>
                h("option", { key: one.id, value: one.id }, one.name),
              ),
            ),
          ),
          field(
            "いつ",
            h("input", {
              value: adding.repeat,
              required: true,
              placeholder: "毎日 21:00／平日 9:00／毎週月曜 9:00／3時間ごと",
              onChange: (event: { target: { value: string } }) =>
                setAdding({ ...adding, repeat: event.target.value }),
            }),
            adding.repeat.trim()
              ? h(
                  "span",
                  {
                    className: `perm-reading${reading ? "" : " bad"}`,
                    role: "status",
                  },
                  reading ? `→ ${repeatText(reading)}` : "→ 読めません",
                )
              : null,
          ),
          field(
            "プロジェクト",
            h(
              "select",
              {
                value: adding.project,
                onChange: (event: { target: { value: string } }) =>
                  setAdding({ ...adding, project: event.target.value }),
              },
              h("option", { value: "" }, "なし（会話で起こす）"),
              ...view.projects.map((one) =>
                h("option", { key: one.id, value: one.id }, one.name),
              ),
            ),
          ),
          field(
            "何を",
            h("textarea", {
              value: adding.text,
              required: true,
              rows: 3,
              maxLength: 2000,
              placeholder:
                "例: にっちの note を、保存済みの下書きから出典を確かめて公開する",
              onChange: (event: { target: { value: string } }) =>
                setAdding({ ...adding, text: event.target.value }),
            }),
          ),
          h(
            "p",
            { className: "perm-lead" },
            "ここで作った予定は社長の言葉として扱われ、作業はその言葉を承認として進みます。外への発信は、その社員の発信レベルに従います。",
          ),
          h(
            "button",
            {
              type: "submit",
              className: "org-btn primary",
              disabled:
                busy ||
                !adding.employeeId ||
                !adding.text.trim() ||
                reading === null,
            },
            "足す",
          ),
        ),
      ),
    ),
  );
}

function TopBar(): ReactElement {
  return h(
    "header",
    { className: "org-top" },
    h("a", { className: "org-back", href: "/" }, "← オフィス"),
    h("h1", { className: "org-title" }, "権限と予定"),
    h(
      "nav",
      { className: "perm-links" },
      h("a", { className: "org-back", href: "/dreaming" }, "発信の記憶 →"),
      h("a", { className: "org-back", href: "/org" }, "組織表 →"),
    ),
    h(
      "p",
      { className: "org-lead" },
      "「作業中の確認」は登録プロジェクトの作業に適用されます。控え室の会話では、Claude Code は読み取り以外に社長の承認を求め、Codex は読み取り専用です。",
    ),
  );
}

/** One permission's dropdown, from its definition (ADR 0130). */
function select(
  row: PermissionsRow,
  definition: PermissionDefinition | undefined,
  value: string,
  busy: boolean,
  change: (value: string) => void,
): ReactElement {
  return h(
    "select",
    {
      value,
      disabled: busy,
      "aria-label": `${row.name} の${definition?.label ?? ""}`,
      onChange: (event: { target: { value: string } }) =>
        change(event.target.value),
    },
    ...(definition?.options ?? []).map((one) =>
      h("option", { key: one.value, value: one.value }, one.label),
    ),
  );
}

/**
 * Work and the conversation modes side by side (ADR 0129), from the turns
 * that ended under each. What was not reported is not counted, and the counts
 * say so.
 */
function ComparisonTable(props: {
  readonly comparison: TurnComparison;
}): ReactElement {
  const { comparison } = props;
  const or = (value: number | null, unit = "") =>
    value === null ? "—" : `${value.toLocaleString("ja-JP")}${unit}`;
  const rows: readonly [string, (one: MeasureFigures) => string][] = [
    ["社員", (one) => `${String(one.employees)}人`],
    ["終わった回", (one) => `${String(one.turns)}回`],
    [
      "できた／止まった",
      (one) => `${String(one.completed)}／${String(one.failed)}`,
    ],
    [
      "使ったトークン（中央）",
      (one) => `${or(one.medianTokens)}（${String(one.measured)}回分）`,
    ],
    ["1回の呼び出しで読んだ量（中央）", (one) => or(one.medianPerCall)],
    ["かかった時間（中央）", (one) => or(one.medianSeconds, "秒")],
    [
      "状態：枠／道具／未確認",
      (one) =>
        `${String(one.stateBlock)}／${String(one.stateTool)}／${String(one.stateMachine)}`,
    ],
    ["断られた承認", (one) => `${String(one.refused)}件`],
    ["利用枠で止まって続けた回", (one) => `${String(one.carriedOn)}回`],
    [
      "仕事の状態（済み）",
      (one) => `${String(one.states)}件（${String(one.statesDone)}件）`,
    ],
    ["やり直し（済みから戻った）", (one) => `${String(one.reopened)}回`],
    ["1件を書いた回数（中央）", (one) => or(one.medianWrites, "回")],
  ];
  return h(
    "section",
    { className: "perm-section", "aria-labelledby": "perm-compare" },
    h("h2", { id: "perm-compare" }, "回の比べ方"),
    h(
      "p",
      { className: "perm-lead" },
      `終わった回を、仕事と、会話の続け方ごとに並べます${comparison.since ? `（${new Date(comparison.since).toLocaleDateString("ja-JP")} から）` : ""}。同じような仕事を30〜50回ためてから比べてください。少ない回数では差は分かりません。トークンは派遣元が知らせた分だけで、請求額ではありません。`,
    ),
    h(
      "div",
      { className: "perm-scroll" },
      h(
        "table",
        { className: "perm-grid" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { scope: "col" }, ""),
            ...comparison.figures.map((one) =>
              h("th", { scope: "col", key: one.group }, one.label),
            ),
          ),
        ),
        h(
          "tbody",
          null,
          ...rows.map(([label, value]) =>
            h(
              "tr",
              { key: label },
              h("th", { scope: "row" }, label),
              ...comparison.figures.map((one) =>
                h("td", { key: one.group }, value(one)),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function scheduleRow(
  one: ScheduleView,
  names: ReadonlyMap<string, string>,
  busy: boolean,
  actions: {
    readonly pause: (paused: boolean) => void;
    readonly ifLate: (wanted: "default" | "now" | "skip" | "cheap") => void;
    readonly cancel: () => void;
  },
): ReactElement {
  return h(
    "tr",
    { key: one.id, className: one.paused ? "paused" : undefined },
    h(
      "td",
      { "data-label": "社員" },
      names.get(one.employeeId) ?? "（いない社員）",
    ),
    h(
      "td",
      { "data-label": "いつ" },
      one.when,
      one.paused
        ? h(
            "span",
            { className: "perm-paused" },
            one.paused === "owner"
              ? "社長が止めています"
              : "本人が止めています",
          )
        : null,
      // What a repeat does when it comes round late (ADR 0164).
      one.ifLate
        ? h(
            "label",
            { className: "perm-late" },
            h("span", null, "遅れたら"),
            h(
              "select",
              {
                value: one.ifLate.do,
                disabled: busy,
                title: one.ifLate.text,
                onChange: (event: { target: { value: string } }) =>
                  actions.ifLate(
                    event.target.value as "default" | "now" | "skip" | "cheap",
                  ),
              },
              h(
                "option",
                { value: "default" },
                "いつもどおり（12時間以内なら1回）",
              ),
              h("option", { value: "now" }, "すぐ1回"),
              h("option", { value: "skip" }, "飛ばす"),
              h(
                "option",
                { value: "cheap" },
                one.ifLate.do === "cheap"
                  ? `割安の時間まで待つ（${one.ifLate.from ?? ""}〜${one.ifLate.to ?? ""}）`
                  : "割安の時間まで待つ…",
              ),
            ),
          )
        : null,
    ),
    h(
      "td",
      { "data-label": "何を", className: "perm-what" },
      // A long request opens on a tap, so one schedule is not a page long.
      one.text.length > WHAT_SHORT
        ? h(
            "details",
            null,
            h("summary", null, `${one.text.slice(0, WHAT_SHORT)}…`),
            one.text,
          )
        : one.text,
    ),
    h("td", { "data-label": "プロジェクト" }, one.project ?? "（会話）"),
    h(
      "td",
      { "data-label": "作った人" },
      one.by === "owner" ? "社長" : (names.get(one.by) ?? "本人"),
    ),
    h(
      "td",
      { className: "perm-row-actions" },
      h(
        "button",
        {
          type: "button",
          className: "org-btn",
          disabled: busy,
          onClick: () => actions.pause(!one.paused),
        },
        one.paused ? "再開" : "止める",
      ),
      h(
        "button",
        {
          type: "button",
          className: "org-btn danger",
          disabled: busy,
          onClick: actions.cancel,
        },
        "消す",
      ),
    ),
  );
}

/** How much of a schedule's words the list shows before 「…」. */
const WHAT_SHORT = 120;

function field(label: string, ...children: ReactNode[]): ReactElement {
  return h(
    "label",
    { className: "perm-field" },
    h("span", { className: "perm-field-name" }, label),
    ...children,
  );
}
