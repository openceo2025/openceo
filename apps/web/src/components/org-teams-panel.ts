"use client";

import { createElement as h, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { TeamDraft, TeamsView } from "@openceo/integration-company";
import { CompanyClient } from "@openceo/integration-company/client";
import {
  addTeam,
  changeTeam,
  draftsOf,
  freshName,
  removeTeam,
  sameTeams,
  setLeader,
  setMember,
} from "../client/org-teams.ts";

/**
 * The teams, on the organization screen (CO-087, ADR 0111).
 *
 * A panel over the sheet: each team is a name and words of the owner's own,
 * with everybody in the company listed to tick as a member or a leader. One
 * person may be in many teams, a team may have many leaders. Nothing is kept
 * until the owner saves; the server checks it again and refuses teams saved
 * elsewhere since.
 */

const client = new CompanyClient();

export function TeamsPanel(props: {
  readonly onClose: () => void;
  readonly onDirty: (dirty: boolean) => void;
}): ReactElement {
  const [view, setView] = useState<TeamsView | null>(null);
  const [drafts, setDrafts] = useState<TeamDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    readonly bad: boolean;
    readonly text: string;
  } | null>(null);

  const load = async () => {
    setBusy(true);
    try {
      const answer = await client.teams();
      setView(answer);
      setDrafts(draftsOf(answer.teams.teams));
      setMessage(null);
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const dirty = view !== null && !sameTeams(drafts, view.teams.teams);
  const { onDirty } = props;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  const save = async () => {
    if (!view) return;
    setBusy(true);
    try {
      const answer = await client.saveTeams(drafts, view.teams.updatedAt);
      setView(answer);
      setDrafts(draftsOf(answer.teams.teams));
      setMessage({
        bad: false,
        text: "保存しました。社員は次の会話・作業から、このチームで動きます。",
      });
    } catch (error) {
      setMessage({ bad: true, text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (
      dirty &&
      !window.confirm("保存していないチームの変更を捨てて、閉じますか？")
    )
      return;
    props.onClose();
  };

  const people = view?.employees ?? [];
  return h(
    "div",
    { className: "org-teams-wrap" },
    h("div", { className: "org-veil", onPointerDown: close }),
    h(
      "section",
      {
        className: "org-teams",
        role: "dialog",
        "aria-label": "チーム",
        onKeyDown: (event: { key: string }) => {
          if (event.key === "Escape") close();
        },
      },
      h(
        "header",
        { className: "org-teams-top" },
        h("h2", { className: "org-teams-title" }, "チーム"),
        h(
          "button",
          {
            type: "button",
            className: "org-btn primary",
            disabled: busy || !dirty,
            onClick: () => void save(),
          },
          "保存",
        ),
        h(
          "button",
          {
            type: "button",
            className: "org-btn",
            disabled: busy,
            onClick: () => {
              if (
                dirty &&
                !window.confirm("保存していない変更を捨てて、読み直しますか？")
              )
                return;
              void load();
            },
          },
          "読み直す",
        ),
        h(
          "button",
          {
            type: "button",
            className: "org-btn",
            "aria-label": "閉じる",
            onClick: close,
          },
          "×",
        ),
      ),
      h(
        "p",
        { className: "org-teams-lead" },
        "チームの名前と説明は自由に書けます。1人がいくつものチームに入っても、1つのチームにリーダーが何人いてもかまいません。OpenCEO はこれを覚えて、社員それぞれに所属とリーダーを伝えます。リーダーは自分のチームのメンバーに仕事を回せます（assign_work）。外への公開や支払いに社長の承認が要ることは変わりません。",
      ),
      message
        ? h(
            "p",
            {
              className: `org-message${message.bad ? " bad" : ""}`,
              role: message.bad ? "alert" : "status",
            },
            message.text,
          )
        : null,
      view === null
        ? h(
            "p",
            { className: "org-teams-empty" },
            busy ? "読み込んでいます…" : "",
          )
        : h(
            "div",
            { className: "org-teams-list" },
            drafts.length === 0
              ? h(
                  "p",
                  { className: "org-teams-empty" },
                  "まだチームはありません。「チームを足す」から作れます。",
                )
              : null,
            ...drafts.map((team, index) =>
              h(
                "article",
                {
                  key: team.id ?? `new-${String(index)}`,
                  className: "org-team",
                },
                h(
                  "div",
                  { className: "org-team-head" },
                  h("input", {
                    className: "org-team-name",
                    value: team.name,
                    maxLength: 60,
                    "aria-label": "チームの名前",
                    placeholder: "チームの名前",
                    onChange: (event: { target: { value: string } }) =>
                      setDrafts(
                        changeTeam(drafts, index, { name: event.target.value }),
                      ),
                  }),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "org-btn",
                      onClick: () => {
                        if (
                          window.confirm(
                            `「${team.name || "名前のないチーム"}」をなくしますか？（保存するまで残ります）`,
                          )
                        )
                          setDrafts(removeTeam(drafts, index));
                      },
                    },
                    "なくす",
                  ),
                ),
                h("textarea", {
                  className: "org-team-about",
                  value: team.about,
                  rows: 3,
                  maxLength: 2000,
                  "aria-label": `${team.name}の説明`,
                  placeholder:
                    "何をするチームか、どう回すか（自由に。例: OpenCEO の発信を止めずに回す。ミツキがコード、レンが PC 操作）",
                  onChange: (event: { target: { value: string } }) =>
                    setDrafts(
                      changeTeam(drafts, index, { about: event.target.value }),
                    ),
                }),
                h(
                  "table",
                  { className: "org-team-people" },
                  h(
                    "thead",
                    null,
                    h(
                      "tr",
                      null,
                      h("th", null, "社員"),
                      h("th", null, "メンバー"),
                      h("th", null, "リーダー"),
                    ),
                  ),
                  h(
                    "tbody",
                    null,
                    ...people.map((person) =>
                      h(
                        "tr",
                        {
                          key: person.id,
                          className: team.members.includes(person.id)
                            ? "in"
                            : "",
                        },
                        h(
                          "td",
                          null,
                          person.name,
                          person.title
                            ? h(
                                "span",
                                { className: "org-team-title" },
                                person.title,
                              )
                            : null,
                        ),
                        h(
                          "td",
                          null,
                          h("input", {
                            type: "checkbox",
                            checked: team.members.includes(person.id),
                            "aria-label": `${person.name}を${team.name}のメンバーにする`,
                            onChange: (event: {
                              target: { checked: boolean };
                            }) =>
                              setDrafts(
                                setMember(
                                  drafts,
                                  index,
                                  person.id,
                                  event.target.checked,
                                ),
                              ),
                          }),
                        ),
                        h(
                          "td",
                          null,
                          h("input", {
                            type: "checkbox",
                            checked: team.leaders.includes(person.id),
                            "aria-label": `${person.name}を${team.name}のリーダーにする`,
                            onChange: (event: {
                              target: { checked: boolean };
                            }) =>
                              setDrafts(
                                setLeader(
                                  drafts,
                                  index,
                                  person.id,
                                  event.target.checked,
                                ),
                              ),
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            h(
              "button",
              {
                type: "button",
                className: "org-btn org-team-add",
                onClick: () => setDrafts(addTeam(drafts, freshName(drafts))),
              },
              "＋ チームを足す",
            ),
          ),
    ),
  );
}
