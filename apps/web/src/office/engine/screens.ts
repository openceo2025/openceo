import { OWNER } from "@openceo/integration-company";
import type { CompanyView, EmployeeView } from "@openceo/integration-company";

import {
  CATALOGUE,
  CHILD_MENU,
  COMPANY_MENU,
  LINES,
  MENU,
  WORLD,
} from "../data/index.ts";
import {
  CATALOGUE_ORDER,
  CREATURE,
  agencyOf,
  catalogueEntry,
  contractFor,
  creatureAt,
  scalesFor,
} from "./catalogue.ts";
import { activityLabel, type Person } from "./world.ts";

/**
 * What the command frame shows, as data.
 *
 * One frame, never stacked. Choosing a row replaces what the frame is showing
 * and remembers where it came from, so B walks back up the same path and
 * closes the frame at the top.
 *
 * A screen is built from the current state every time it is shown rather than
 * kept around, so a number that has changed since it was last opened — credits
 * spent, an activity moved on — is right without anything having to be told to
 * refresh. Nothing here reads the DOM or the cursor, so a test can ask what a
 * screen says (INV-018).
 */

const TEXT = LINES.menu;
const ROW = TEXT.rows;

/** Where the frame is. Only the last entry of a trail is on screen. */
export interface Where {
  readonly id: string;
  readonly who?: string | undefined;
  readonly ref?: string | undefined;
  readonly category?: string | undefined;
  readonly provider?: string | undefined;
}

export interface Row {
  readonly label?: string | undefined;
  readonly value?: string | number | undefined;
  /** True when the value is not something anybody confirmed. */
  readonly soft?: boolean | undefined;
  /** A rating out of 100, or null when the data has none. */
  readonly bar?: number | null | undefined;
  /** A catalogue reference, drawn as that entry's picture. */
  readonly icon?: string | undefined;
  /** A line of prose rather than a labelled value. */
  readonly text?: string | undefined;
  /** A section heading. */
  readonly heading?: string | undefined;
  /** The screen this row opens. Rows without one cannot be chosen. */
  readonly into?: Where | undefined;
}

export interface Screen {
  readonly title: string;
  readonly rows: readonly Row[];
  readonly hint?: string | undefined;
  readonly icon?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly counter?: string | undefined;
}

/** What the frame needs to know about the company to draw a screen. */
export interface OfficeFacts {
  readonly company: string;
  readonly day: number;
  readonly credits: number;
  readonly artifacts: number;
  readonly events: number;
  readonly activities: Readonly<Record<string, string>>;
  /** How many runs each employment is holding. More than one is busy. */
  readonly load: Readonly<Record<string, number>>;
  readonly staff: readonly Person[];
  /**
   * The owner's company, when the office is running one.
   *
   * Absent in the fixture office and the Mind Atlas overlay. `view` is null
   * until the first answer arrives, and `link` says in words where the office
   * stands with its server and with Mind Atlas.
   */
  readonly companyRoom?: {
    readonly view: CompanyView | null;
    readonly link: string;
    /**
     * Which pairing entry the menu offers (ADR 0057): showing a number, on
     * the PC; sending one, on a phone that is not paired; or neither.
     */
    readonly pairing?: "show" | "send" | null;
  };
}

/**
 * Fills placeholders in a line from the data files.
 *
 * An unknown placeholder is left in the text as written, so a typo in the line
 * file shows up on screen instead of vanishing.
 */
export function fill(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return String(template).replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}

export { CATALOGUE_ORDER, CREATURE, catalogueEntry, creatureAt };

/** How a plan is paid for, in words. */
const billingLabel = (billing: string): string =>
  TEXT.billing[billing as keyof typeof TEXT.billing] ?? billing;

/** How hard somebody is trying, in words. */
const effortLabel = (effort: string): string =>
  TEXT.effort[effort as keyof typeof TEXT.effort] ?? effort;

const unknownValue = (): string => CATALOGUE.unknown ?? TEXT.unverified;

/** A row whose value nobody confirmed prints as such, and dimly. */
const soften = (
  value: string | null | undefined,
): { value: string; soft?: true } =>
  value === null || value === undefined
    ? { value: unknownValue(), soft: true }
    : { value };

/** Tokens as the owner reads them, or 未確認 when nobody reported any. */
export function tokensLabel(total: number | null): string {
  return total === null ? LINES.company.unknownTokens : total.toLocaleString();
}

/**
 * The screens of the owner's room.
 *
 * Built from what the company server last said, never from fixture data: who
 * is listed is who the owner hired. Returns null for a screen the company does
 * not change, which the caller then builds the usual way (the catalogue).
 */
function companyScreen(
  at: Where,
  company: NonNullable<OfficeFacts["companyRoom"]>,
): Screen | null {
  const employees: readonly EmployeeView[] = company.view?.employees ?? [];
  switch (at.id) {
    case "root": {
      // The child's room shows only what it has: one employee, the log, the
      // icons and notifications (ADR 0091).
      const menu = company.view?.child ? CHILD_MENU : COMPANY_MENU;
      return {
        title: menu.title,
        hint: TEXT.hintRoot,
        rows: [
          ...(company.pairing === "send"
            ? [{ label: LINES.phone.pairMenu, into: { id: "pair" } }]
            : []),
          ...menu.items.flatMap((item) => [
            { label: item.label, into: { id: item.screen } },
            // Next to permissions: OpenCEO pressing 許可する for the owner
            // on every request, on or off (ADR 0147). Not in the child's room.
            ...(item.screen === "permissions" && !company.view?.child
              ? [
                  {
                    label: fill(LINES.alerts.autoApproveRow, {
                      state: company.view?.autoApprove ? "ON" : "OFF",
                    }),
                    into: { id: "autoApproveToggle" },
                  },
                ]
              : []),
          ]),
          ...(company.pairing === "show"
            ? [{ label: LINES.phone.menu, into: { id: "phone" } }]
            : []),
        ],
      };
    }

    case "staff":
      return {
        title: TEXT.screens.staff,
        rows:
          employees.length === 0
            ? [{ text: TEXT.empty }]
            : employees.map((one) => ({
                label: one.name,
                value: activityLabel(one.state),
                soft: !one.reachable,
                into: { id: "person", who: one.id },
              })),
      };

    case "projects": {
      // The owner's projects: a folder and its branch of the Mind Atlas space
      // (ADR 0064, ADR 0077).
      const projects = company.view?.projects ?? [];
      return {
        title: LINES.work.projectsTitle,
        rows: [
          ...(projects.length === 0
            ? [{ text: LINES.work.projectsEmpty }]
            : projects.flatMap((one) => {
                // No folder: who works on it matters more (ADR 0080).
                const people = (company.view?.assignments ?? [])
                  .filter((pair) => pair.projectId === one.id)
                  .map(
                    (pair) =>
                      employees.find(
                        (employee) => employee.id === pair.employeeId,
                      )?.name,
                  )
                  .filter((name): name is string => Boolean(name));
                // A shared foundation has nobody in charge (ADR 0095).
                const share = company.view?.child
                  ? []
                  : [
                      {
                        label: one.shared
                          ? LINES.work.unshare
                          : LINES.work.share,
                        into: { id: "sharedToggle", ref: one.id },
                      },
                    ];
                // Who uses a one-at-a-time foundation now (ADR 0096).
                const turn = (company.view?.foundations ?? []).find(
                  (hold) => hold.projectId === one.id,
                );
                const nameOf = (id: string) =>
                  employees.find((employee) => employee.id === id)?.name ?? "";
                const taking = company.view?.child
                  ? []
                  : [
                      {
                        label: LINES.work.oneAtATime,
                        value: one.oneAtATime
                          ? LINES.work.oneOn
                          : LINES.work.oneOff,
                        into: { id: "oneToggle", ref: one.id },
                      },
                      ...(one.oneAtATime
                        ? [
                            {
                              label: LINES.work.using,
                              value: turn
                                ? [
                                    nameOf(turn.holder),
                                    ...(turn.waiting.length > 0
                                      ? [
                                          fill(LINES.work.waiting, {
                                            names: turn.waiting
                                              .map(nameOf)
                                              .join("、"),
                                          }),
                                        ]
                                      : []),
                                  ].join(" ")
                                : LINES.work.nobody,
                              soft: !turn,
                            },
                          ]
                        : []),
                    ];
                return one.shared
                  ? [
                      { heading: one.name },
                      {
                        label: LINES.work.members,
                        value: LINES.work.sharedMembers,
                      },
                      ...taking,
                      ...share,
                    ]
                  : [
                      { heading: one.name },
                      {
                        label: LINES.work.members,
                        value:
                          people.length > 0
                            ? people.join("、")
                            : LINES.work.noMembers,
                        soft: people.length === 0,
                      },
                      {
                        label: LINES.work.setMembers,
                        into: { id: "projectPeople", ref: one.id },
                      },
                      ...share,
                    ];
              })),
          // The child's room has its one folder and adds no projects
          // (ADR 0091).
          ...(company.view?.child
            ? []
            : [
                { label: LINES.work.addProject, into: { id: "projectAdd" } },
                {
                  label: LINES.work.root,
                  value: company.view?.projectsRoot
                    ? company.view.projectsRootSet
                      ? company.view.projectsRoot
                      : LINES.work.rootFound.replace(
                          "{folder}",
                          company.view.projectsRoot,
                        )
                    : LINES.work.rootNone,
                  soft: !company.view?.projectsRootSet,
                  into: { id: "projectsRoot" },
                },
              ]),
        ],
      };
    }

    case "projectPeople": {
      // Who works on one project, chosen by touch (ADR 0080).
      const project = (company.view?.projects ?? []).find(
        (one) => one.id === at.ref,
      );
      const pairs = company.view?.assignments ?? [];
      return {
        title: project?.name ?? LINES.work.projectsTitle,
        rows: [
          { text: LINES.work.membersHint },
          ...employees.map((one) => {
            const on = pairs.some(
              (pair) => pair.projectId === at.ref && pair.employeeId === one.id,
            );
            return {
              label: `${on ? "☑" : "☐"} ${one.name}`,
              value: on ? LINES.work.member : "",
              into: { id: "assignToggle", ref: at.ref, who: one.id },
            };
          }),
        ],
      };
    }

    case "person": {
      const one = employees.find((employee) => employee.id === at.who);
      if (!one)
        return { title: TEXT.screens.staff, rows: [{ text: TEXT.empty }] };
      return {
        title: one.name,
        subtitle: one.toolLabel,
        rows: [
          {
            label: ROW.role,
            value: one.role?.title || TEXT.unassigned,
            soft: !one.role?.title,
          },
          {
            label: ROW.boss,
            value:
              !one.role || one.role.reportsTo === OWNER
                ? LINES.company.owner
                : (employees.find((boss) => boss.id === one.role?.reportsTo)
                    ?.name ?? LINES.company.owner),
          },
          { label: ROW.activity, value: activityLabel(one.state) },
          { label: ROW.tool, value: one.toolLabel },
          { label: ROW.agency, value: one.agencyLabel },
          {
            label: ROW.model,
            value: one.model || LINES.company.defaultModel,
            soft: !one.model,
          },
          {
            label: ROW.effort,
            value: one.effort ? effortLabel(one.effort) : TEXT.unassigned,
            soft: !one.effort,
          },
          {
            label: ROW.memory,
            value: fill(TEXT.count, { n: one.memoryCount }),
          },
          {
            label: ROW.tokens,
            value: tokensLabel(one.tokens.totalTokens),
            soft: one.tokens.totalTokens === null,
          },
          { label: ROW.talks, value: one.tokens.runs },
          { label: ROW.hired, value: one.hiredAt.slice(0, 10) },
          ...(one.reachable ? [] : [{ text: `${ROW.reason}: ${one.reason}` }]),
        ],
      };
    }

    case "agencies": {
      const used = new Map<string, EmployeeView[]>();
      for (const one of employees) {
        const list = used.get(one.agencyLabel) ?? [];
        list.push(one);
        used.set(one.agencyLabel, list);
      }
      if (used.size === 0) {
        return { title: TEXT.screens.agencies, rows: [{ text: TEXT.empty }] };
      }
      const rows: Row[] = [];
      for (const [label, list] of used) {
        const total = list.reduce<number | null>(
          (sum, one) =>
            one.tokens.totalTokens === null
              ? sum
              : (sum ?? 0) + one.tokens.totalTokens,
          null,
        );
        rows.push({ heading: label });
        for (const one of list) {
          rows.push({
            label: one.name,
            value: tokensLabel(one.tokens.totalTokens),
            soft: one.tokens.totalTokens === null,
            into: { id: "person", who: one.id },
          });
        }
        rows.push({
          label: ROW.tokens,
          value: tokensLabel(total),
          soft: total === null,
        });
      }
      return { title: TEXT.screens.agencies, rows };
    }

    case "company": {
      const total = employees.reduce<number | null>(
        (sum, one) =>
          one.tokens.totalTokens === null
            ? sum
            : (sum ?? 0) + one.tokens.totalTokens,
        null,
      );
      const working = employees.filter(
        (one) => one.state === "thinking" || one.state === "responding",
      );
      return {
        title: TEXT.screens.company,
        rows: [
          { label: ROW.name, value: company.view?.name ?? TEXT.unverified },
          { label: ROW.employees, value: employees.length },
          {
            label: ROW.working,
            value:
              working.length === 0
                ? ROW.none
                : working.map((one) => one.name).join("、"),
          },
          {
            label: ROW.tokens,
            value: tokensLabel(total),
            soft: total === null,
          },
          { label: ROW.bridge, value: company.link },
        ],
      };
    }

    default:
      return null;
  }
}

export function screenOf(at: Where, facts: OfficeFacts): Screen {
  if (facts.companyRoom) {
    const screen = companyScreen(at, facts.companyRoom);
    if (screen) return screen;
  }
  switch (at.id) {
    case "root":
      return {
        title: MENU.title,
        hint: TEXT.hintRoot,
        rows: MENU.items.map((item) => ({
          label: item.label,
          into: { id: item.screen },
        })),
      };

    case "staff":
      return {
        title: TEXT.screens.staff,
        rows: facts.staff.map((person) => ({
          label: person.name,
          value: person.role,
          into: { id: "person", who: person.id },
        })),
      };

    case "person": {
      const who = at.who ?? "";
      const person = facts.staff.find((one) => one.id === who);
      const model = person?.persona ? catalogueEntry(person.persona) : null;
      const agency = person?.agency ? agencyOf(person.agency) : null;
      const from = agency ? catalogueEntry(agency.ref) : null;
      return {
        // The persona is the model, so that is the heading. Who pays for it is
        // a row, because the same model can be here twice (ADR 0038).
        title: person ? person.name : who,
        icon: person?.persona ?? undefined,
        subtitle: person?.role ?? undefined,
        rows: [
          { label: ROW.role, value: person?.role ?? "" },
          {
            label: ROW.activity,
            value: activityLabel(facts.activities[who] ?? "idle"),
          },
          {
            // The number, not an impression. One employment may hold several
            // runs at once, and how many is a fact the stream carried.
            label: ROW.running,
            value: facts.load[who] ?? 0,
          },
          {
            label: ROW.model,
            value: model ? model.entry.name : TEXT.unassigned,
            soft: !model,
            into:
              model && person?.persona
                ? { id: "entry", ref: person.persona }
                : undefined,
          },
          {
            label: ROW.agency,
            value: from ? from.entry.name : TEXT.unassigned,
            soft: !from,
            into: from && agency ? { id: "entry", ref: agency.ref } : undefined,
          },
          {
            label: ROW.billing,
            value: agency ? billingLabel(agency.billing) : TEXT.unassigned,
            soft: !agency,
          },
          {
            label: ROW.effort,
            value: person?.effort
              ? effortLabel(person.effort)
              : TEXT.unassigned,
            soft: !person?.effort,
          },
          { text: model?.entry.note ?? "" },
        ],
      };
    }

    case "company":
      return {
        title: TEXT.screens.company,
        rows: [
          { label: ROW.name, value: facts.company },
          { label: ROW.day, value: facts.day },
          { label: ROW.credits, value: facts.credits.toLocaleString() },
          { label: ROW.artifacts, value: facts.artifacts },
          { label: ROW.headcount, value: facts.staff.length },
          { label: ROW.events, value: facts.events },
          // Written as pairs in the data file, so the row is assembled from
          // whatever the pair holds rather than trusting its length.
          ...(WORLD.company.profile ?? []).map(([label, value]) => ({
            label: String(label ?? ""),
            value: String(value ?? ""),
          })),
        ],
      };

    case "services": {
      const agencies = WORLD.company.agencies;
      const equipment = WORLD.company.equipment;
      const spend = [...agencies, ...equipment].reduce(
        (total, contract) => total + contract.credits,
        0,
      );
      const row = (contract: { ref: string; status: string }) => {
        const found = catalogueEntry(contract.ref);
        return {
          label: found ? found.entry.name : contract.ref,
          icon: contract.ref,
          value: contract.status,
          into: found ? { id: "entry", ref: contract.ref } : undefined,
        };
      };
      return {
        title: TEXT.screens.services,
        rows: [
          // Agencies first: they are where the money goes, and the office is
          // staffed out of them.
          { heading: TEXT.sections.agencies },
          ...agencies.map(row),
          { heading: TEXT.sections.equipment },
          ...equipment.map(row),
          {
            label: ROW.budget,
            value: fill(TEXT.credits, { n: spend.toLocaleString() }),
          },
          { text: TEXT.caveat },
        ],
      };
    }

    case "catalogue":
      return {
        title: TEXT.screens.catalogue,
        rows: CATALOGUE.categories.map((category) => ({
          label: category.name,
          value: fill(TEXT.count, { n: category.providers.length }),
          into: { id: "category", category: category.id },
        })),
      };

    case "category": {
      const category = CATALOGUE.categories.find(
        (one) => one.id === at.category,
      );
      return {
        title: category?.name ?? at.category ?? "",
        rows: [
          ...(category?.providers ?? []).map((provider) => ({
            label: provider.name,
            value: fill(TEXT.count, { n: provider.entries.length }),
            into: {
              id: "provider",
              category: at.category,
              provider: provider.id,
            },
          })),
          { text: category?.note ?? "" },
        ],
      };
    }

    case "provider": {
      const category = CATALOGUE.categories.find(
        (one) => one.id === at.category,
      );
      const provider = category?.providers.find(
        (one) => one.id === at.provider,
      );
      return {
        title: provider?.name ?? at.provider ?? "",
        rows: [
          ...(provider?.entries ?? []).map((entry) => {
            const reference = `${at.category}/${at.provider}/${entry.id}`;
            return {
              label: entry.name,
              icon: reference,
              value: contractFor(reference)?.status,
              into: { id: "entry", ref: reference },
            };
          }),
          { text: provider?.note ?? "" },
        ],
      };
    }

    case "entry": {
      const reference = at.ref ?? "";
      const found = catalogueEntry(reference);
      if (!found) return { title: reference, rows: [{ text: reference }] };
      const { category, provider, entry } = found;
      const service = contractFor(reference);
      const scales = scalesFor(category);
      const page = creatureAt.get(reference) ?? 0;
      return {
        title: `${provider.name}／${entry.name}`,
        icon: reference,
        subtitle: entry.kind ?? category.name,
        counter: fill(TEXT.page, {
          n: page + 1,
          total: CATALOGUE_ORDER.length,
        }),
        hint: TEXT.hintEntry,
        /**
         * Ratings first, and nothing above them that changes size.
         *
         * These sheets are meant to be leafed through with left and right, and
         * bars you cannot compare are bars that have to be read one at a time.
         * Everything before them is the same height on every sheet, and every
         * entry in a category is rated on the same axes, so the eighth bar of
         * one model sits exactly where the eighth bar of the next one does.
         * What varies in length, which is most of it, goes underneath.
         */
        rows: [
          { heading: TEXT.sections.stats },
          ...scales.map((scale) => ({
            label: scale.label,
            bar: (entry.stats as Record<string, number>)[scale.id] ?? null,
          })),
          { text: TEXT.statsNote },

          { heading: TEXT.sections.facts },
          { label: ROW.category, value: category.name },
          { label: ROW.provider, value: provider.name },
          ...(entry.released
            ? [{ label: ROW.released, value: entry.released }]
            : []),
          ...(entry.facts ?? []).map(([label, value]) => ({
            label: String(label ?? ""),
            ...soften(value),
          })),
          {
            label: ROW.checked,
            value: entry.checked ?? TEXT.unchecked,
            soft: !entry.checked,
          },
          {
            label: ROW.source,
            value: entry.source ?? TEXT.unchecked,
            soft: !entry.source,
          },
          ...(service
            ? [
                { label: ROW.status, value: service.status },
                {
                  label: ROW.budget,
                  value: fill(TEXT.credits, {
                    n: (service.credits ?? 0).toLocaleString(),
                  }),
                },
              ]
            : []),

          { heading: TEXT.sections.about },
          { text: entry.note ?? "" },
          { text: TEXT.caveat },
        ],
      };
    }

    default:
      return { title: at.id, rows: [{ text: TEXT.empty }] };
  }
}

/** Which rows the cursor may land on. Information rows are skipped. */
export const choosableIn = (rows: readonly Row[]): readonly number[] =>
  rows.reduce<number[]>(
    (found, row, index) => (row.into ? [...found, index] : found),
    [],
  );
