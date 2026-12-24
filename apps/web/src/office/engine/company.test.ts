import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  AttentionView,
  CompanyView,
  EmployeeView,
  HireRequest,
  MemoryView,
  TurnView,
  PublicationBinding,
} from "@openceo/integration-company";

import { LINES, WORLD } from "../data/index.ts";
import {
  linkParts,
  mediaText,
  mountOffice,
  reviewHeading,
  reviewsShown,
  type OfficeHandle,
} from "./office.ts";
import { HIRE_LOOKS, MAX_STAFF as MAX_EMPLOYEES, rowOf } from "./world.ts";
import { screenOf, type OfficeFacts } from "./screens.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";

/**
 * The owner's room (ADR 0049).
 *
 * These mount the real engine with a fake company and drive it the way the
 * owner does: walk up, press A, pick a numbered choice. What they fix is that
 * the room is staffed by whoever was hired and nobody written; that hiring and
 * talking go through the company and nowhere else; and that the PC hands the
 * tab to Mind Atlas only after remembering where the owner stood. They say
 * nothing about a real bridge, which no test here reaches (INV-018).
 */

type Element = ReturnType<typeof stubElement>;

interface Room {
  readonly office: OfficeHandle;
  readonly hired: HireRequest[];
  /** Calls inside the office and the waiting count (ADR 0102). */
  readonly signals: string[];
  /** Images the office sent to the company: their types (CO-067). */
  readonly attachedFiles: string[];
  readonly said: {
    employeeId: string;
    text: string;
    review?: PublicationBinding;
  }[];
  readonly seen: Set<string>;
  /** Reads the office told the company about. */
  readonly toldSeen: string[];
  /** What the fake pairing was asked: `start`, `pair:<code>`, `revoke:<id>`. */
  readonly pairing: string[];
  /** What waking was asked: `wake:<id>`, `code:<id>:<code>`, `open:<url>`. */
  readonly waking: string[];
  /** Roles the owner set: `<id>:<text or reportsTo>`. */
  readonly roles: string[];
  /** What the owner said to everybody. */
  readonly broadcasts: string[];
  /** Projects added, work asked, and decisions: one line each. */
  readonly work: string[];
  opened: number;
  /** Times the organization table was opened from the menu (CO-084). */
  readonly orgOpened: number;
  /** Times the permission panel was opened from the menu (ADR 0109). */
  readonly permissionsOpened: number;
  /** Times the request list was opened from the menu (CO-093). */
  readonly requestsOpened: number;
  show(view: CompanyView): void;
  fail(message: string, pairing?: boolean): void;
  find(className: string): Element;
  line(): string;
  choices(): Element[];
  choose(label: string): void;
  hud(): string;
}

function room(
  options: {
    desk?: (
      id: string,
      update: (
        items: readonly {
          id: string;
          answer: string;
          error: string;
          state: string;
        }[],
        screen?: boolean,
      ) => void,
    ) => () => void;
    memory?: MemoryView;
    noAtlas?: boolean;
    /** A number the phone arrived with from the PC's QR code. */
    pairCode?: string;
    /** The PC is reached both at home and over NetBird (CO-077). */
    twoPlaces?: boolean;
    noPairingAddress?: boolean;
    copyText?: (text: string) => Promise<unknown>;
    /** The company says what is said waits, the employee being busy. */
    queued?: boolean;
    talkAnswer?: Promise<TurnView>;
    decisionAnswer?: Promise<unknown>;
    /** This tab may notify once asked; it says yes when asked (CO-106). */
    askNotify?: boolean;
    /** What this tab's own notification does when tried (CO-113). */
    tabTest?: "shown" | "failed" | "off";
  } = {},
): Room {
  const container = stubElement();
  let onView: ((view: CompanyView) => void) | null = null;
  let onError: ((message: string, pairing?: boolean) => void) | null = null;
  const pairing: string[] = [];
  const waking: string[] = [];
  const roles: string[] = [];
  const broadcasts: string[] = [];
  const work: string[] = [];
  const hired: HireRequest[] = [];
  const said: {
    employeeId: string;
    text: string;
    review?: PublicationBinding;
    images?: readonly string[];
  }[] = [];
  const attachedFiles: string[] = [];
  const seen = new Set<string>();
  const toldSeen: string[] = [];
  const signals: string[] = [];
  const attentionState: { view: AttentionView } = {
    view: { pc: true, pcAvailable: true, phone: null },
  };
  // Always the same candidates, so a test can say who is at the door.
  let draw = 0;
  const state = {
    opened: 0,
    orgOpened: 0,
    permissionsOpened: 0,
    requestsOpened: 0,
  };
  const office = mountOffice({
    document: stubDocument(),
    container,
    window: stubWindow(),
    company: {
      conversationDesk: (_node, target, update) =>
        options.desk?.(target.employeeId, update) ?? (() => undefined),
      watch(view, error) {
        onView = view;
        onError = error;
        return () => {
          onView = null;
        };
      },
      hire(request) {
        hired.push(request);
        return Promise.resolve(
          employee({
            id: "e2",
            name: request.name,
            ...(request.mailbox
              ? { mailbox: request.mailbox, tool: request.tool }
              : {}),
          }),
        );
      },
      talk(employeeId, text, review, images) {
        said.push({
          employeeId,
          text,
          ...(review ? { review } : {}),
          ...(images ? { images } : {}),
        });
        if (options.talkAnswer) return options.talkAnswer;
        return Promise.resolve({
          ...turn({ id: "t9", employeeId, status: "starting", said: text }),
          ...(options.queued ? { queued: true } : {}),
        });
      },
      attachImage(_employeeId, file) {
        attachedFiles.push(file.type);
        return Promise.resolve(`img-${String(attachedFiles.length)}.png`);
      },
      memory() {
        return Promise.resolve(
          options.memory ?? { employeeId: "e1", total: 0, entries: [] },
        );
      },
      ...(options.noAtlas
        ? {}
        : {
            openAtlas() {
              state.opened += 1;
            },
          }),
      openOrgTable() {
        state.orgOpened += 1;
      },
      openPermissions() {
        state.permissionsOpened += 1;
      },
      openRequests() {
        state.requestsOpened += 1;
      },
      wake(employeeId) {
        waking.push(`wake:${employeeId}`);
        return Promise.resolve({
          loginId: "11111111-2222-4333-8444-555555555555",
          status: "waiting",
          url: "https://claude.com/cai/oauth/authorize?code=true",
          detail: "",
        });
      },
      wakeWithCode(employeeId, loginId, code) {
        waking.push(`code:${employeeId}:${code}`);
        return Promise.resolve({
          loginId,
          status: code === "good" ? "done" : "failed",
          url: "",
          detail: code === "good" ? "" : "ログインが終わりませんでした。",
        });
      },
      openLink(url) {
        waking.push(`open:${url}`);
      },
      ...(options.askNotify
        ? {
            notifyUnasked: () => !signals.includes("notify:granted"),
            enableNotifications: () => {
              signals.push("notify:granted");
              return Promise.resolve("granted" as const);
            },
          }
        : {}),
      setApiBudget() {
        return Promise.resolve({});
      },
      addProject(text) {
        work.push(`project:${text}`);
        return Promise.resolve({});
      },
      work(employeeId, projectId, text) {
        work.push(`work:${employeeId}:${projectId}:${text}`);
        return Promise.resolve(
          turn({
            id: "t7",
            employeeId,
            status: "running",
            said: text,
            projectId,
          }),
        );
      },
      decide(requestId, fingerprint, decision) {
        work.push(`decide:${requestId}:${fingerprint}:${decision}`);
        return options.decisionAnswer ?? Promise.resolve({});
      },
      broadcast(text) {
        broadcasts.push(text);
        return Promise.resolve({
          sent: [{ id: "e1", name: "ソラ" }],
          skipped: [{ name: "ミナ", reason: "今は働けません。" }],
        });
      },
      setSecretary(employeeId) {
        work.push(`secretary:${employeeId ?? "none"}`);
        return Promise.resolve({});
      },
      improvements() {
        return Promise.resolve({
          practices: [
            {
              id: "P1",
              text: "頼まれたらカードを作る",
              reason: "記録が残らなかった",
              by: "ソラ",
              adoptedAt: "2026-10-10T12:00:00.000Z",
              ownerDecided: false,
              retiredAt: null,
              retiredReason: "",
            },
          ],
          retired: [],
          proposals: [
            {
              id: "Q1",
              text: "週に一度、予算を見直す",
              reason: "API の残りが急に減った",
              by: "ソラ",
              at: "2026-10-10T12:00:00.000Z",
              decision: null,
              decidedAt: null,
            },
          ],
          secretary: "e1",
          sinceRetrospective: 3,
          every: 10,
          auto: true,
          lastRetrospectiveAt: null,
        });
      },
      decideImprovement(id, decision) {
        work.push(`improve:${id}:${decision}`);
        return this.improvements!();
      },
      retrospect() {
        work.push("retrospect");
        return Promise.resolve({});
      },
      ledgers() {
        return Promise.resolve({
          ledgers: [
            {
              vendor: "anthropic" as const,
              availableMicroUsd: 9_750_000,
              spentMicroUsd: 250_000,
              recent: [
                {
                  at: "2026-10-10T12:00:00.000Z",
                  kind: "opening",
                  amountMicroUsd: 10_000_000,
                  reference: "budget:anthropic:2026-10-10T12:00:00.000Z",
                },
                {
                  at: "2026-10-10T12:05:00.000Z",
                  kind: "charge",
                  amountMicroUsd: 250_000,
                  reference: "run:r1:charge",
                },
              ],
            },
          ],
        });
      },
      conversation() {
        return Promise.resolve({
          entries: [
            {
              at: "2026-10-10T12:00:00.000Z",
              from: "owner",
              to: "all",
              text: "品質を優先して",
            },
            {
              at: "2026-10-10T12:01:00.000Z",
              from: "e1",
              to: "e2",
              text: "競合を調べて",
            },
            {
              at: "2026-10-10T12:02:00.000Z",
              from: "openceo",
              to: "e1",
              text: "アオイの仕事が終わりました",
            },
          ],
        });
      },
      rename(employeeId, name) {
        work.push(`rename:${employeeId}:${name}`);
        return Promise.resolve({});
      },
      setAccess(employeeId, level) {
        work.push(`access:${employeeId}:${level}`);
        return Promise.resolve({});
      },
      answerDecision(id, option) {
        work.push(`decision:${id}:${String(option)}`);
        return Promise.resolve([]);
      },
      setAutonomy(employeeId, change) {
        work.push(`autonomy:${employeeId}:${JSON.stringify(change)}`);
        return Promise.resolve({});
      },
      readDigest(id) {
        work.push(`digest-read:${id}`);
        return Promise.resolve({ read: true });
      },
      liftAccountHold(account) {
        work.push(`lift:${account}`);
        return Promise.resolve([]);
      },
      setRetrospectiveAuto(auto) {
        work.push(`auto:${String(auto)}`);
        return Promise.resolve({});
      },
      acceptAtlas() {
        work.push("accept-atlas");
        return Promise.resolve({});
      },
      modelChoices(agency) {
        return Promise.resolve({
          agency: agency as "anthropic-plan",
          options: [
            { model: "", label: "既定のモデル" },
            { model: "claude-opus-5-5", label: "Claude Opus 5.5" },
          ],
          detail: "",
        });
      },
      setModel(employeeId, model) {
        work.push(`model:${employeeId}:${model}`);
        return Promise.resolve({});
      },
      deleteImprovement(target) {
        work.push(`erase:${"all" in target ? "all" : target.id}`);
        return Promise.resolve({});
      },
      setEffort(employeeId, effort) {
        work.push(`effort:${employeeId}:${effort}`);
        return Promise.resolve({});
      },
      setAssignment(projectId, employeeId, assigned) {
        work.push(`assign:${projectId}:${employeeId}:${String(assigned)}`);
        return Promise.resolve({});
      },
      setProjectShared(projectId, shared) {
        work.push(`shared:${projectId}:${String(shared)}`);
        return Promise.resolve({});
      },
      setProjectOneAtATime(projectId, on) {
        work.push(`one:${projectId}:${String(on)}`);
        return Promise.resolve({});
      },
      setLeave(employeeId, onLeave) {
        work.push(`leave:${employeeId}:${String(onLeave)}`);
        return Promise.resolve({});
      },
      dismiss(employeeId) {
        work.push(`dismiss:${employeeId}`);
        return Promise.resolve({});
      },
      stop(employeeId) {
        work.push(`stop:${employeeId}`);
        return Promise.resolve(
          turn({
            id: "t9",
            employeeId,
            status: "failed",
            said: "途中まで書いた",
            error: "社長が止めました。",
            stopped: true,
          }),
        );
      },
      notify(note) {
        work.push(`notify:${note.title}${note.urgent ? ":urgent" : ""}`);
      },
      ...(options.tabTest
        ? {
            testNotification(note: { tag: string }) {
              work.push(`tab-test:${note.tag}`);
              return Promise.resolve(options.tabTest!);
            },
          }
        : {}),
      alert(call) {
        signals.push(`alert:${String(call.urgent)}`);
      },
      waiting(count, urgent) {
        signals.push(`waiting:${String(count)}:${String(urgent)}`);
      },
      attention: {
        view() {
          return Promise.resolve(attentionState.view);
        },
        set(change) {
          work.push(`attention:${JSON.stringify(change)}`);
          attentionState.view = {
            ...attentionState.view,
            ...(change.pc !== undefined ? { pc: change.pc } : {}),
            ...(change.phone === "on"
              ? {
                  phone: {
                    server: "https://ntfy.sh",
                    topic: "openceo-test-topic-aaaaaaaaaaaaaaaa",
                    link: "https://ntfy.sh/openceo-test-topic-aaaaaaaaaaaaaaaa",
                    qr: "<svg/>",
                  },
                }
              : change.phone === "off"
                ? { phone: null }
                : {}),
          };
          return Promise.resolve(attentionState.view);
        },
        test() {
          work.push("attention:test");
          return Promise.resolve({ sent: ["pc", "phone"], failed: [] });
        },
      },
      setProjectsRoot(folder) {
        work.push(`root:${folder}`);
        return Promise.resolve({});
      },
      showPath(path) {
        work.push(`open:${path}`);
        return Promise.resolve({});
      },
      copyText(text) {
        work.push(`copy:${text}`);
        return Promise.resolve();
      },
      openPage(path) {
        work.push(`page:${path}`);
      },
      cancelSchedule(id) {
        work.push(`cancel-schedule:${id}`);
        return Promise.resolve({});
      },
      moveFurniture(key, x, y) {
        work.push(`move:${key}:${String(x)}:${String(y)}`);
        return Promise.resolve({});
      },
      setRoomSize(extra) {
        work.push(`room:${String(extra)}`);
        return Promise.resolve({ roomExtra: extra });
      },
      reserveRestart(on) {
        work.push(`restart:${String(on)}`);
        return Promise.resolve({ reserved: on });
      },
      setRole(employeeId, change) {
        roles.push(`${employeeId}:${change.text ?? change.reportsTo ?? ""}`);
        return Promise.resolve({});
      },
      ...(options.copyText ? { copyText: options.copyText } : {}),
      pairing: {
        code: options.pairCode,
        start() {
          pairing.push("start");
          return Promise.resolve({
            code: "482913",
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            addresses: options.noPairingAddress
              ? []
              : ["http://192.168.1.23:3000/"],
            link: options.noPairingAddress
              ? ""
              : "http://192.168.1.23:3000/#pair=482913",
            qr: options.noPairingAddress
              ? ""
              : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path d="M4 4h1v1h-1z"/></svg>',
            ...(options.twoPlaces
              ? {
                  addresses: [
                    "https://100.70.1.2:3443/",
                    "https://192.168.1.23:3443/",
                  ],
                  links: [
                    {
                      place: "tunnel" as const,
                      address: "https://100.70.1.2:3443/",
                      link: "https://100.70.1.2:3443/#pair=482913",
                      qr: "<svg>tunnel</svg>",
                    },
                    {
                      place: "lan" as const,
                      address: "https://192.168.1.23:3443/",
                      link: "https://192.168.1.23:3443/#pair=482913",
                      qr: "<svg>lan</svg>",
                    },
                  ],
                }
              : {}),
          });
        },
        pair(code) {
          pairing.push(`pair:${code}`);
          return code === "482913"
            ? Promise.resolve({})
            : Promise.reject(new Error("番号がちがいます。"));
        },
        devices() {
          return Promise.resolve({
            devices: [
              {
                id: "d1",
                label: "iPhone",
                pairedAt: "2026-10-10T01:00:00.000Z",
              },
            ],
          });
        },
        revoke(deviceId) {
          pairing.push(`revoke:${deviceId}`);
          return Promise.resolve({});
        },
      },
      seen: {
        has: (id) => seen.has(id),
        add: (id) => {
          seen.add(id);
          toldSeen.push(id);
        },
      },
      random: () => {
        draw = (draw + 0.37) % 1;
        return draw;
      },
    },
  });
  const find = (className: string): Element => {
    const found = container
      .descendants()
      .find((one) => one.className.split(" ").includes(className));
    assert.ok(found, `the office must build ${className}`);
    return found;
  };
  const choices = (): Element[] => find("office__choices").children;
  return {
    office,
    hired,
    said,
    signals,
    attachedFiles,
    seen,
    pairing,
    waking,
    roles,
    broadcasts,
    work,
    toldSeen,
    get opened() {
      return state.opened;
    },
    set opened(value) {
      state.opened = value;
    },
    get orgOpened() {
      return state.orgOpened;
    },
    get permissionsOpened() {
      return state.permissionsOpened;
    },
    get requestsOpened() {
      return state.requestsOpened;
    },
    show: (view) => onView?.(view),
    fail: (message, needsPairing) => onError?.(message, needsPairing),
    find,
    line: () => find("office__line").textContent,
    choices,
    choose(label) {
      const button = choices().find((one) => one.textContent.endsWith(label));
      assert.ok(
        button,
        `no choice "${label}" in: ${choices()
          .map((one) => one.textContent)
          .join(" / ")}`,
      );
      button.click();
    },
    hud: () =>
      find("office__hud")
        .children.map((one) => one.textContent)
        .join(" "),
  };
}

function employee(over: Partial<EmployeeView> = {}): EmployeeView {
  return {
    id: "e1",
    name: "ソラ",
    look: "look-a",
    agency: "anthropic-plan",
    agencyLabel: "Anthropic（月額プラン）",
    tool: "claude-code",
    toolLabel: "Claude Code",
    model: "",
    effort: "",
    hiredAt: "2026-10-04T00:00:00.000Z",
    state: "idle",
    approval: null,
    role: null,
    fallen: false,
    doing: null,
    recentSteps: [],
    reachable: true,
    reason: "",
    tokens: {
      runs: 0,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    memoryCount: 0,
    lastTurn: null,
    ...over,
  };
}

function turn(over: Partial<TurnView> = {}): TurnView {
  return {
    id: "t1",
    employeeId: "e1",
    status: "completed",
    said: "こんにちは",
    reply: "",
    error: "",
    startedAt: "2026-10-04T00:00:00.000Z",
    finishedAt: null,
    runId: null,
    ...over,
  };
}

function company(
  employees: EmployeeView[],
  mode: "live" | "recorded" = "live",
): CompanyView {
  return {
    name: "OpenCEO",
    employees,
    bridge: { state: "reachable", detail: "", mode },
    generatedAt: "2026-10-04T00:00:00.000Z",
  };
}

/** Where the first person hired stands. */
const DESK = WORLD.room.spots[0] ?? { x: 0, y: 0 };

const settle = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

// ------------------------------------------------------------------ the room

test("team desks show every membership with a named key; changes refresh and a desk tap opens whoever sits there", () => {
  const app = room();
  const people = [
    employee(),
    employee({ id: "e2", name: "アオイ" }),
    employee({ id: "e3", name: "ユイ" }),
  ];
  const teams = [
    {
      id: "one",
      name: "制作",
      members: ["e1", "e2"],
      colour: "#69b9ed",
      mark: "1",
    },
    { id: "two", name: "発信", members: ["e1"], colour: "#edac62", mark: "2" },
  ];
  app.show({ ...company(people), teams });
  run(app, 0.2);
  const key = app.find("office__teams");
  assert.equal(key.hidden, false);
  assert.deepEqual(
    app
      .find("office__teamlist")
      .children.map((one) => one.children[1]?.textContent),
    ["制作", "発信"],
  );
  assert.match(
    app.find("office__teamitem").getAttribute("aria-label") ?? "",
    /ソラ、アオイ/u,
  );
  const marks = () =>
    app
      .find("office__labels")
      .children.filter(
        (one) => one.className.includes("team-mark") && !one.hidden,
      );
  assert.deepEqual(
    marks().map((one) => one.textContent),
    ["制作・発信", "制作"],
  );
  assert.ok(
    marks().every((one) => !one.className.includes("tap")),
    "colour labels never intercept a desk tap",
  );
  const desk = app.office
    .currentMap()
    .objects.find((one) => one.label.includes("ソラ") && one.id === "desk")!;
  // The desk opens ソラ, as touching ソラ does (ADR 0149).
  app.office.tap(desk.x + 0.5, desk.y + 0.5);
  assert.match(app.find("office__speaker").textContent, /^ソラ/u);
  closeTalk(app);
  // Team reorder and a rename retain the server's established colours/marks.
  app.show({
    ...company([...people].reverse()),
    teams: [teams[1]!, { ...teams[0]!, name: "制作改名", members: ["e2"] }],
  });
  run(app, 0.2);
  assert.deepEqual(
    marks()
      .map((one) => one.textContent)
      .sort(),
    ["制作改名", "発信"],
  );
  assert.equal(
    app.find("office__teamlist").children[0]?.children[1]?.textContent,
    "制作改名",
  );
  const longName = "共同制作と品質管理のための長いチーム名";
  app.show({ ...company(people), teams: [{ ...teams[0]!, name: longName }] });
  run(app, 0.2);
  assert.equal(marks().length, 2);
  assert.ok(
    marks().every((one) => one.getAttribute("aria-label")?.endsWith(longName)),
  );
  app.show(company(people));
  run(app, 0.2);
  assert.equal(key.hidden, true);
  assert.equal(
    marks().length,
    0,
    "missing or removed teams leave ordinary desks",
  );
});

test("team desk colours do not replace unread, waiting or work indicators", () => {
  const app = room();
  const people = [
    employee({ id: "e1", state: "thinking" }),
    employee({
      id: "e2",
      name: "アオイ",
      lastTurn: turn({ employeeId: "e2", status: "completed", reply: "完了" }),
    }),
    employee({
      id: "e3",
      name: "ユイ",
      pending: [
        {
          kind: "waiting",
          what: "再起動待ち",
          ownerAction: true,
          at: "2026-11-06T00:00:00Z",
          nextCheck: "",
        },
      ],
    }),
  ];
  app.show({
    ...company(people),
    teams: [
      {
        id: "one",
        name: "制作",
        members: people.map((one) => one.id),
        colour: "#69b9ed",
        mark: "1",
      },
    ],
  });
  run(app, 0.2);
  assert.equal(
    app
      .find("office__labels")
      .children.filter(
        (one) => one.className.includes("team-mark") && !one.hidden,
      ).length,
    3,
  );
  assert.ok(
    app
      .find("office__labels")
      .children.some(
        (one) =>
          one.className.includes("badge") && one.textContent.includes("アオイ"),
      ),
  );
  assert.equal(app.office.staff.length, 3);
  assert.match(app.hud(), /3/u);
  assert.ok(labelOf(app).includes(`ユイ\n${LINES.company.status.needsOwner}`));
  assert.ok(
    app
      .find("office__labels")
      .children.some((one) =>
        (one.getAttribute("aria-label") ?? "").includes(
          `ソラ：${LINES.steps.thinking}`,
        ),
      ),
  );
});

test("the owner's room has nobody in it until somebody is hired", () => {
  const app = room();
  assert.equal(app.office.world.mapId, WORLD.start.map);
  assert.equal(app.office.staff.length, 0);
  assert.equal(app.office.currentMap().people.length, 0);
  assert.match(app.hud(), new RegExp(LINES.menu.link.companyConnecting));
  assert.equal(app.line(), LINES.ui.idleCompany);
});

test("a publication review shows exact full text, sources, destination and the owner's words, with nothing to press", () => {
  const app = room();
  const content = {
    title: "合成題名",
    text: "長い本文の最初。\n\n末尾もそのまま。",
  };
  app.show(
    company([
      employee({
        lastTurn: turn({ reply: "本文を確認できます。" }),
        publicationReviews: [
          {
            id: "a".repeat(64),
            employeeId: "e1",
            displayMessageId: "display",
            turnId: "t1",
            fingerprint: "sha256:" + "b".repeat(64),
            createdAt: "2026-10-29T00:00:00Z",
            approved: true,
            ownerWords: "合成の記事をnoteに公開して",
            snapshot: {
              schema_version: "openceo.publisher_review.v1",
              request_id: "synthetic",
              count: 1,
              targets: [
                {
                  request_id: "synthetic",
                  revision: 1,
                  draft_sha256: "c".repeat(64),
                  draft_bytes_base64: "",
                  title: content.title,
                  body: content.text,
                  sources: [
                    {
                      url: "https://example.com/source",
                      title: "合成出典",
                      retrieved_at: "2026-10-29",
                    },
                  ],
                  route: {
                    persona: "nicchi",
                    platform: "note",
                    account_ref: "synthetic-note",
                    expected_handle: "synthetic_nicchi",
                    chrome_profile: "Profile 99",
                  },
                  mode: "execute_now",
                  content,
                  content_fingerprint: "sha256:" + "d".repeat(64),
                },
              ],
            },
          },
        ],
      }),
    ]),
  );
  run(app, 0.2);
  (
    app.find("office__alerts").children[0] as Element & { click(): void }
  ).click();
  const line = app.find("office__line");
  const texts = line
    .descendants()
    .map((one) => one.textContent)
    .join("\n");
  assert.ok(texts.includes(content.text));
  assert.match(texts, /synthetic_nicchi/u);
  assert.match(texts, /https:\/\/example.com\/source/u);
  assert.match(texts, /社長の依頼: 「合成の記事をnoteに公開して」/u);
  // The owner's words were the approval (ADR 0100): no OK, no second question.
  assert.ok(!line.descendants().some((one) => one.tagName === "BUTTON"));
});

test("whoever the company reports stands at a desk, and the panel says so", () => {
  const app = room();
  app.show(company([employee()]));
  assert.equal(app.office.staff.length, 1);
  const [sora] = app.office.currentMap().people;
  assert.equal(sora?.name, "ソラ");
  const spot = WORLD.room.spots[0];
  assert.equal(sora?.x, spot?.x);
  assert.equal(sora?.y, spot?.y);
  assert.match(app.hud(), new RegExp(LINES.menu.link.company));
});

test("a room answered from recordings says so, and never that Mind Atlas is connected", () => {
  const app = room();
  app.show(company([employee()], "recorded"));
  assert.match(app.hud(), new RegExp(LINES.menu.link.companyRecorded));
  assert.ok(!app.hud().includes(LINES.menu.link.company));
});

test("an unanswered server is said in words, not shown as an empty company", () => {
  const app = room();
  app.fail("OpenCEO のサーバーに届きません。");
  assert.match(app.hud(), new RegExp(LINES.menu.link.companyOffline));
});

// -------------------------------------------------------------------- the PC

/** Mind Atlas, from the menu: the room's PC went (CO-078). */
function openAtlasFromMenu(app: Room): void {
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "atlas") ?? -1,
  );
}

test("the menu asks before it opens Mind Atlas (CO-078)", () => {
  const app = room();
  app.show(company([]));
  openAtlasFromMenu(app);
  assert.equal(app.line(), LINES.objects.pc.ask);
  assert.equal(app.opened, 0, "asking is not opening");
  app.choose(LINES.objects.pc.open);
  assert.equal(app.opened, 1);
});

test("with no Mind Atlas behind it, the menu says so instead of opening anything", () => {
  const app = room({ noAtlas: true });
  app.show(company([]));
  openAtlasFromMenu(app);
  assert.equal(app.line(), LINES.objects.pc.unwired);
  assert.equal(app.opened, 0);
});

test("the room has no frame, owner's desk or PC to touch (CO-078)", () => {
  const app = room();
  app.show(company([]));
  assert.deepEqual(
    app.office
      .currentMap()
      .objects.filter((one) => ["pc", "frame"].includes(one.id)),
    [],
  );
  // Where the owner's desk stood is floor.
  app.office.tap(10.5, 2);
  assert.equal(app.opened, 0);
  assert.notEqual(app.line(), LINES.objects.pc.ask);
});

// ------------------------------------------------- a fallen employee

test("a signed-out Claude employee lies on the floor and is woken, not talked to", async () => {
  const app = room();
  app.show(company([employee({ fallen: true })]));
  run(app, 0.2);
  assert.ok(
    labelOf(app).some((one) => one === `ソラ\n${LINES.company.status.fallen}`),
    labelOf(app).join(" / "),
  );

  app.office.tap(DESK.x, DESK.y);
  assert.equal(
    app.line(),
    "（ソラは倒れています。Claude のログインが切れているようです。起こすと、Claude にログインし直します。）",
  );
  assert.ok(
    !app.choices().some((one) => one.textContent.endsWith(LINES.company.talk)),
  );

  app.choose(LINES.company.wake);
  await settle();
  assert.deepEqual(app.waking, ["wake:e1"]);
  assert.equal(app.line(), LINES.company.wakeHow);
  // The field for the code is there from the start, so coming back from the
  // sign-in page (on a phone, from another tab) finds where the code goes.
  const compose = app.find("office__compose") as Element & { hidden: boolean };
  assert.equal(compose.hidden, false);
  app.choose(LINES.company.openLogin);
  assert.deepEqual(app.waking, [
    "wake:e1",
    "open:https://claude.com/cai/oauth/authorize?code=true",
  ]);
  assert.equal(compose.hidden, false);

  const field = app.find("office__field") as Element & { value: string };
  field.value = "bad";
  app.find("office__send").click();
  await settle();
  assert.match(app.line(), /起こせませんでした/u);
  field.value = " good ";
  app.find("office__send").click();
  await settle();
  assert.equal(app.line(), "ソラが起きました。Claude にログインし直しました。");
  assert.equal(app.said.length, 0);
});

// ------------------------------------------------------------ real work

const PROJECT = {
  id: "p1",
  name: "野菜カード",
  folder: "C:/work/veg",
  atlasCard: "野菜カード",
  createdAt: "2026-10-10T00:00:00.000Z",
};

test("the owner adds a project from the menu", async () => {
  const app = room();
  app.show(company([]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "projects") ?? -1,
  );
  const rows = app.office.menuScreen()?.rows ?? [];
  const add = rows
    .filter((row) => row.into)
    .findIndex((row) => row.into?.id === "projectAdd");
  app.office.menuPick(add);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "野菜カード" + "\n" + "C:/work/veg";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.work, ["project:野菜カード" + "\n" + "C:/work/veg"]);
  assert.match(app.line(), /野菜カード」を足しました/u);
});

test("the owner asks somebody for work in a project", async () => {
  const app = room();
  app.show({ ...company([employee()]), projects: [PROJECT] });
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.work.ask);
  app.choose("野菜カード");
  const field = app.find("office__field") as Element & { value: string };
  field.value = "テストを直して";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.work, ["work:e1:p1:テストを直して"]);
  assert.match(app.line(), /野菜カードの仕事を頼みました/u);
});

test("a request for approval shows exactly what it does, and the decision carries its fingerprint", async () => {
  const app = room();
  const approval = {
    requestId: "req-1",
    employeeId: "e1",
    turnId: "t7",
    category: "file",
    toolName: "Edit",
    command: "",
    cwd: "C:/work/veg",
    changes: [
      {
        path: "C:/work/veg/rules.md",
        kind: "edit",
        diff: "- 古いルール" + "\n" + "+ 新しいルール",
      },
    ],
    reason: "ルールを直したい",
    requestedAt: "2026-10-10T12:00:00.000Z",
    expiresAt: "2026-10-10T12:30:00.000Z",
    fingerprint: "f".repeat(64),
  };
  app.show(company([employee({ state: "thinking", approval })]));
  run(app, 0.2);
  const label = labelOf(app, "badge");
  assert.ok(label.length > 0, "somebody waiting for approval is marked");
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /ソラが許可を求めています/u);
  assert.match(app.line(), /rules\.md/u);
  assert.match(app.line(), /\+ 新しいルール/u);
  assert.match(app.line(), /ルールを直したい/u);
  app.choose(LINES.work.allow);
  await settle();
  assert.deepEqual(app.work, [`decide:req-1:${"f".repeat(64)}:allow`]);
  assert.equal(
    app.choices().some((button) => button.textContent === LINES.work.allow),
    false,
  );
});

test("sending closes before the answer and a successful acceptance starts status and walking", async () => {
  const pending = Promise.withResolvers<TurnView>();
  const app = room({ talkAnswer: pending.promise });
  app.show({ ...company([employee()]), viewer: "phone" });
  const now = { now: 0 };
  run(app, 0.2, now);
  const home = app.office.spotOf("e1");
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  const text = "依頼".repeat(5000);
  field.value = text;
  const send = app.find("office__send");
  send.click();
  send.click();
  assert.equal(app.find("office__compose").hidden, true);
  assert.deepEqual(app.said, [{ employeeId: "e1", text }]);
  assert.deepEqual(app.office.spotOf("e1"), home);
  pending.resolve(turn({ id: "t9", status: "starting", said: text }));
  await settle();
  run(app, 0.25, now);
  assert.match(app.hud(), /ソラ/u);
  assert.ok(labelOf(app).some((label) => label.includes("作業中")));
  const moved = app.office.spotOf("e1");
  assert.ok(Math.hypot(home.x - moved.x, home.y - moved.y) > 0);
});

test("conversation transport failure keeps the draft and displays the error", async () => {
  const pending = Promise.withResolvers<TurnView>();
  const app = room({ talkAnswer: pending.promise });
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "会議の準備";
  app.find("office__send").click();
  assert.equal(app.find("office__compose").hidden, true);
  pending.reject(new Error("通信エラー"));
  await settle();
  assert.equal(app.find("office__compose").hidden, false);
  assert.equal(field.value, "会議の準備");
  assert.match(app.line(), /通信エラー/u);
});

test("a slow approval disappears at once on PC and phone; stale views and double taps cannot bring it back", async () => {
  for (const viewer of ["pc", "phone"] as const) {
    const response = Promise.withResolvers<unknown>();
    const app = room({ decisionAnswer: response.promise });
    const first = {
      requestId: "req-1",
      employeeId: "e1",
      turnId: "t7",
      category: "command",
      toolName: "Bash",
      command: "npm install",
      cwd: "C:/work/veg",
      changes: [],
      reason: "",
      requestedAt: "2026-10-10T12:00:00.000Z",
      expiresAt: "2026-10-10T12:30:00.000Z",
      fingerprint: "fingerprint",
    };
    const second = {
      ...first,
      requestId: "req-2",
      employeeId: "e2",
      command: "npm build",
    };
    const view = {
      ...company([
        employee({ approval: first }),
        employee({ id: "e2", name: "アオイ", approval: second }),
      ]),
      viewer,
    };
    app.show(view);
    const marks = () => app.find("office__alerts").children;
    marks()[0]!.click();
    const allow = app
      .choices()
      .find((one) => one.textContent === LINES.work.allow)!;
    allow.click();
    allow.click();
    assert.equal(app.choices().length, 0);
    assert.match(marks()[0]!.textContent, /承認待ち 1：アオイ/u);
    app.show(view);
    marks()[0]!.click();
    assert.match(app.line(), /npm build/u);
    response.resolve({});
    await settle();
    app.show(view);
    assert.match(app.line(), /npm build/u);
    assert.deepEqual(app.work, ["decide:req-1:fingerprint:allow"]);
  }
});

test("a failed decision reopens only the still-pending request with its error", async () => {
  const response = Promise.withResolvers<unknown>();
  const app = room({ decisionAnswer: response.promise });
  const approval = {
    requestId: "retry",
    employeeId: "e1",
    turnId: "t7",
    category: "command",
    toolName: "Bash",
    command: "npm install",
    cwd: "C:/work/veg",
    changes: [],
    reason: "",
    requestedAt: "2026-10-10T12:00:00.000Z",
    expiresAt: "2026-10-10T12:30:00.000Z",
    fingerprint: "fingerprint",
  };
  app.show({ ...company([employee({ approval })]), viewer: "phone" });
  app.find("office__alerts").children[0]!.click();
  app.choose(LINES.work.deny);
  assert.equal(app.choices().length, 0);
  response.reject(new Error("通信エラー"));
  await settle();
  assert.match(app.line(), /通信エラー/u);
  assert.match(app.line(), /npm install/u);
  assert.ok(
    app.choices().some((button) => button.textContent === LINES.work.allow),
  );
});

test("while OpenCEO presses 許可する for the owner, the room says so in red (ADR 0147)", () => {
  const app = room();
  app.show({ ...company([employee()]), autoApprove: true });
  run(app, 0.2);
  assert.deepEqual(
    app.find("office__alerts").children.map((one) => one.textContent),
    ["許可を自動で押しています（ON）"],
  );
  const off = room();
  off.show(company([employee()]));
  run(off, 0.2);
  assert.deepEqual(
    off.find("office__alerts").children.map((one) => one.textContent),
    [],
  );
  // The switch sits in the menu next to permissions, showing where it is.
  const rowsOf = (view: CompanyView) =>
    screenOf({ id: "root" }, {
      companyRoom: { view, link: "" },
    } as unknown as OfficeFacts).rows.map((one) => one.label);
  const on = rowsOf({ ...company([employee()]), autoApprove: true });
  const at = on.indexOf("権限と予定");
  assert.equal(on[at + 1], "許可を全部自動で押す：ON");
  assert.ok(
    rowsOf(company([employee()])).includes("許可を全部自動で押す：OFF"),
  );
  assert.ok(
    !rowsOf({ ...company([employee()]), child: true }).some((one) =>
      one?.startsWith("許可を全部自動で押す"),
    ),
  );
});

test("what waits for the owner is marked on the room, and a press goes to it", async () => {
  const app = room();
  const approval = {
    requestId: "req-1",
    employeeId: "e1",
    turnId: "t7",
    category: "command",
    toolName: "Bash",
    command: "npm install left-pad",
    cwd: "C:/work/veg",
    changes: [],
    reason: "",
    requestedAt: "2026-10-10T12:00:00.000Z",
    expiresAt: "2026-10-10T12:30:00.000Z",
    fingerprint: "f".repeat(64),
  };
  app.show({
    ...company([employee({ state: "thinking", approval })]),
    secretary: "e1",
    openProposals: 1,
  });
  run(app, 0.2);
  const marks = app.find("office__alerts").children;
  assert.deepEqual(
    marks.map((one) => one.textContent),
    ["承認待ち 1：ソラ「npm install left-pad」（veg）", "提案 1"],
  );
  assert.ok(
    labelOf(app).some((one) => one.includes("ソラ・秘書")),
    labelOf(app).join(" / "),
  );
  (marks[0] as Element & { click(): void }).click();
  assert.match(app.line(), /ソラが許可を求めています/u);
  assert.match(app.line(), /npm install left-pad/u);

  const other = room();
  other.show({ ...company([employee()]), secretary: "e1", openProposals: 1 });
  run(other, 0.2);
  const [proposals] = other.find("office__alerts").children;
  assert.equal(proposals?.textContent, "提案 1");
  (proposals as Element & { click(): void }).click();
  await settle();
  assert.match(other.line(), /社長に決めてほしい提案/u);
});

test("an approval shows paths from the project's folder, and marks anything outside", () => {
  const app = room();
  const approval = {
    requestId: "req-1",
    employeeId: "e1",
    turnId: "t7",
    category: "file",
    toolName: "Edit",
    command: "",
    cwd: "C:/work/veg",
    changes: [
      { path: "C:/work/veg/src/rules.md", kind: "edit", diff: "+ a" },
      { path: "C:/Users/me/.bashrc", kind: "edit", diff: "+ b" },
    ],
    reason: "",
    requestedAt: "2026-10-10T12:00:00.000Z",
    expiresAt: "2026-10-10T12:30:00.000Z",
    fingerprint: "f".repeat(64),
  };
  const working = employee({
    state: "thinking",
    approval,
    lastTurn: {
      id: "t7",
      employeeId: "e1",
      status: "running",
      said: "直して",
      reply: "",
      error: "",
      startedAt: "2026-10-10T12:00:00.000Z",
      finishedAt: null,
      runId: "r1",
      projectId: "p1",
    },
  });
  app.show({ ...company([working]), projects: [PROJECT] });
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /■ src\/rules\.md/u);
  assert.match(app.line(), /■ C:\/Users\/me\/\.bashrc（プロジェクトの外）/u);
  assert.match(app.line(), /場所: 野菜カード/u);
});

test("talking to somebody shows their face beside the words; the menu does not", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const face = app.find("office__face") as Element & {
    hidden: boolean;
    getAttribute(name: string): string | null;
  };
  assert.equal(face.hidden, false);
  assert.equal(face.getAttribute("data-who"), "e1");
  app.office.pressB();
  app.office.menuPick(
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "log") ??
      -1,
  );
  assert.equal(face.hidden, true);
});

test("somebody whose plan is used up sleeps on the nap bed, and says when they wake", () => {
  const app = room();
  const until = new Date(Date.now() + (2 * 60 + 15) * 60_000).toISOString();
  app.show(company([employee({ resting: { until } })]));
  run(app, 5);
  // Asleep and idle: only when they wake, no name (ADR 0080).
  assert.ok(
    labelOf(app).some((one) => /^\d.*に起きる$/u.test(one)),
    labelOf(app).join(" / "),
  );
  const [bed] = WORLD.room.beds;
  assert.ok(bed);
  const spot = app.office.spotOf("e1");
  assert.equal(spot.x, bed.x);
  assert.equal(spot.y, bed.y);
  app.office.tap(spot.x, spot.y);
  assert.match(app.line(), /あと2時間1[45]分寝ます/u);
  assert.match(app.line(), /に起きます/u);
  // Asleep, they can still be written to: it reaches them when they wake
  // (ADR 0110).
  const compose = app.find("office__compose") as Element & { hidden: boolean };
  assert.equal(compose.hidden, false);
  const field = app.find("office__field") as Element & {
    placeholder: string;
  };
  assert.match(field.placeholder, /寝ています.*起きたときに届きます/u);
});

test("words to somebody asleep are kept for when they wake, and the owner is told so (ADR 0110)", async () => {
  const app = room({ queued: true });
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  app.show(
    company([
      employee({
        resting: { until },
        lastTurn: turn({
          id: "t2",
          status: "failed",
          error: "利用枠の上限に達しました。",
        }),
      }),
    ]),
  );
  run(app, 5);
  const spot = app.office.spotOf("e1");
  app.office.tap(spot.x, spot.y);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "起きたらこれを";
  press(app, {});
  await settle();
  assert.deepEqual(app.said, [{ employeeId: "e1", text: "起きたらこれを" }]);
  assert.match(app.line(), /寝ています。預かったので.*起きたら伝わります/u);
});

test("the conversation widens over the whole office and back (ADR 0110)", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const root = app.find("office");
  const widen = app.find("office__widen") as Element & { click(): void };
  assert.equal(widen.textContent, LINES.company.widen);
  assert.equal(root.classList.contains("office--wide"), false);
  widen.click();
  assert.equal(root.classList.contains("office--wide"), true);
  assert.equal(widen.textContent, LINES.company.narrow);
  // Still talking: widening is not a tap on the room.
  const compose = app.find("office__compose") as Element & { hidden: boolean };
  assert.equal(compose.hidden, false);
  widen.click();
  assert.equal(root.classList.contains("office--wide"), false);
});

test("nothing is marked when nothing waits", () => {
  const app = room();
  app.show(company([employee()]));
  run(app, 0.2);
  assert.equal(app.find("office__alerts").children.length, 0);
});

test("a reply shows its first line, folds the rest, and its choices are buttons that answer (ADR 0095)", async () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t3",
          reply:
            "X に出してよいですか？\n\n本文:\nテスト投稿\n照合は通りました。\n\n```\nnpm test\n```\n\n```choices\nはい\nいいえ\n```",
        }),
      }),
    ]),
  );
  run(app, 0.2);
  (
    app.find("office__alerts").children[0] as Element & { click(): void }
  ).click();
  const line = app.find("office__line");
  const head = line
    .descendants()
    .find((one) => one.className === "office__replyhead");
  assert.equal(
    head
      ?.descendants()
      .map((one) => one.textContent)
      .join(""),
    "X に出してよいですか？",
  );
  const body = line
    .descendants()
    .find((one) => one.className === "office__replybody");
  assert.equal(body?.hidden, true, "the details are folded");
  const more = line
    .descendants()
    .find((one) => one.className === "office__more") as Element & {
    click(): void;
  };
  assert.equal(more.textContent, LINES.reply.more);
  more.click();
  assert.equal(body?.hidden, false);
  assert.equal(more.textContent, LINES.reply.less);
  // The block to copy, with its button.
  const copy = line
    .descendants()
    .find((one) => one.className === "office__copy") as Element & {
    click(): void;
  };
  copy.click();
  await settle();
  assert.ok(app.work.includes("copy:npm test"));
  assert.equal(copy.textContent, LINES.reply.copied);
  assert.ok(
    !line.descendants().some((one) => /choices/u.test(one.textContent)),
  );
  // The answers come first, and the rest is one button (ADR 0096).
  assert.deepEqual(
    app.choices().map((one) => one.textContent),
    ["はい", "いいえ", LINES.company.manage],
  );
  // A choice is the owner's answer.
  app.choose("はい");
  await settle();
  assert.deepEqual(app.said.at(-1), { employeeId: "e1", text: "はい" });
});

test("a screen and a report page an employee made are buttons under the reply, and a comment starts from the screen (ADR 0095)", () => {
  const app = room();
  app.show({
    ...company([
      employee({
        lastTurn: turn({ id: "t3", reply: "画面ができました。" }),
      }),
    ]),
    pages: [
      {
        id: "p1",
        kind: "preview",
        employeeId: "e1",
        turnId: "t3",
        title: "投稿画面",
        createdAt: "2026-10-27T00:00:00.000Z",
      },
      {
        id: "p2",
        kind: "report",
        employeeId: "e1",
        turnId: "t3",
        title: "コマ一覧",
        createdAt: "2026-10-27T00:00:00.000Z",
      },
      {
        id: "p0",
        kind: "preview",
        employeeId: "e1",
        turnId: "t1",
        title: "前の画面",
        createdAt: "2026-10-26T00:00:00.000Z",
      },
    ],
  });
  run(app, 0.2);
  (
    app.find("office__alerts").children[0] as Element & { click(): void }
  ).click();
  const labels = app.choices().map((one) => one.textContent);
  assert.ok(
    !labels.some((one) => one.includes("前の画面")),
    "only this turn's",
  );
  app.choose("プレビューを開く: 投稿画面");
  assert.deepEqual(app.work.at(-1), "page:/preview/p1");
  app.choose("報告ページを開く: コマ一覧");
  assert.deepEqual(app.work.at(-1), "page:/report/p2/");
  app.choose(LINES.pages.comment);
  const field = app.find("office__field") as Element & { value: string };
  assert.equal(field.value, "「投稿画面」の画面について: ");
});

test("somebody free greets with one of about a hundred everyday words, kept while the conversation is open (10/27)", () => {
  const all = LINES.company.greetings;
  assert.ok(all.length >= 100, String(all.length));
  assert.equal(new Set(all).size, all.length, "no two the same");
  assert.ok(!all.includes("はい、社長。"));
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const first = app.line();
  assert.ok(all.includes(first), first);
  // The view comes again while talking: the words do not change.
  app.show(
    company([
      employee({
        tokens: { runs: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      }),
    ]),
  );
  assert.equal(app.line(), first);
});

test("a reply the owner has not read is marked on the room and beside the menu until it is read", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t3", reply: "明日は会議が二つあります。" }),
      }),
    ]),
  );
  run(app, 0.2);
  const marks = app.find("office__alerts").children;
  assert.deepEqual(
    marks.map((one) => one.textContent),
    ["返事アリ 1"],
  );
  const badge = app.find("office__menubuttonbadge");
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, "1");
  (marks[0] as Element & { click(): void }).click();
  assert.equal(app.line(), "明日は会議が二つあります。");
  assert.ok(app.seen.has("t3"), "reading the reply reads it");
  assert.equal(app.find("office__menubuttonbadge").hidden, true);
  assert.equal(app.find("office__alerts").children.length, 0);
});

test("an approval and an unread reply are both marked, the approval first", () => {
  const app = room();
  const approval = {
    requestId: "req-1",
    employeeId: "e1",
    turnId: "t7",
    category: "command",
    toolName: "Bash",
    command: "npm test",
    cwd: "C:/work/veg",
    changes: [],
    reason: "",
    requestedAt: "2026-10-10T12:00:00.000Z",
    expiresAt: "2026-10-10T12:30:00.000Z",
    fingerprint: "f".repeat(64),
  };
  app.show(
    company([
      employee({
        approval,
        state: "thinking",
        lastTurn: turn({ id: "t3", reply: "できました。" }),
      }),
    ]),
  );
  run(app, 0.2);
  assert.deepEqual(
    app.find("office__alerts").children.map((one) => one.textContent),
    ["承認待ち 1：ソラ「npm test」（veg）", "返事アリ 1"],
  );
});

test("on the PC, a tab not yet allowed to notify asks once with a mark, which comes down once allowed (CO-106)", async () => {
  const app = room({ askNotify: true });
  app.show({ ...company([employee()]), viewer: "pc" });
  run(app, 0.2);
  const marks = () =>
    app.find("office__alerts").children.map((one) => one.textContent);
  assert.deepEqual(marks(), ["通知をこのタブで受け取る"]);
  (
    app.find("office__alerts").children[0] as Element & { click(): void }
  ).click();
  await settle();
  assert.ok(app.signals.includes("notify:granted"));
  assert.match(app.line(), /このタブに戻ります/u);
  assert.deepEqual(marks(), []);

  // Not on a phone, whose notifications already come back to it, nor in
  // the child's room.
  const phone = room({ askNotify: true });
  phone.show({ ...company([employee()]), viewer: "phone" });
  run(phone, 0.2);
  assert.equal(phone.find("office__alerts").children.length, 0);
  const child = room({ askNotify: true });
  child.show({ ...company([employee()]), viewer: "pc", child: true });
  run(child, 0.2);
  assert.equal(child.find("office__alerts").children.length, 0);
});

test("a reply read on another device is not marked here", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurnSeen: true,
        lastTurn: turn({ id: "t3", reply: "できました。" }),
      }),
    ]),
  );
  run(app, 0.2);
  assert.equal(app.find("office__alerts").children.length, 0);
  assert.equal(app.find("office__menubuttonbadge").hidden, true);
});

// ----------------------------------------- everybody's conversation

test("the owner talks to everybody from the menu, and hears who it reached", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "broadcast") ?? -1,
  );
  const field = app.find("office__field") as Element & { value: string };
  field.value = "今週は品質を優先して";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.broadcasts, ["今週は品質を優先して"]);
  assert.match(app.line(), /ソラに伝えました/u);
  assert.match(app.line(), /ミナ（今は働けません。）/u);
});

test("the menu shows everybody's conversation by name", async () => {
  const app = room();
  app.show(company([employee(), employee({ id: "e2", name: "アオイ" })]));
  app.office.pressB();
  app.office.menuPick(
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "log") ??
      -1,
  );
  await settle();
  assert.match(app.line(), /社長 → 全員\n品質を優先して/u);
  assert.match(app.line(), /ソラ → アオイ\n競合を調べて/u);
  assert.match(app.line(), /OpenCEO → ソラ\nアオイの仕事が終わりました/u);
});

test("the menu sets the secretary, and the same screen reaches them", async () => {
  const app = room();
  app.show(company([employee(), employee({ id: "e2", name: "アオイ" })]));
  app.office.pressB();
  const row =
    app.office
      .menuScreen()
      ?.rows.findIndex((one) => one.into?.id === "secretary") ?? -1;
  assert.equal(app.office.menuScreen()?.rows[row]?.label, "秘書を設定する");
  app.office.menuPick(row);
  assert.match(app.line(), /秘書を設定します/u);
  app.choose("アオイ");
  await settle();
  assert.deepEqual(app.work, ["secretary:e2"]);
  assert.match(app.line(), /アオイを秘書にしました/u);

  // Opened again, the screen says who holds the post and talks to them.
  const again = room();
  again.show({
    ...company([employee(), employee({ id: "e2", name: "アオイ" })]),
    secretary: "e2",
  });
  again.office.pressB();
  again.office.menuPick(
    again.office
      .menuScreen()
      ?.rows.findIndex((one) => one.into?.id === "secretary") ?? -1,
  );
  assert.match(again.line(), /いまの秘書: アオイ/u);
  again.choose("アオイに頼む");
  assert.ok(LINES.company.greetings.includes(again.line()), again.line());
});

test("the owner reads the practices and decides a proposal", async () => {
  const app = room();
  app.show({ ...company([employee()]), secretary: "e1", openProposals: 1 });
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "improve") ?? -1,
  );
  await settle();
  assert.match(app.line(), /秘書: ソラ/u);
  assert.match(app.line(), /社長との会話 3／10/u);
  assert.match(app.line(), /\[Q1\] 週に一度、予算を見直す（ソラより）/u);
  assert.match(app.line(), /\[P1\] 頼まれたらカードを作る（ソラ）/u);
  app.choose("Q1 を決める");
  assert.match(app.line(), /理由: API の残りが急に減った/u);
  app.choose(LINES.improve.adopt);
  await settle();
  assert.deepEqual(app.work, ["improve:Q1:adopted"]);
  assert.match(app.line(), /Q1 を採用しました/u);

  const again = room();
  again.show({ ...company([employee()]), secretary: "e1" });
  again.office.pressB();
  again.office.menuPick(
    again.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "improve") ?? -1,
  );
  await settle();
  again.choose(LINES.improve.retrospect);
  await settle();
  assert.deepEqual(again.work, ["retrospect"]);
  assert.match(again.line(), /ソラに振り返りを頼みました/u);
});

test("the ledger shows what is left, what was spent, and each posting", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "ledger") ?? -1,
  );
  await settle();
  assert.match(app.line(), /Claude API\u3000残り \$9\.75／使った分 \$0\.25/u);
  assert.match(app.line(), /はじめの残高 \$10\.00/u);
  assert.match(app.line(), /支払い \$0\.25（run:r1:charge）/u);
});

test("an employee a colleague asked says so, and their answer is not an unread reply", () => {
  const app = room();
  app.show(
    company([
      employee(),
      employee({
        id: "e2",
        name: "アオイ",
        state: "thinking",
        lastTurn: turn({
          id: "t2",
          employeeId: "e2",
          status: "running",
          said: "競合を調べて",
          from: "e1",
        }),
      }),
    ]),
  );
  const aoi = app.office.currentMap().people.find((one) => one.id === "e2");
  assert.ok(aoi);
  app.office.tap(aoi.x, aoi.y);
  assert.match(app.line(), /ソラから頼まれて考えています/u);
});

// ------------------------------------------------------- roles

test("the owner writes somebody's role and chooses their boss", async () => {
  const app = room();
  app.show(
    company([
      employee(),
      employee({
        id: "e2",
        name: "アオイ",
        role: {
          title: "リサーチ担当",
          mission: "調べる。",
          reportsTo: "owner",
        },
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.role);
  assert.equal(app.line(), "（ソラの役割は、まだ決まっていません。）");
  app.choose(LINES.company.roleWrite);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "開発リーダー\n開発を率いる。";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.roles, ["e1:開発リーダー\n開発を率いる。"]);
  assert.equal(app.line(), "ソラの役割を決めました。");

  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.role);
  app.choose(LINES.company.roleBoss);
  app.choose("アオイ（リサーチ担当）");
  await settle();
  assert.deepEqual(app.roles, ["e1:開発リーダー\n開発を率いる。", "e1:e2"]);
});

test("the menu's 組織表 opens the organization table, and the role tree is gone (CO-084)", () => {
  const app = room();
  app.show(
    company([
      employee({
        role: { title: "開発リーダー", mission: "", reportsTo: "owner" },
      }),
    ]),
  );
  app.office.pressB();
  const rows = app.office.menuScreen()?.rows ?? [];
  assert.equal(
    rows.findIndex((row) => row.into?.id === "org"),
    -1,
    "the role tree is not offered",
  );
  const table = rows.findIndex((row) => row.into?.id === "orgTable");
  assert.ok(table >= 0);
  assert.equal(rows[table]?.label, "組織表");
  app.office.menuPick(table);
  assert.equal(app.orgOpened, 1);
});

// ------------------------------------------------------ pairing a phone

test("the child's idle panel exposes no usage, pairing or Mind Atlas status", async () => {
  const app = room();
  app.show({
    ...company([]),
    child: true,
    viewer: "pc",
    health: { atlas: "closed", detail: "owner notebook" },
  });
  await settle();
  assert.equal(app.find("office__usage").hidden, true);
  assert.equal(app.find("office__pairbox").hidden, true);
  assert.equal(app.find("office__health").hidden, true);
  assert.deepEqual(app.pairing, []);
  assert.doesNotMatch(app.hud(), /Mind Atlas/u);
});

test("a pairing response from an earlier view cannot appear in the child's room", async () => {
  const app = room();
  app.show({ ...company([]), viewer: "pc" });
  app.show({ ...company([]), child: true, viewer: "pc" });
  await settle();
  assert.equal(app.find("office__pairbox").hidden, true);
  assert.deepEqual(app.pairing, ["start"]);
});

const menuRow = (app: Room, id: string): number =>
  app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === id) ?? -1;

test("on the PC the phone's QR code waits under the bars; on a phone it does not", async () => {
  const pc = room();
  pc.show({ ...company([]), viewer: "pc" });
  await settle();
  const box = pc.find("office__pairbox") as Element & { hidden: boolean };
  assert.equal(box.hidden, false);
  // The number in its own large figures, beside the QR code (ADR 0114).
  assert.equal(pc.find("office__pindigits").textContent, "482913");
  assert.equal(pc.find("office__pinlabel").textContent, LINES.phone.pinLabel);
  assert.doesNotMatch(pc.find("office__pairtext").textContent, /482913/u);
  assert.deepEqual(pc.pairing, ["start"]);

  const phone = room();
  phone.show({ ...company([]), viewer: "phone" });
  await settle();
  const none = phone.find("office__pairbox") as Element & { hidden: boolean };
  assert.equal(none.hidden, true);
  assert.deepEqual(phone.pairing, []);
});

test("both PC pairing views switch the QR and copy the selected address without the PIN", async () => {
  const copied: string[] = [];
  const app = room({
    twoPlaces: true,
    copyText: async (text) => {
      copied.push(text);
    },
  });
  app.show({ ...company([]), viewer: "pc" });
  await settle();
  const text = () => app.find("office__pairtext").textContent;
  assert.match(text(), /NetBird/u);
  assert.match(text(), /100\.70\.1\.2/u);
  const idleCopy = () =>
    app
      .find("office__pairwords")
      .children.find((one) => one.className === "office__paircopy")!;
  assert.equal(idleCopy().textContent, "URLをコピー");
  idleCopy().click();
  await settle();
  assert.equal(idleCopy().textContent, LINES.reply.copied);
  const toggle = app.find("office__pairswitch");
  assert.equal(toggle.hidden, false);
  assert.match(toggle.textContent, /家の Wi-Fi/u);
  toggle.click();
  assert.match(text(), /192\.168\.1\.23/u);
  assert.match(
    decodeURIComponent(app.find("office__pairqr").getAttribute("src") ?? ""),
    /<svg>lan<\/svg>/u,
  );
  assert.match(text(), /LAN内/u);
  assert.equal(idleCopy().textContent, "URLをコピー");
  idleCopy().click();
  // The menu's screen switches the same way.
  app.office.pressB();
  app.office.menuPick(menuRow(app, "phone"));
  await settle();
  assert.match(app.line(), /192\.168\.1\.23:3443/u);
  const menuCopy = () =>
    app
      .find("office__line")
      .children.find((one) => one.className === "office__paircopy")!;
  menuCopy().click();
  await settle();
  assert.equal(menuCopy().textContent, LINES.reply.copied);
  app.choose(LINES.phone.switchTo.replace("{place}", LINES.phone.placeTunnel));
  await settle();
  assert.match(app.line(), /100\.70\.1\.2:3443/u);
  assert.match(
    decodeURIComponent(app.find("office__picture").getAttribute("src") ?? ""),
    /<svg>tunnel<\/svg>/u,
  );
  assert.equal(menuCopy().textContent, "URLをコピー");
  menuCopy().click();
  assert.deepEqual(copied, [
    "https://100.70.1.2:3443/",
    "https://192.168.1.23:3443/",
    "https://192.168.1.23:3443/",
    "https://100.70.1.2:3443/",
  ]);
});

test("the single pairing address can be copied again after the clipboard fails", async () => {
  const copied: string[] = [];
  const app = room({
    copyText: async (text) => {
      copied.push(text);
      if (copied.length === 1) throw new Error("Clipboard permission denied");
    },
  });
  app.show({ ...company([]), viewer: "pc" });
  await settle();
  assert.equal(app.find("office__pairswitch").hidden, true);
  const button = app.find("office__paircopy");
  button.click();
  await settle();
  assert.equal(button.textContent, LINES.reply.copyFailed);
  button.click();
  await settle();
  assert.equal(button.textContent, LINES.reply.copied);
  assert.deepEqual(copied, [
    "http://192.168.1.23:3000/",
    "http://192.168.1.23:3000/",
  ]);
});

test("the PC offers no copy button when the pairing has no address", async () => {
  const app = room({ noPairingAddress: true });
  app.show({ ...company([]), viewer: "pc" });
  await settle();
  assert.equal(app.find("office__pairbox").hidden, true);
  app.office.pressB();
  app.office.menuPick(menuRow(app, "phone"));
  await settle();
  assert.equal(app.line(), LINES.phone.noAddress);
  assert.equal(app.find("office__picture").hidden, true);
  assert.throws(() => app.find("office__paircopy"));
});

test("the PC's menu shows a number and the address for the phone", async () => {
  const app = room();
  app.show({ ...company([]), viewer: "pc" });
  app.office.pressB();
  const phone = menuRow(app, "phone");
  assert.ok(phone >= 0, "the PC's menu must offer pairing a phone");
  assert.equal(menuRow(app, "pair"), -1);
  app.office.menuPick(phone);
  assert.equal(app.office.menu.open, false);
  await settle();
  assert.deepEqual(app.pairing, ["start"]);
  assert.match(app.line(), /http:\/\/192\.168\.1\.23:3000\//u);
  // The number heads the words, in large figures (ADR 0114).
  const pins = app
    .find("office__line")
    .children.filter((one) => one.className.includes("office__pin"));
  assert.equal(pins.length, 1);
  assert.equal(
    pins[0]?.children.find((one) => one.className.includes("office__pindigits"))
      ?.textContent,
    "482913",
  );

  app.choose(LINES.phone.devices);
  await settle();
  assert.match(app.line(), /iPhone/u);
  app.choose("iPhone（2026-10-10）を取り消す");
  await settle();
  assert.deepEqual(app.pairing, ["start", "revoke:d1"]);
  assert.equal(
    app.line(),
    "iPhoneを取り消しました。その端末は、もう一度つなぐまで使えません。",
  );
});

test("the PC shows the QR code as an image, and only with the number", async () => {
  const app = room();
  app.show({ ...company([]), viewer: "pc" });
  app.office.pressB();
  app.office.menuPick(menuRow(app, "phone"));
  await settle();
  const picture = app.find("office__picture");
  assert.equal(picture.hidden, false);
  assert.match(
    picture.getAttribute("src") ?? "",
    /^data:image\/svg\+xml;charset=utf-8,%3Csvg%20/u,
  );
  assert.equal(picture.getAttribute("alt"), LINES.phone.qrAlt);
  // Anything said next takes the picture away.
  app.choose(LINES.phone.devices);
  assert.equal(picture.hidden, true);
});

test("a phone that came from the QR code pairs without typing", async () => {
  const app = room({ pairCode: "482913" });
  assert.equal(app.line(), LINES.phone.sending);
  await settle();
  assert.deepEqual(app.pairing, ["pair:482913"]);
  assert.equal(app.line(), LINES.phone.paired);
});

test("a QR code that no longer works offers typing the number", async () => {
  const app = room({ pairCode: "111111" });
  await settle();
  assert.match(app.line(), /番号がちがいます/u);
  app.choose(LINES.phone.enter);
  assert.equal(app.find("office__compose").hidden, false);
});

test("a phone's menu does not offer pairing another phone", () => {
  const app = room();
  app.show({ ...company([]), viewer: "phone" });
  app.office.pressB();
  assert.equal(menuRow(app, "phone"), -1);
  assert.equal(menuRow(app, "pair"), -1);
});

test("a phone that is not paired is asked for the PC's number, and sends it", async () => {
  const app = room();
  app.fail("この端末は、まだ社長の端末としてつながっていません。", true);
  assert.equal(app.line(), LINES.phone.ask);

  app.choose(LINES.phone.enter);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "000 000";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.pairing, ["pair:000000"]);
  assert.match(app.line(), /番号がちがいます/u);

  field.value = " 482 913 ";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.pairing, ["pair:000000", "pair:482913"]);
  assert.equal(app.line(), LINES.phone.paired);
});

test("a phone that closed the question finds pairing in the menu", () => {
  const app = room();
  app.fail("not paired", true);
  app.office.pressB(); // closes the question
  app.office.pressB(); // opens the menu
  const pair = menuRow(app, "pair");
  assert.equal(pair, 0, "pairing comes first while it is needed");
  app.office.menuPick(pair);
  assert.equal(app.line(), LINES.phone.ask);
});

test("on a phone the PC says Mind Atlas opens on the PC", () => {
  const app = room();
  app.show({ ...company([]), viewer: "phone" });
  openAtlasFromMenu(app);
  assert.equal(app.line(), LINES.phone.atlasOnPc);
  assert.equal(app.opened, 0);
});

// -------------------------------------------------------------------- hiring

test("calling candidates closes the menu and brings them to the door", () => {
  const app = room();
  app.show(company([]));
  app.office.pressB();
  assert.ok(app.office.menu.open);
  const screen = app.office.menuScreen();
  const hire = screen?.rows.findIndex((row) => row.into?.id === "hire") ?? -1;
  assert.ok(hire >= 0, "the menu must offer hiring");
  app.office.menuPick(hire);
  assert.equal(app.office.menu.open, false);
  const waiting = app.office.currentMap().people;
  assert.equal(waiting.length, WORLD.room.candidates.length);
  assert.equal(new Set(waiting.map((one) => one.name)).size, waiting.length);
  assert.equal(app.line(), LINES.hire.begin);
});

test("nobody is offered a look somebody here already has", () => {
  const app = room();
  // As many as may be employed but one (ADR 0103), each with a look of the
  // stock; the candidates come from the looks left.
  const used = HIRE_LOOKS.slice(0, MAX_EMPLOYEES - 1);
  const free = HIRE_LOOKS.slice(MAX_EMPLOYEES - 1);
  app.show(
    company(
      used.map((look, index) =>
        employee({
          id: `e${String(index)}`,
          name: `社員${String(index)}`,
          look,
        }),
      ),
    ),
  );
  app.office.pressB();
  app.office.menuPick(
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "hire") ??
      -1,
  );
  const waiting = app.office
    .currentMap()
    .people.filter((one) => one.id.startsWith("candidate:"));
  assert.equal(waiting.length, WORLD.room.candidates.length);
  const rows = new Set(waiting.map((one) => one.row));
  for (const look of used) {
    assert.ok(!rows.has(rowOf(look)), look);
  }
  const freeRows = new Set(free.map((look) => rowOf(look)));
  assert.ok([...rows].every((row) => freeRows.has(row)));
});

test("fifty at once is the most: the door says so instead of calling candidates (ADR 0103)", () => {
  const app = room();
  app.show(
    company(
      HIRE_LOOKS.slice(0, MAX_EMPLOYEES).map((look, index) =>
        employee({
          id: `e${String(index)}`,
          name: `社員${String(index)}`,
          look,
        }),
      ),
    ),
  );
  app.office.pressB();
  app.office.menuPick(
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "hire") ??
      -1,
  );
  assert.match(app.line(), /50 人まで/u);
  assert.equal(
    app.office
      .currentMap()
      .people.filter((one) => one.id.startsWith("candidate:")).length,
    0,
  );
});

test("everybody employed, all fifty, has a desk and can be moved (ADR 0103)", () => {
  const app = room();
  app.show(
    company(
      HIRE_LOOKS.slice(0, MAX_EMPLOYEES).map((look, index) =>
        employee({
          id: `e${String(index)}`,
          name: `社員${String(index)}`,
          look,
        }),
      ),
    ),
  );
  run(app, 0.2);
  const desks = app.office
    .currentMap()
    .objects.filter((one) => one.id === "desk");
  assert.equal(desks.length, MAX_EMPLOYEES);
  // Nobody stands where somebody else stands.
  const spots = new Set(
    HIRE_LOOKS.slice(0, MAX_EMPLOYEES).map((_, index) => {
      const at = app.office.spotOf(`e${String(index)}`);
      return `${String(Math.floor(at.x))},${String(Math.floor(at.y))}`;
    }),
  );
  assert.equal(spots.size, MAX_EMPLOYEES);
  // The last one hired has a desk to touch, opening them, and "move the
  // seat" under 管理 (ADR 0149).
  const last = desks.at(-1)!;
  app.office.tap(last.x + 0.5, last.y + 0.5);
  app.choose(LINES.company.manage);
  assert.ok(
    app.choices().some((one) => one.textContent === LINES.objects.moveSeat),
    app
      .choices()
      .map((one) => one.textContent)
      .join(" / "),
  );
});

test("hiring a candidate asks the company, with the agency and tool chosen", async () => {
  const app = room();
  app.show(company([]));
  app.office.pressB();
  const hire =
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "hire") ??
    -1;
  app.office.menuPick(hire);
  app.office.pressB(); // closes the announcement

  const first = app.office.currentMap().people[0];
  assert.ok(first);
  app.office.tap(first.x, first.y);
  app.choose(LINES.hire.take);
  // An agency that allows one tool goes straight to the model, then to how
  // much they may do alone, then to the confirmation (ADR 0079).
  app.choose("Anthropic（月額プラン）");
  await settle();
  assert.match(app.line(), /働くモデルを選んで/u);
  app.choose("Claude Opus 5.5");
  assert.match(app.line(), /許可なしで進めて/u);
  app.choose(LINES.company.accessLevels.trusted);
  assert.match(app.line(), /モデル: Claude Opus 5\.5/u);
  assert.match(app.line(), /承認のしかた: 任せる（フルアクセス）/u);
  app.choose(LINES.hire.yes);
  await settle();
  assert.equal(app.hired[0]?.model, "claude-opus-5-5");
  assert.equal(app.hired[0]?.access, "trusted");

  assert.equal(app.hired.length, 1);
  assert.equal(app.hired[0]?.name, first.name);
  assert.equal(app.hired[0]?.agency, "anthropic-plan");
  assert.equal(app.hired[0]?.tool, "claude-code");
  assert.match(app.hired[0]?.look ?? "", /^look-\d{5}$/u);
  // The candidates go home and the new employee takes a desk.
  assert.deepEqual(
    app.office.currentMap().people.map((one) => one.id),
    ["e2"],
  );
});

test("hiring is refused in words while the server has not answered", () => {
  const app = room();
  app.office.pressB();
  const hire =
    app.office.menuScreen()?.rows.findIndex((row) => row.into?.id === "hire") ??
    -1;
  app.office.menuPick(hire);
  assert.equal(app.line(), LINES.hire.offline);
  assert.equal(app.office.currentMap().people.length, 0);
});

// ------------------------------------------------------------------- talking

test("talking to an employee sends what the owner wrote to the company", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  assert.ok(LINES.company.greetings.includes(app.line()), app.line());
  // Touching somebody starts the conversation: the box is already open.
  const compose = app.find("office__compose");
  assert.equal(compose.hidden, false);
  assert.ok(
    !app.choices().some((one) => one.textContent === LINES.ui.close),
    "ending is a tap elsewhere, not a button",
  );
  const field = app.find("office__field") as Element & { value: string };
  field.value = "  明日の予定を教えて  ";
  app.find("office__send").click();
  await settle();

  assert.deepEqual(app.said, [
    { employeeId: "e1", text: "明日の予定を教えて" },
  ]);
  assert.equal(compose.hidden, true);
  assert.match(app.line(), /ソラに伝えました/);
});

test("images picked with the button or dragged in go with the words (CO-067)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const attach = app.find("office__attach");
  assert.equal(attach.hidden, false);
  const picker = app.find("office__picker") as Element & {
    files?: unknown;
  };
  // The button opens the phone's photos or the PC's files.
  picker.files = [{ type: "image/jpeg", size: 1000 }];
  picker.dispatch("change");
  await settle();
  // On a PC, dragging onto the window.
  let prevented = false;
  app.find("office").dispatch("drop", {
    dataTransfer: { files: [{ type: "image/png", size: 2000 }] },
    preventDefault: () => {
      prevented = true;
    },
  });
  await settle();
  assert.equal(prevented, true);
  assert.deepEqual(app.attachedFiles, ["image/jpeg", "image/png"]);
  const attached = app.find("office__attached");
  assert.equal(attached.hidden, false);
  assert.match(attached.textContent, /2枚/u);

  // An image alone may be sent; the words carry the names.
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.said, [
    { employeeId: "e1", text: "", images: ["img-1.png", "img-2.png"] },
  ]);
});

test("what is not an image, too large, or too many is refused before sending (CO-067)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const picker = app.find("office__picker") as Element & {
    files?: unknown;
  };
  picker.files = [{ type: "image/svg+xml", size: 10 }];
  picker.dispatch("change");
  assert.equal(app.line(), LINES.company.attachNotImage);
  picker.files = [{ type: "image/png", size: 8 * 1024 * 1024 + 1 }];
  picker.dispatch("change");
  assert.equal(app.line(), LINES.company.attachTooLarge);
  picker.files = Array.from({ length: 5 }, () => ({
    type: "image/png",
    size: 1,
  }));
  picker.dispatch("change");
  assert.match(app.line(), /4枚まで/u);
  await settle();
  assert.deepEqual(app.attachedFiles, []);
  // Nothing written and nothing attached: nothing is sent.
  app.find("office__send").click();
  assert.equal(app.said.length, 0);
});

test("an unread report stays called and shown with a colleague's talks after it (ADR 0104)", () => {
  const app = room();
  app.show(company([employee()]));
  const report = turn({
    id: "t-report",
    status: "completed",
    reply: "マンホール記事はまだ公開できていません（0本）",
  });
  const later = (id: string) =>
    turn({
      id,
      status: "completed",
      reply: "私が出すので待っていて",
      from: "e2",
    });
  app.show(company([employee({ lastTurn: later("t-c1"), ownerTurn: report })]));
  app.show(company([employee({ lastTurn: later("t-c2"), ownerTurn: report })]));
  // Called once, for the report, not the colleague's talks.
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("notify:")),
    [
      `notify:${LINES.notify.replyMark}${LINES.notify.replied.replace("{name}", "ソラ")}`,
    ],
  );
  assert.match(
    app.find("office__alerts").children[0]?.textContent ?? "",
    /返事アリ 1/u,
  );
  // At the desk: the report itself, not a greeting.
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /まだ公開できていません/u);
  // Read: shown again as the last reply, still not a greeting.
  closeTalk(app);
  app.show(
    company([
      employee({
        lastTurn: later("t-c2"),
        ownerTurn: report,
        ownerTurnSeen: true,
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), new RegExp(LINES.company.lastReply, "u"));
  assert.match(app.line(), /まだ公開できていません/u);
});

test("a finished talk with work still open says what it waits for, not a greeting (ADR 0104)", () => {
  const app = room();
  app.show(
    company([
      employee({
        pending: [
          {
            kind: "colleague",
            who: "ツムギ",
            what: "マンホール記事を公開する",
          },
          {
            kind: "schedule",
            at: "2026-10-30T00:31:36.000Z",
            what: "再起動の確認",
          },
          {
            kind: "waiting",
            what: "OpenCEO の再起動",
            ownerAction: true,
            nextCheck: "",
            at: "2026-10-30T00:00:00.000Z",
          },
        ],
      }),
    ]),
  );
  run(app, 0.2);
  // Over the head even while idle: something is open, and the owner must act.
  assert.ok(
    labelOf(app).includes(`ソラ\n${LINES.company.status.needsOwner}`),
    labelOf(app).join(" / "),
  );
  app.office.tap(DESK.x, DESK.y);
  const line = app.line();
  assert.ok(!LINES.company.greetings.includes(line), line);
  assert.match(line, /ツムギが作業中（マンホール記事を公開する）/u);
  assert.match(line, /に予約（再起動の確認）/u);
  assert.match(line, /社長にお願い: OpenCEO の再起動/u);
});

test("a wait possibly out of date is shown as an old note, and says neither 社長の操作待ち nor anything over the head (CO-108)", () => {
  const app = room();
  app.show(
    company([
      employee({
        pending: [
          {
            kind: "waiting",
            what: "再起動後の実測",
            ownerAction: true,
            nextCheck: "",
            at: "2026-11-07T11:33:00.000Z",
            stale: "later",
          },
        ],
      }),
    ]),
  );
  run(app, 0.2);
  assert.ok(
    labelOf(app).includes(`ソラ\n${LINES.company.status.idle}`),
    labelOf(app).join(" / "),
  );
  app.office.tap(DESK.x, DESK.y);
  const line = app.line();
  assert.match(
    line,
    /に書いた待ちメモ（.*もう終わっているかもしれません）: 再起動後の実測/u,
  );
  assert.doesNotMatch(line, /社長にお願い/u);
});

test("an empty message is not sent", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.find("office__send").click();
  assert.equal(app.said.length, 0);
});

test("leaving a conversation keeps what was being written for next time", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "あとで続きを";
  // A tap on bare floor ends it, even while writing.
  app.office.tap(DESK.x + 4, DESK.y + 4);
  assert.equal(app.find("office__compose").hidden, true);
  assert.equal(app.office.menu.open, false);
  app.office.tap(DESK.x, DESK.y);
  assert.equal(field.value, "あとで続きを");
});

test("a reply the owner has not read is what the employee says first", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t1", reply: "明日は会議が二つあります。" }),
      }),
    ]),
  );
  const [sora] = app.office.currentMap().people;
  assert.ok(sora);
  app.office.tap(DESK.x, DESK.y);
  assert.equal(app.line(), "明日は会議が二つあります。");
  assert.ok(app.seen.has("t1"), "reading a reply marks it read");
  app.office.pressB();
  app.office.tap(DESK.x, DESK.y);
  // Read, but there again for a second look (ADR 0085).
  assert.equal(
    app.line(),
    `${LINES.company.lastReply}\n\n明日は会議が二つあります。`,
  );
});

test("a reply arriving while the owner waits replaces the waiting line", () => {
  const app = room();
  app.show(
    company([
      employee({
        state: "thinking",
        lastTurn: turn({ id: "t2", status: "running", reply: "" }),
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /ソラは考えています/);
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t2",
          status: "completed",
          reply: "できました。",
        }),
      }),
    ]),
  );
  assert.equal(app.line(), "できました。");
});

test("somebody who cannot work says why, and cannot be spoken to", () => {
  const app = room();
  app.show(
    company([
      employee({
        reachable: false,
        reason: "Mind Atlas のブリッジに届きません。",
        state: "unavailable",
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /Mind Atlas のブリッジに届きません/);
  assert.equal(app.find("office__compose").hidden, true);
});

test("the history is read from the employee's memory", async () => {
  const app = room({
    memory: {
      employeeId: "e1",
      total: 2,
      entries: [
        { at: "2026-10-04T00:00:00.000Z", kind: "owner", text: "おはよう" },
        {
          at: "2026-10-04T00:00:01.000Z",
          kind: "self",
          text: "おはようございます",
        },
      ],
    },
  });
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.sheet);
  app.choose(LINES.company.history);
  await settle();
  assert.equal(app.line(), "社長: おはよう\n\nソラ: おはようございます");
});

// ------------------------------------------------------- where they go (CO-004)

/** A delivered step, as the company server hands it on. */
function step(
  payload: Partial<{
    activity: string;
    tool: string | null;
    server: string | null;
    path: string | null;
    thought: string | null;
  }>,
  id = "company:run-0001-aaaa:1",
  eventType = "agent.stepped",
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    eventId: id,
    eventType,
    aggregateType: "run",
    aggregateId: "run-0001-aaaa",
    sequence: 1,
    occurredAt: "2026-10-05T00:00:00.000Z",
    recordedAt: "2026-10-05T00:00:00.000Z",
    correlationId: "company-turn:t1",
    causationId: "company-event:run-0001-aaaa:1",
    traceId: "0123456789abcdef0123456789abcdef",
    source: "agent-runtime",
    employmentId: "e1-employee",
    visibility: "user",
    payload: {
      activity: "reading",
      tool: null,
      server: null,
      path: null,
      thought: null,
      ...payload,
    },
  };
}

/** Runs the frame loop for `seconds` of office time. */
function run(app: Room, seconds: number, from = { now: 0 }): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) {
    from.now += 50;
    app.office.frame(from.now);
  }
}

const place = (id: string) => {
  const places = WORLD.room.places;
  const all = [
    ...places.shelves,
    places.terminal,
    places.web,
    ...places.mcp,
    places.toolbox,
  ];
  const found = all.find((one) => one.id === id);
  assert.ok(found, `no place ${id}`);
  return found;
};

const labelOf = (app: Room, kind = ""): string[] =>
  app
    .find("office__labels")
    .children.filter(
      (one) =>
        !one.hidden &&
        (kind === ""
          ? !one.className.split(" ").includes("thing")
          : one.className.split(" ").includes(kind)),
    )
    .map((one) => one.textContent);

test("an employee reading walks to the shelf for that path, and back when the run ends", () => {
  const app = room();
  const clock = { now: 0 };
  const home = WORLD.room.spots[0];
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step({ activity: "reading", tool: "Read", path: "CLAUDE.md" }),
      }),
    ]),
  );
  run(app, 8, clock);
  const shelf = place("shelf-brief");
  assert.deepEqual(app.office.spotOf("e1"), {
    x: shelf.x,
    y: shelf.y,
    face: "left",
  });
  const spoken = app
    .find("office__labels")
    .children.map((one) => one.getAttribute("aria-label") ?? "");
  assert.ok(
    spoken.some((one) => one.includes("社員の資料の棚で読んでいる")),
    spoken.join(" / "),
  );
  assert.deepEqual(
    labelOf(app),
    [`ソラ\n${LINES.company.status.working}`],
    "the label is the name and a word for what they are up to",
  );

  app.show(company([employee({ state: "idle", doing: null })]));
  run(app, 8, clock);
  assert.equal(app.office.spotOf("e1").x, home?.x);
  assert.equal(app.office.spotOf("e1").y, home?.y);
});

test("an employee talking to a colleague walks to the colleague's desk, and back when it ends (10/27)", () => {
  const app = room();
  const clock = { now: 0 };
  const talking = (over: Partial<EmployeeView>) =>
    employee({ state: "thinking", ...over });
  const show = (aoiTurn: Partial<TurnView> | null) =>
    app.show(
      company([
        talking({
          lastTurn: turn({ id: "t1", status: "running", reply: "" }),
        }),
        talking({
          id: "e2",
          name: "アオイ",
          ...(aoiTurn
            ? { lastTurn: turn({ id: "t2", employeeId: "e2", ...aoiTurn }) }
            : {}),
        }),
      ]),
    );
  show(null);
  run(app, 1, clock);
  const home = app.office.spotOf("e1");
  const desk = app.office.spotOf("e2");

  // アオイ answers ソラ: ソラ goes over and stands beside アオイ's desk.
  show({ status: "running", reply: "", from: "e1" });
  run(app, 8, clock);
  const there = app.office.spotOf("e1");
  assert.ok(
    Math.abs(there.x - desk.x) <= 1.01 && Math.abs(there.y - desk.y) <= 1.01,
    `beside アオイ: ${JSON.stringify(there)} / ${JSON.stringify(desk)}`,
  );
  assert.ok(
    Math.hypot(there.x - home.x, there.y - home.y) > 1,
    "and not at her own place",
  );

  // Work ソラ assigned to アオイ is no visit: nobody is being talked to.
  show({ status: "running", reply: "", from: "e1", projectId: "p1" });
  run(app, 8, clock);
  assert.deepEqual(
    { x: app.office.spotOf("e1").x, y: app.office.spotOf("e1").y },
    { x: home.x, y: home.y },
  );

  // The conversation over: back to her own place.
  show({ status: "running", reply: "", from: "e1" });
  run(app, 8, clock);
  show({ status: "completed", reply: "わかりました。", from: "e1" });
  run(app, 8, clock);
  assert.deepEqual(
    { x: app.office.spotOf("e1").x, y: app.office.spotOf("e1").y },
    { x: home.x, y: home.y },
  );
});

test("each kind of step has its own place, and anything unknown goes to the toolbox", () => {
  const cases: [Record<string, unknown>, string][] = [
    [step({ activity: "running_command" }), "terminal"],
    [step({ activity: "browsing_web", tool: "WebSearch" }), "web"],
    [
      step({ activity: "using_mcp", tool: "mcp__slack__x", server: "slack" }),
      "chat",
    ],
    [
      step({ activity: "using_mcp", tool: "drive.list", server: "drive" }),
      "cloud",
    ],
    [
      step({ activity: "using_mcp", tool: "mcp__zz__x", server: "zz" }),
      "toolbox",
    ],
    [step({ activity: "using_tool", tool: "lighthouse_audit" }), "toolbox"],
    [step({}, "company:run-0001-aaaa:9", "agent.teleported"), "toolbox"],
    // Before ADR 0055 the server sent the same step as `agent.observed`.
    [
      step(
        { activity: "running_command", tool: "Bash" },
        "company:run-0001-aaaa:10",
        "agent.observed",
      ),
      "terminal",
    ],
    [
      { eventType: "agent.observed", payload: { activity: "flying" } },
      "toolbox",
    ],
  ];
  for (const [doing, id] of cases) {
    const app = room();
    app.show(company([employee({ state: "thinking", doing })]));
    run(app, 8);
    const target = place(id);
    const at = app.office.spotOf("e1");
    assert.deepEqual(
      [at.x, at.y],
      [target.x, target.y],
      `${JSON.stringify(doing).slice(0, 80)} → ${id}`,
    );
  }
});

test("a thought shows briefly over the head and goes, while the employee stays at their spot", () => {
  const app = room();
  const clock = { now: 0 };
  const home = WORLD.room.spots[0];
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step({ activity: "thinking", thought: "返事をまとめる" }),
      }),
    ]),
  );
  run(app, 1, clock);
  assert.deepEqual(labelOf(app, "bubble"), ["返事をまとめる"]);
  assert.equal(app.office.spotOf("e1").x, home?.x);
  run(app, 4, clock);
  assert.deepEqual(
    labelOf(app, "bubble"),
    [],
    "the bubble goes after a few seconds",
  );

  // The next thought is a new event, and shows again.
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step(
          { activity: "thinking", thought: "もう一度考える" },
          "company:run-0001-aaaa:2",
        ),
      }),
    ]),
  );
  run(app, 0.5, clock);
  assert.deepEqual(labelOf(app, "bubble"), ["もう一度考える"]);
});

test("a step is ignored once the employee is no longer working", () => {
  const app = room();
  app.show(
    company([
      employee({
        state: "idle",
        doing: step({ activity: "running_command" }),
      }),
    ]),
  );
  run(app, 8);
  const home = WORLD.room.spots[0];
  assert.deepEqual(
    [app.office.spotOf("e1").x, app.office.spotOf("e1").y],
    [home?.x, home?.y],
  );
});

test("the owner can walk up to a place and be told what it is for", () => {
  const app = room();
  app.show(company([]));
  const shelf = place("shelf-docs");
  app.office.tap(shelf.x - 1, shelf.y);
  assert.equal(app.line(), LINES.objects.places["shelf-docs"]);
});

// ---------------------------------------------- the handheld layout (CO-006)

test("the room is on top and what is said is under it, with nothing to walk", () => {
  const app = room();
  const root = app.find("office");
  assert.deepEqual(
    root.children.map((one) => one.className.split(" ")[0]),
    // What is left to use sits between the room and the conversation (CO-016).
    ["office__stage", "office__deck", "office__panel", "office__mirror"],
  );
  // What is left to use and the conversation share one space (ADR 0073).
  assert.deepEqual(
    app.find("office__deck").children.map((one) => one.className.split(" ")[0]),
    ["office__idle", "office__dialogue"],
  );
  const inStage = new Set(app.find("office__stage").descendants());
  assert.ok(!inStage.has(app.find("office__dialogue")));
  assert.ok(inStage.has(app.find("office__menubutton")));
  assert.equal(
    root.descendants().some((one) => one.className.includes("office__touch")),
    false,
  );
});

test("what is left to use is always shown, and explained when tapped", () => {
  const app = room();
  app.show({
    ...company([]),
    usage: {
      fetchedAt: "2026-10-10T12:00:00.000Z",
      items: [
        {
          id: "openai-rate-primary",
          label: "Codex 5h",
          kind: "window",
          percentLeft: 5,
          value: "5%",
          resetAt: "2026-10-10T12:09:07.000Z",
          estimated: false,
          note: "Codex が知らせた残り。",
        },
        {
          id: "claude-plan-five-hour",
          label: "Claude 5h",
          kind: "window",
          percentLeft: null,
          value: "?",
          resetAt: "",
          estimated: false,
          note: "まだ知らされていません。",
        },
        {
          id: "anthropic-api",
          label: "Claude API",
          kind: "money",
          percentLeft: 75,
          value: "$37.50",
          resetAt: "",
          estimated: true,
          note: "推定。",
        },
      ],
      employees: [
        {
          employeeId: "kai",
          name: "カイ",
          agency: "Anthropic（月額プラン）",
          turns: 62,
          inputTokens: 570_000_000,
          outputTokens: 3_800_000,
          spentMicroUsd: null,
        },
        {
          employeeId: "nao",
          name: "ナオ",
          agency: "Anthropic（API）",
          turns: 3,
          inputTokens: 920,
          outputTokens: 40,
          spentMicroUsd: 493_455,
        },
      ],
      employeesSince: "2026-10-03T12:00:00.000Z",
    },
  });
  const strip = app.find("office__usage");
  assert.equal(strip.hidden, false);
  const text = strip
    .descendants()
    .map((one) => one.textContent)
    .join(" ");
  assert.match(text, /Codex 5h/u);
  assert.match(text, /約\$37\.50/u);
  assert.ok(strip.children[0]?.className.includes("office__chip--low"));
  assert.ok(strip.children[1]?.className.includes("office__chip--unknown"));

  strip.click();
  assert.match(app.line(), /Codex 5h：5%（10\/10 \d\d:09 に戻る）/u);
  assert.match(app.line(), /Claude API：\$37\.50/u);
  // Who used it, on the same screen (ADR 0161).
  assert.match(app.line(), /社員ごと（この7日）/u);
  assert.match(
    app.line(),
    /・カイ（Anthropic（月額プラン））：62回・入力 5\.7億・出力 380万\n/u,
  );
  assert.match(
    app.line(),
    /・ナオ（Anthropic（API））：3回・入力 920・出力 40・API の実費 \$0\.49/u,
  );
  assert.ok(
    app
      .choices()
      .some((one) => one.textContent.endsWith(LINES.usage.budgetAnthropic)),
  );
});

test("the door calls candidates and sends them home", () => {
  const app = room();
  app.show(company([]));
  app.office.tap(9.5, 19.5);
  assert.equal(app.line(), LINES.objects.door.ask);
  app.choose(LINES.objects.door.call);
  assert.equal(
    app.office.currentMap().people.length,
    WORLD.room.candidates.length,
  );
  app.office.tap(9.5, 19.5);
  assert.equal(app.line(), LINES.objects.door.waiting);
  app.choose(LINES.hire.dismiss);
  assert.equal(app.office.currentMap().people.length, 0);
});

test("touching an employee who walked to a shelf finds them at the shelf", () => {
  const app = room();
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step({ activity: "reading", tool: "Read", path: "CLAUDE.md" }),
      }),
    ]),
  );
  run(app, 8);
  const shelf = place("shelf-brief");
  const home = WORLD.room.spots[0];
  assert.ok(home);
  app.office.tap(home.x, home.y);
  assert.equal(app.line(), LINES.ui.idleCompany, "nobody is at the desk");
  app.office.tap(shelf.x, shelf.y);
  assert.match(app.find("office__speaker").textContent, /ソラ/u);
});

test("the room carries a mark while it shows a recording, and none while live", () => {
  const app = room();
  const mark = app.find("office__roomstatus");
  assert.equal(mark.hidden, false, "shown while connecting");
  assert.equal(mark.textContent, LINES.menu.link.short.connecting);

  app.show(company([employee()], "recorded"));
  assert.equal(mark.hidden, false);
  assert.equal(mark.textContent, LINES.menu.link.short.recorded);

  app.show(company([employee()], "live"));
  assert.equal(mark.hidden, true, "a working live room needs no mark");

  // Cut off: not a small mark but the big warning (ADR 0078).
  app.fail("届きません");
  assert.equal(mark.hidden, true);
  assert.equal(app.find("office__health").hidden, false);
  assert.equal(
    app.find("office__healthtext").textContent,
    LINES.health.offline,
  );
});

test("steps that came between two reads are each shown in turn", () => {
  const app = room();
  const clock = { now: 0 };
  const read = step(
    { activity: "reading", tool: "Read", path: "CLAUDE.md" },
    "company:run-0001-aaaa:1",
  );
  const command = step(
    { activity: "running_command" },
    "company:run-0001-aaaa:2",
  );
  const web = step(
    { activity: "browsing_web", tool: "WebSearch" },
    "company:run-0001-aaaa:3",
  );
  // One read of the company sees all three at once.
  app.show(
    company([
      employee({
        state: "thinking",
        doing: web,
        recentSteps: [read, command, web],
      }),
    ]),
  );
  const visited: string[] = [];
  for (let second = 0; second < 20; second += 0.25) {
    run(app, 0.25, clock);
    const at = app.office.spotOf("e1");
    for (const id of ["shelf-brief", "terminal", "web"]) {
      const target = place(id);
      if (at.x === target.x && at.y === target.y && visited.at(-1) !== id) {
        visited.push(id);
      }
    }
  }
  assert.deepEqual(visited, ["shelf-brief", "terminal", "web"]);
});

test("a busy employee says what their run is doing when spoken to", () => {
  const app = room();
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step({ activity: "running_command" }),
        recentSteps: [step({ activity: "running_command" })],
        lastTurn: turn({ status: "running", reply: "" }),
      }),
    ]),
  );
  run(app, 1);
  const at = app.office.spotOf("e1");
  app.office.tap(at.x, at.y);
  assert.match(app.line(), /いま：端末でコマンドを実行中/u);
});

test("words sent by mistake are one press from stopped, and come back to the box (ADR 0114)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "途中まで書いた";
  app.find("office__send").click();
  await settle();
  assert.match(app.line(), /ソラに伝えました/u);
  // Right after sending, stopping is the first button.
  assert.equal(app.choices()[0]?.textContent, LINES.company.stop);
  app.choose(LINES.company.stop);
  await settle();
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("stop:")),
    ["stop:e1"],
  );
  assert.match(app.line(), /ソラを止めました/u);
  // What was sent is back in the box, to finish and send again.
  assert.equal(app.find("office__compose").hidden, false);
  assert.equal(field.value, "途中まで書いた");
  assert.ok(
    !app.choices().some((one) => one.textContent === LINES.company.stop),
  );
});

test("somebody busy shows the stop button first; somebody free does not (ADR 0114)", () => {
  const app = room();
  app.show(
    company([
      employee({
        state: "thinking",
        lastTurn: turn({ status: "running", reply: "" }),
      }),
    ]),
  );
  run(app, 1);
  const at = app.office.spotOf("e1");
  app.office.tap(at.x, at.y);
  assert.equal(app.choices()[0]?.textContent, LINES.company.stop);

  const free = room();
  free.show(company([employee()]));
  free.office.tap(DESK.x, DESK.y);
  assert.ok(
    !free.choices().some((one) => one.textContent === LINES.company.stop),
  );
});

// ------------------------------------------- the owner's list (ADR 0078)

const press = (app: Room, key: Record<string, unknown>) => {
  let prevented = false;
  app.find("office__field").dispatch("keydown", {
    key: "Enter",
    ...key,
    preventDefault: () => {
      prevented = true;
    },
  });
  return prevented;
};

test("Enter sends what is written; Shift+Enter and a kanji being chosen do not", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  assert.ok(app.find("office__send").classList.contains("office__send--enter"));
  field.value = "やあ";
  assert.equal(press(app, { isComposing: true }), false);
  assert.equal(press(app, { keyCode: 229 }), false);
  assert.equal(press(app, { shiftKey: true }), false);
  assert.deepEqual(app.said, []);
  assert.equal(press(app, {}), true);
  await settle();
  assert.deepEqual(app.said, [{ employeeId: "e1", text: "やあ" }]);
});

test("the conversation has one button for the owner's settings", () => {
  const app = room();
  app.show({ ...company([employee()]), projects: [PROJECT] });
  app.office.tap(DESK.x, DESK.y);
  assert.deepEqual(
    app.choices().map((one) => one.textContent.replace(/^\S*\s/u, "")),
    [LINES.company.manage],
  );
  app.choose(LINES.company.manage);
  const labels = app.choices().map((one) => one.textContent);
  for (const label of [
    LINES.company.history,
    LINES.work.ask,
    LINES.company.role,
    LINES.company.rename,
    LINES.company.access,
    LINES.company.sheet,
  ]) {
    assert.ok(
      labels.some((one) => one.endsWith(label)),
      `${label} in ${labels.join(" / ")}`,
    );
  }
  // What asking for work is for, said where it is asked.
  app.choose(LINES.work.ask);
  assert.match(app.line(), /ファイルは読むだけ/u);
});

test("the owner renames somebody and sets how much they may do alone", async () => {
  const app = room();
  app.show(company([employee({ access: "standard" })]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.rename);
  const field = app.find("office__field") as Element & { value: string };
  assert.equal(field.value, "ソラ");
  field.value = "ソラリス";
  assert.equal(press(app, {}), true);
  await settle();
  assert.deepEqual(app.work, ["rename:e1:ソラリス"]);
  assert.match(app.line(), /ソラは、これからソラリスです/u);

  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.access);
  assert.match(app.line(), /いま: 標準/u);
  app.choose(LINES.company.accessLevels.careful);
  await settle();
  assert.deepEqual(app.work.at(-1), "access:e1:careful");
  assert.match(
    app.line(),
    new RegExp(
      `「${LINES.company.accessLevels.careful.replace(/[（）]/gu, ".")}」にしました`,
      "u",
    ),
  );
});

test("somebody busy can be written to; the words wait and the owner is told", async () => {
  const app = room({ queued: true });
  app.show(
    company([
      employee({
        state: "thinking",
        lastTurn: turn({ id: "t2", status: "running", reply: "" }),
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  const compose = app.find("office__compose") as Element & { hidden: boolean };
  assert.equal(compose.hidden, false);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "終わったらこれも";
  press(app, {});
  await settle();
  assert.deepEqual(app.said, [{ employeeId: "e1", text: "終わったらこれも" }]);
  assert.match(app.line(), /預かったので/u);
});

test("what is being typed survives a refresh and a failure", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "書きかけ";
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t3", status: "completed", reply: "前の返事" }),
      }),
    ]),
  );
  assert.equal(field.value, "書きかけ");
});

test("each employee shows what they are up to, and the model they run on", () => {
  const app = room();
  app.show(
    company([
      employee({ modelInUse: "claude-sonnet-4-6" }),
      employee({
        id: "e2",
        name: "アオイ",
        state: "thinking",
        lastTurn: turn({ id: "t5", employeeId: "e2", status: "running" }),
      }),
    ]),
  );
  run(app, 0.2);
  const labels = labelOf(app);
  // Idle: nothing over the head (ADR 0080), but the name, model and effort
  // under the feet, always (ADR 0103).
  assert.ok(!labels.some((one) => one.startsWith("ソラ")), labels.join(" / "));
  assert.ok(
    labelOf(app, "feet").includes(
      `ソラ\nsonnet-4-6・${LINES.company.effortDefault}`,
    ),
    labelOf(app, "feet").join(" / "),
  );
  // Touched: the name and the word over the head.
  app.office.tap(DESK.x, DESK.y);
  run(app, 0.1);
  assert.ok(
    labelOf(app).includes(`ソラ\n${LINES.company.status.idle}`),
    labelOf(app).join(" / "),
  );
  assert.match(app.find("office__speaker").textContent, /sonnet-4-6/u);
  assert.ok(
    labels.some((one) =>
      one.startsWith(`アオイ\n${LINES.company.status.working}`),
    ),
    labels.join(" / "),
  );
});

test("somebody asleep shows only when they wake; touched, their name too", () => {
  const app = room();
  const until = new Date(Date.now() + 90 * 60_000).toISOString();
  app.show(company([employee({ resting: { until } })]));
  run(app, 5);
  assert.ok(
    labelOf(app).every((one) => /^\d.*に起きる$/u.test(one)),
    labelOf(app).join(" / "),
  );
  assert.deepEqual(labelOf(app, "bubble"), []);
  const spot = app.office.spotOf("e1");
  app.office.tap(spot.x, spot.y);
  run(app, 0.1);
  assert.ok(
    labelOf(app).some((one) => /^ソラ\n.*に起きる$/u.test(one)),
    labelOf(app).join(" / "),
  );
});

test("what Mind Atlas says is a big warning with nothing for the owner to choose (ADR 0096)", () => {
  const app = room();
  app.show({
    ...company([employee()]),
    health: {
      atlas: "stale",
      detail: "Mind Atlas のタブが、最新のノートをまだ読み込めていません。",
    },
  });
  const banner = app.find("office__health") as Element & { hidden: boolean };
  assert.equal(banner.hidden, false);
  assert.match(
    app.find("office__healthtext").textContent,
    /まだ読み込めていません/u,
  );
  assert.ok(
    !banner.descendants().some((one) => one.tagName === "BUTTON"),
    "no button to press",
  );

  app.show({
    ...company([employee()]),
    health: { atlas: "closed", detail: "" },
  });
  assert.equal(banner.hidden, false);
  assert.equal(
    app.find("office__healthtext").textContent,
    LINES.health.atlasClosed,
  );
});

test("the owner turns the automatic retrospective off from its screen", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "improve") ?? -1,
  );
  await settle();
  assert.match(app.line(), /自動の振り返り: する/u);
  app.choose(LINES.improve.turnOff);
  await settle();
  assert.deepEqual(app.work.at(-1), "auto:false");
});

test("everybody has a desk with a PC in front of their seat, and the middle one is the owner's", () => {
  const app = room();
  app.show(company([employee()]));
  run(app, 0.2);
  const desk = app.office.currentMap().objects.find((one) => one.id === "desk");
  assert.ok(desk);
  // Beside the seat, toward the middle of the room (ADR 0080).
  assert.deepEqual(
    { x: desk.x, y: desk.y },
    { x: Math.floor(DESK.x) + 1, y: Math.floor(DESK.y) },
  );
  assert.equal(app.office.currentMap().rows[desk.y]?.[desk.x], "E");
  // The desk opens whoever sits at it (ADR 0149).
  app.office.tap(desk.x + 0.5, desk.y + 0.5);
  assert.match(app.find("office__speaker").textContent, /^ソラ/u);
  // Furniture says what it is when touched, not on the room; only the
  // words under somebody's feet stay (ADR 0103), and they take no touch.
  closeTalk(app);
  run(app, 0.1);
  assert.deepEqual(
    labelOf(app, "thing").filter((one) => !one.startsWith("ソラ\n")),
    [],
  );
  const feet = app
    .find("office__labels")
    .children.find((one) => one.className.split(" ").includes("feet"));
  assert.ok(feet && !feet.className.split(" ").includes("tap"));
});

test("using Mind Atlas, somebody works at their own desk, not the owner's PC", () => {
  const app = room();
  const clock = { now: 0 };
  app.show(company([employee()]));
  run(app, 1, clock);
  const home = app.office.spotOf("e1");
  app.show(
    company([
      employee({
        state: "thinking",
        doing: step({
          activity: "using_mcp",
          tool: "mcp__mind_atlas__add_node",
          server: "mind_atlas",
        }),
      }),
    ]),
  );
  run(app, 8, clock);
  assert.deepEqual(
    { x: app.office.spotOf("e1").x, y: app.office.spotOf("e1").y },
    { x: home.x, y: home.y },
  );
});

test("the owner moves a shelf; it stays there and people read at it there", async () => {
  const app = room();
  const clock = { now: 0 };
  app.show(company([employee()]));
  const shelf = place("shelf-brief");
  app.office.tap(shelf.x - 1, shelf.y);
  app.choose(LINES.objects.move);
  // A seat is refused.
  app.office.tap(DESK.x, DESK.y);
  assert.equal(app.line(), LINES.objects.moveBad);
  // Free floor in the corner, with the tile to its right free.
  app.office.tap(3.5, 12.5);
  await settle();
  assert.deepEqual(app.work, ["move:shelf-brief:3:12"]);
  assert.match(app.line(), /動かしました/u);
  const moved = app.office
    .currentMap()
    .objects.find((one) => one.id === "shelf-brief");
  assert.deepEqual({ x: moved?.x, y: moved?.y }, { x: 3, y: 12 });
  assert.equal(app.office.currentMap().rows[12]?.[3], "B");
  assert.equal(app.office.currentMap().rows[4]?.[1], ".");

  // Reading the brief now walks to where the shelf is.
  app.show({
    ...company([
      employee({
        state: "thinking",
        doing: step({ activity: "reading", tool: "Read", path: "CLAUDE.md" }),
      }),
    ]),
    layout: { "shelf-brief": { x: 3, y: 12 } },
  });
  run(app, 10, clock);
  assert.deepEqual(app.office.spotOf("e1"), {
    x: shelf.x + 2,
    y: shelf.y + 8,
    face: "left",
  });
});

test("a bed the owner moved is where somebody asleep lies", () => {
  const app = room();
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  app.show({
    ...company([employee({ resting: { until } })]),
    layout: { "bed#1": { x: 4, y: 17 } },
  });
  run(app, 8);
  assert.deepEqual(
    { x: app.office.spotOf("e1").x, y: app.office.spotOf("e1").y },
    { x: 4.5, y: 17.5 },
  );
});

// ------------------------------------- models and the retrospective (ADR 0079)

test("the owner changes somebody's model from 社員管理", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.model);
  await settle();
  assert.match(app.line(), /どのモデルで働きますか/u);
  app.choose("Claude Opus 5.5");
  await settle();
  assert.deepEqual(app.work, ["model:e1:claude-opus-5-5"]);
  assert.match(app.line(), /「Claude Opus 5\.5」にしました/u);
  assert.match(app.find("office__speaker").textContent, /opus-5-5/u);
});

test("the owner erases one item of the retrospective, or all of it after a check", async () => {
  const app = room();
  app.show(company([employee()]));
  const openImprove = async () => {
    app.office.pressB();
    app.office.menuPick(
      app.office
        .menuScreen()
        ?.rows.findIndex((row) => row.into?.id === "improve") ?? -1,
    );
    await settle();
  };
  await openImprove();
  app.choose(LINES.improve.erase);
  app.choose(LINES.improve.eraseOne.replace("{id}", "Q1"));
  await settle();
  assert.deepEqual(app.work, ["erase:Q1"]);
  assert.match(app.line(), /\[Q1\] を消しました/u);

  // Back to the screen from where it was said.
  app.choose(LINES.improve.title);
  await settle();
  app.choose(LINES.improve.erase);
  app.choose(LINES.improve.eraseAll);
  assert.match(app.line(), /戻せません/u);
  assert.deepEqual(app.work, ["erase:Q1"]);
  app.choose(LINES.improve.eraseAllYes);
  await settle();
  assert.deepEqual(app.work, ["erase:Q1", "erase:all"]);
  assert.equal(app.line(), LINES.improve.erasedAll);
});

test("after a long gap between frames, as in a tab in the background, somebody asleep is already in bed", () => {
  const app = room();
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  app.show(company([employee({ resting: { until } })]));
  app.office.frame(1000);
  app.office.frame(61_000);
  const [bed] = WORLD.room.beds;
  assert.deepEqual(
    { x: app.office.spotOf("e1").x, y: app.office.spotOf("e1").y },
    { x: bed?.x, y: bed?.y },
  );
});

/** Ends the conversation by touching bare floor. */
function closeTalk(app: Room): void {
  app.office.tap(9.5, 11.5);
}

// ------------------------------------------- the owner's list of 10/15 (ADR 0080)

test("at their desk somebody faces it, and turns to the owner with something to say", () => {
  const app = room();
  app.show(company([employee()]));
  run(app, 2);
  assert.equal((app.office.spotOf("e1") as { face?: string }).face, "right");
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t5",
          status: "completed",
          reply: "できました。",
        }),
      }),
    ]),
  );
  run(app, 0.2);
  assert.equal((app.office.spotOf("e1") as { face?: string }).face, "down");
});

test("nothing written, the send button cannot be pressed", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const send = app.find("office__send") as Element & { disabled: boolean };
  const field = app.find("office__field") as Element & { value: string };
  assert.equal(send.disabled, true);
  field.value = "やあ";
  field.dispatch("input");
  assert.equal(send.disabled, false);
  field.value = "  ";
  field.dispatch("input");
  assert.equal(send.disabled, true);
});

test("the owner sets how hard somebody thinks, from what the model takes", async () => {
  const app = room();
  app.show(company([employee({ model: "claude-opus-5-5" })]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.effort);
  await settle();
  assert.match(app.line(), /どのくらい深く考えて/u);
  app.choose("high");
  await settle();
  assert.deepEqual(app.work, ["effort:e1:high"]);
  assert.match(app.line(), /「high」にしました/u);
});

test("leave and back, and letting somebody go after asking twice", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.leave);
  await settle();
  assert.deepEqual(app.work, ["leave:e1:true"]);
  assert.match(app.line(), /休職しました/u);

  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.dismiss);
  assert.match(app.line(), /記憶と会話の記録は、元社員として残ります/u);
  app.choose(LINES.company.dismissYes);
  assert.match(app.line(), /本当に/u);
  assert.equal(app.work.length, 1);
  app.choose(LINES.company.dismissFinal);
  await settle();
  assert.deepEqual(app.work.at(-1), "dismiss:e1");
  assert.equal(app.office.currentMap().people.length, 0);
});

test("projects show who works on them, and the owner chooses by touch", async () => {
  const app = room();
  app.show({
    ...company([employee(), employee({ id: "e2", name: "アオイ" })]),
    projects: [PROJECT],
    assignments: [{ projectId: PROJECT.id, employeeId: "e2" }],
  });
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "projects") ?? -1,
  );
  const rows = app.office.menuScreen()?.rows ?? [];
  assert.ok(
    !rows.some((row) => String(row.text ?? "").includes(PROJECT.folder)),
  );
  assert.ok(rows.some((row) => row.heading === PROJECT.name));
  assert.ok(
    rows.some(
      (row) => row.label === LINES.work.members && row.value === "アオイ",
    ),
  );
  app.office.menuPick(
    (app.office.menuScreen()?.rows ?? [])
      .filter((row) => row.into)
      .findIndex((row) => row.into?.id === "projectPeople"),
  );
  const people = app.office.menuScreen()?.rows.filter((row) => row.into) ?? [];
  assert.deepEqual(
    people.map((row) => row.label),
    ["☐ ソラ", "☑ アオイ"],
  );
  app.office.menuPick(0);
  await settle();
  assert.deepEqual(app.work, [`assign:${PROJECT.id}:e1:true`]);
  assert.deepEqual(
    (app.office.menuScreen()?.rows.filter((row) => row.into) ?? []).map(
      (row) => row.label,
    ),
    ["☑ ソラ", "☑ アオイ"],
  );
});

test("a project becomes a shared foundation by touch, with nobody in charge (ADR 0095)", async () => {
  const app = room();
  app.show({
    ...company([employee(), employee({ id: "e2", name: "アオイ" })]),
    projects: [PROJECT],
    assignments: [{ projectId: PROJECT.id, employeeId: "e2" }],
  });
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "projects") ?? -1,
  );
  const share = (app.office.menuScreen()?.rows ?? [])
    .filter((row) => row.into)
    .findIndex((row) => row.into?.id === "sharedToggle");
  assert.equal(
    (app.office.menuScreen()?.rows ?? []).filter((row) => row.into)[share]
      ?.label,
    LINES.work.share,
  );
  app.office.menuPick(share);
  await settle();
  assert.deepEqual(app.work, [`shared:${PROJECT.id}:true`]);
  const rows = app.office.menuScreen()?.rows ?? [];
  assert.ok(
    rows.some(
      (row) =>
        row.label === LINES.work.members &&
        row.value === LINES.work.sharedMembers,
    ),
  );
  assert.ok(!rows.some((row) => row.into?.id === "projectPeople"));
  assert.ok(rows.some((row) => row.label === LINES.work.unshare));
});

test("a shared foundation is set to one at a time by touch, and shows who uses it and who waits (ADR 0096)", async () => {
  const app = room();
  app.show({
    ...company([employee(), employee({ id: "e2", name: "アオイ" })]),
    projects: [{ ...PROJECT, shared: true }],
  });
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "projects") ?? -1,
  );
  const pick = (id: string) =>
    (app.office.menuScreen()?.rows ?? [])
      .filter((row) => row.into)
      .findIndex((row) => row.into?.id === id);
  assert.equal(
    (app.office.menuScreen()?.rows ?? []).find(
      (row) => row.label === LINES.work.oneAtATime,
    )?.value,
    LINES.work.oneOff,
  );
  app.office.menuPick(pick("oneToggle"));
  await settle();
  assert.deepEqual(app.work, [`one:${PROJECT.id}:true`]);
  app.show({
    ...company([employee(), employee({ id: "e2", name: "アオイ" })]),
    projects: [{ ...PROJECT, shared: true, oneAtATime: true }],
    foundations: [{ projectId: PROJECT.id, holder: "e1", waiting: ["e2"] }],
  });
  const rows = app.office.menuScreen()?.rows ?? [];
  assert.equal(
    rows.find((row) => row.label === LINES.work.oneAtATime)?.value,
    LINES.work.oneOn,
  );
  assert.equal(
    rows.find((row) => row.label === LINES.work.using)?.value,
    "ソラ （待っている: アオイ）",
  );
});

test("the menu explains the pictures over people's heads", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "icons") ?? -1,
  );
  assert.equal(app.find("office__speaker").textContent, LINES.icons.title);
  for (const one of LINES.icons.list) {
    assert.ok(app.line().includes(one.means), one.means);
  }
});

test("more sleepers than beds: the rest sleep on free floor beside them, each on their own tile", () => {
  const app = room();
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  const sleepers = ["e1", "e2", "e3", "e4", "e5", "e6"].map((id, index) =>
    employee({ id, name: `社員${String(index + 1)}`, resting: { until } }),
  );
  app.show(company(sleepers));
  app.office.frame(1000);
  app.office.frame(61_000);
  const map = app.office.currentMap();
  const tiles = sleepers.map((one) => {
    const at = app.office.spotOf(one.id);
    return { x: Math.floor(at.x), y: Math.floor(at.y) };
  });
  // Nobody shares a tile.
  assert.equal(
    new Set(tiles.map((one) => `${String(one.x)},${String(one.y)}`)).size,
    6,
  );
  // The first three are on the beds; the rest on bare floor.
  tiles.forEach((one, index) => {
    const under = map.rows[one.y]?.[one.x];
    assert.equal(
      under,
      index < 3 ? "Z" : ".",
      `${String(index)} at ${String(one.x)},${String(one.y)}`,
    );
  });
});

// ------------------------------------------- touching words, shared reads (ADR 0083)

test("touching the words over somebody, or the mark by their head, talks to them", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t5",
          status: "completed",
          reply: "できました。",
        }),
      }),
    ]),
  );
  run(app, 0.2);
  const label = app
    .find("office__labels")
    .children.find((one) => !one.hidden && one.className.includes("tap"));
  assert.ok(label, "a word over somebody can be touched");
  label.click();
  assert.equal(app.line(), "できました。");

  // The mark by the head is them too.
  closeTalk(app);
  const other = room();
  other.show(
    company([
      employee({
        lastTurn: turn({ id: "t6", status: "completed", reply: "読んで。" }),
      }),
    ]),
  );
  run(other, 0.2);
  const at = other.office.spotOf("e1");
  other.office.tap(at.x + 7 / 16, at.y - 1.15);
  assert.equal(other.line(), "読んで。");
});

test("work about to start says so over the head, not 待機中, so nobody asks again (11/07)", () => {
  const app = room();
  app.show(
    company([
      employee({
        startingWork: { what: "今日の記事を書く" },
        lastTurn: turn({ id: "t1", status: "completed" }),
      }),
    ]),
  );
  run(app, 0.2);
  assert.ok(
    labelOf(app).includes(`ソラ
${LINES.company.status.starting}`),
    labelOf(app).join(" / "),
  );
  assert.ok(
    !labelOf(app).some((one) => one.includes(LINES.company.status.idle)),
    labelOf(app).join(" / "),
  );
});

test("結果待ち over somebody lets a touch through to whoever stands behind (CO-081)", () => {
  const app = room();
  app.show(
    company([
      employee({
        pending: [{ kind: "colleague", who: "ツムギ", what: "記事を出す" }],
      }),
    ]),
  );
  run(app, 0.2);
  const words = app
    .find("office__labels")
    .children.find(
      (one) =>
        !one.hidden && one.textContent.includes(LINES.company.status.open),
    );
  assert.ok(words, "結果待ち shows");
  assert.ok(!words.className.split(" ").includes("tap"), "it takes no touch");
  // A call still does (ADR 0083).
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t9",
          status: "completed",
          reply: "できました。",
        }),
      }),
    ]),
  );
  run(app, 0.2);
  assert.ok(
    app
      .find("office__labels")
      .children.some((one) => !one.hidden && one.className.includes("tap")),
  );
});

test("a reply read on another device is not new here", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t7", status: "completed", reply: "前の返事" }),
        lastTurnSeen: true,
      }),
    ]),
  );
  run(app, 0.2);
  assert.deepEqual(labelOf(app, "badge"), []);
  app.office.tap(DESK.x, DESK.y);
  // No mark, and the reply there for a second look (ADR 0085).
  assert.equal(app.line(), `${LINES.company.lastReply}\n\n前の返事`);
});

test("what this browser read before is told to the server once", () => {
  const app = room();
  app.seen.add("t8");
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t8", status: "completed", reply: "既読" }),
      }),
    ]),
  );
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t8", status: "completed", reply: "既読" }),
      }),
    ]),
  );
  assert.deepEqual(app.toldSeen, ["t8"]);
});

test("somebody asleep has no mark for the failure that put them to sleep", () => {
  const app = room();
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  app.show(
    company([
      employee({
        resting: { until },
        lastTurn: turn({
          id: "t9",
          status: "failed",
          error: "利用枠の上限に達したようです。",
        }),
      }),
    ]),
  );
  run(app, 5);
  assert.deepEqual(labelOf(app, "badge"), []);
  assert.ok(
    labelOf(app).every((one) => /に起きる$/u.test(one)),
    labelOf(app).join(" / "),
  );
});

// -------------------------------- second looks, chats, links, schedules (ADR 0085)

test("the chat shows everything said with somebody, the owner on the right", async () => {
  const app = room({
    memory: {
      employeeId: "e1",
      total: 3,
      entries: [
        { at: "2026-10-18T00:00:00.000Z", kind: "owner", text: "作って" },
        {
          at: "2026-10-18T00:01:00.000Z",
          kind: "self",
          text: "作りました C:\\Users\\you\\veg\\out\\ を見てください。",
        },
        { at: "2026-10-18T00:02:00.000Z", kind: "note", text: "（記録）" },
      ],
    },
  });
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.history);
  await settle();
  const chat = app.find("office__chat");
  const rows = chat.children.filter((one) =>
    one.className.includes("office__chatrow"),
  );
  assert.deepEqual(
    rows.map((one) => one.className.split(" ")[1]),
    ["owner", "them", "notice"],
  );
  // The path in a reply is a link.
  const link = app.find("office__pathlink");
  assert.equal(link.textContent, "C:\\Users\\you\\veg\\out\\");
});

test("a reply to what Publisher or OpenCEO delivered follows it, with who it came from (CO-066)", async () => {
  const app = room({
    memory: {
      employeeId: "e1",
      total: 6,
      entries: [
        { at: "2026-10-29T00:00:00.000Z", kind: "owner", text: "おはよう" },
        {
          at: "2026-10-29T00:00:01.000Z",
          kind: "self",
          text: "おはようございます",
        },
        {
          at: "2026-10-29T01:00:00.000Z",
          kind: "note",
          from: "Publisher",
          text: "【Publisher：Sitesで受け付けた社長の依頼】\n依頼番号: r1",
        },
        {
          at: "2026-10-29T01:05:00.000Z",
          kind: "self",
          text: "下書きを出しました",
        },
        // Kept before notes carried who they came from.
        {
          at: "2026-10-29T02:00:00.000Z",
          kind: "note",
          text: "【Publisher：Sitesで受け付けた社長の依頼】\n依頼番号: r2",
        },
        {
          at: "2026-10-29T03:00:00.000Z",
          kind: "note",
          text: "コハルに回した仕事が終わりました。",
        },
        { at: "2026-10-29T03:01:00.000Z", kind: "self", text: "確かめました" },
      ],
    },
  });
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.history);
  await settle();
  const chat = app.find("office__chat");
  const rows = chat.children.filter((one) =>
    one.className.includes("office__chatrow"),
  );
  const said = rows.map(
    (one) =>
      `${one.className.split(" ")[1]}|${one.children[0]?.textContent}|${one.children[1]?.textContent?.split("\n")[0]}`,
  );
  assert.deepEqual(said, [
    "owner|社長|おはよう",
    "them|ソラ|おはようございます",
    "notice|Publisher|【Publisher：Sitesで受け付けた社長の依頼】",
    "them|ソラ|下書きを出しました",
    "notice|Publisher|【Publisher：Sitesで受け付けた社長の依頼】",
    "notice|OpenCEO|コハルに回した仕事が終わりました。",
    "them|ソラ|確かめました",
  ]);
  // Only the owner's own words are the owner's.
  assert.equal(said.filter((one) => one.includes("|社長|")).length, 1);
});

test("a long history still opens at the newest (CO-066)", async () => {
  const entries = Array.from({ length: 120 }, (_, index) => ({
    at: new Date(Date.UTC(2026, 9, 29, 0, index)).toISOString(),
    kind: (index % 3 === 0 ? "note" : index % 3 === 1 ? "owner" : "self") as
      "note" | "owner" | "self",
    text: `言葉${index}`,
  }));
  const app = room({ memory: { employeeId: "e1", total: 300, entries } });
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.history);
  await settle();
  const chat = app.find("office__chat");
  const rows = chat.children.filter((one) =>
    one.className.includes("office__chatrow"),
  );
  assert.equal(rows.length, 40);
  assert.equal(rows.at(-1)?.children[1]?.textContent, "言葉119");
  assert.equal(
    (app.find("office__line") as unknown as { scrollTop?: number }).scrollTop,
    1e9,
  );
});

test("addresses and paths in what was said are found, without the sentence's end", () => {
  assert.deepEqual(
    linkParts("見て https://example.com/a。と C:\\Users\\you\\a.txt、です").map(
      (one) => `${one.kind}:${one.text}`,
    ),
    [
      "text:見て ",
      "url:https://example.com/a",
      "text:。と ",
      "path:C:\\Users\\you\\a.txt",
      "text:、です",
    ],
  );
  // Forward slashes too, as people often write them.
  assert.deepEqual(
    linkParts("C:/Users/you/a を").map((one) => one.kind),
    ["path", "text"],
  );
});

test("a path in a reply opens Explorer on the PC", () => {
  const app = room();
  app.show(
    company([
      employee({
        lastTurn: turn({
          id: "t3",
          status: "completed",
          reply: "できました C:\\out\\a",
        }),
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  app.find("office__pathlink").click();
  assert.deepEqual(app.work.at(-1), "open:C:\\out\\a");
});

test("the owner sees somebody's schedules and takes one back", async () => {
  const app = room();
  app.show({
    ...company([employee()]),
    schedules: [
      {
        id: "s1",
        employeeId: "e1",
        at: "2026-10-18T01:00:00.000Z",
        when: "10/18 10:00",
        text: "進み具合を見る",
        by: "e1",
      },
    ],
  });
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.schedules);
  assert.match(app.line(), /進み具合を見る/u);
  app.choices()[0]?.click();
  await settle();
  assert.deepEqual(app.work.at(-1), "cancel-schedule:s1");
  assert.equal(app.line(), LINES.company.scheduleCancelled);
});

test("a repeat shows how often and when next, and a stopped one says so (ADR 0109)", () => {
  const app = room();
  app.show({
    ...company([employee()]),
    schedules: [
      {
        id: "s2",
        employeeId: "e1",
        at: "2026-11-05T12:00:00.000Z",
        when: "毎日 21:00（次は 11/05 21:00）",
        text: "にっちの note を出す",
        by: "owner",
        repeat: "毎日 21:00",
        paused: "owner",
      },
    ],
  });
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.schedules);
  assert.match(
    app.line(),
    /毎日 21:00（次は 11\/05 21:00）\u3000にっちの note を出す（止めています）/u,
  );
});

test("the menu's 権限と予定 opens the permission panel (ADR 0109)", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "permissions") ?? -1,
  );
  assert.equal(app.permissionsOpened, 1);
});

test("the menu's 頼んだこと opens the request list (CO-093, ADR 0116)", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "requests") ?? -1,
  );
  assert.equal(app.requestsOpened, 1);
});

test("the owner sets where new projects go from the projects screen", async () => {
  const app = room();
  app.show({
    ...company([employee()]),
    projects: [PROJECT],
    projectsRoot: "C:\\Users\\you",
    projectsRootSet: false,
  });
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "projects") ?? -1,
  );
  const rows = app.office.menuScreen()?.rows ?? [];
  const row = rows.find((one) => one.label === LINES.work.root);
  assert.match(String(row?.value), /ほかのプロジェクトがある場所/u);
  app.office.menuPick(
    rows
      .filter((one) => one.into)
      .findIndex((one) => one.into?.id === "projectsRoot"),
  );
  const field = app.find("office__field") as Element & { value: string };
  field.value = "D:\\repos";
  app.find("office__send").click();
  await settle();
  assert.deepEqual(app.work.at(-1), "root:D:\\repos");
  assert.match(app.line(), /D:\\repos の下に作ります/u);
});

test("the owner moves somebody's seat; they sit there, with their desk beside them (ADR 0088)", async () => {
  const app = room();
  const id = "11111111-2222-4333-8444-555555555555";
  app.show(company([employee({ id })]));
  run(app, 1);
  const desk = app.office.currentMap().objects.find((one) => one.id === "desk");
  assert.ok(desk);
  app.office.tap(desk.x + 0.5, desk.y + 0.5);
  app.choose(LINES.company.manage);
  app.choose(LINES.objects.moveSeat);
  // A tile with the desk's tile free beside it.
  app.office.tap(4.5, 12.5);
  await settle();
  assert.deepEqual(app.work.at(-1), `move:seat:${id}:4:12`);
  run(app, 3);
  const at = app.office.spotOf(id);
  assert.deepEqual({ x: at.x, y: at.y }, { x: 4.5, y: 12.5 });
  const moved = app.office
    .currentMap()
    .objects.find((one) => one.id === "desk");
  assert.deepEqual({ x: moved?.x, y: moved?.y }, { x: 5, y: 12 });
  // A wall is refused.
  app.office.tap(moved!.x + 0.5, moved!.y + 0.5);
  app.choose(LINES.company.manage);
  app.choose(LINES.objects.moveSeat);
  app.office.tap(0.5, 12.5);
  assert.equal(app.line(), LINES.objects.moveBad);
});

/** A press on the room at `from`, slid through `path`, let go at the last (tiles). */
function drag(
  app: Room,
  from: { x: number; y: number },
  path: readonly { x: number; y: number }[],
  options: { pointerId?: number; skipUp?: boolean } = {},
): void {
  const stage = app.find("office__stage");
  const base = {
    pointerId: options.pointerId ?? 1,
    preventDefault: () => undefined,
  };
  const at = (one: { x: number; y: number }) => ({
    clientX: one.x * 16,
    clientY: one.y * 16,
  });
  stage.dispatch("pointerdown", { ...base, ...at(from), timeStamp: 0 });
  path.forEach((one, index) =>
    stage.dispatch("pointermove", {
      ...base,
      ...at(one),
      timeStamp: 30 * (index + 1),
    }),
  );
  if (options.skipUp) return;
  stage.dispatch("pointerup", {
    ...base,
    ...at(path.at(-1) ?? from),
    timeStamp: 30 * (path.length + 1),
  });
}

test("the owner drags somebody's seat to the floor; they sit there with their desk beside them (ADR 0122)", async () => {
  const app = room();
  const id = "11111111-2222-4333-8444-555555555555";
  app.show(company([employee({ id })]));
  run(app, 1);
  const desk = app.office.currentMap().objects.find((one) => one.id === "desk");
  assert.ok(desk);
  const before = app.line();
  drag(app, { x: desk.x + 0.5, y: desk.y + 0.5 }, [
    { x: 7.5, y: 12.5 },
    { x: 4.5, y: 12.5 },
  ]);
  await settle();
  assert.deepEqual(app.work.at(-1), `move:seat:${id}:4:12`);
  // A drag is not a tap: the desk's words did not open, and nothing covers
  // the room once the seat has landed.
  assert.equal(app.line(), before);
  run(app, 3);
  const at = app.office.spotOf(id);
  assert.deepEqual({ x: at.x, y: at.y }, { x: 4.5, y: 12.5 });
  const moved = app.office
    .currentMap()
    .objects.find((one) => one.id === "desk");
  assert.deepEqual({ x: moved?.x, y: moved?.y }, { x: 5, y: 12 });
  // The person themselves can be picked up too.
  drag(app, { x: at.x, y: at.y - 0.3 }, [{ x: 4.5, y: 14.5 }]);
  await settle();
  assert.deepEqual(app.work.at(-1), `move:seat:${id}:4:14`);
});

test("a seat dragged onto a wall stays, says why, and a slide off nobody moves nothing (ADR 0122)", async () => {
  const app = room();
  const id = "11111111-2222-4333-8444-555555555555";
  app.show(company([employee({ id })]));
  run(app, 1);
  const desk = app.office.currentMap().objects.find((one) => one.id === "desk");
  assert.ok(desk);
  const moves = () => app.work.filter((one) => one.startsWith("move:"));
  drag(app, { x: desk.x + 0.5, y: desk.y + 0.5 }, [{ x: 0.5, y: 12.5 }]);
  await settle();
  assert.deepEqual(moves(), []);
  assert.equal(app.line(), LINES.objects.moveBad);
  // Let go where it already is: nothing to keep.
  drag(app, { x: desk.x + 0.5, y: desk.y + 0.5 }, [
    { x: 4.5, y: 12.5 },
    { x: app.office.spotOf(id).x, y: app.office.spotOf(id).y },
  ]);
  await settle();
  assert.deepEqual(moves(), []);
  // A slide that starts on bare floor carries nobody.
  drag(app, { x: 4.5, y: 12.5 }, [{ x: 6.5, y: 12.5 }]);
  await settle();
  assert.deepEqual(moves(), []);
  // A second finger is a pinch: the seat being carried stays where it was.
  drag(app, { x: desk.x + 0.5, y: desk.y + 0.5 }, [{ x: 4.5, y: 12.5 }], {
    skipUp: true,
  });
  drag(app, { x: 10.5, y: 10.5 }, [{ x: 11.5, y: 11.5 }], { pointerId: 2 });
  app.find("office__stage").dispatch("pointerup", {
    pointerId: 1,
    clientX: 4.5 * 16,
    clientY: 12.5 * 16,
    timeStamp: 400,
    preventDefault: () => undefined,
  });
  await settle();
  assert.deepEqual(moves(), []);
});

/** The tile somebody sits on, as whole numbers. */
function seatTile(app: Room, id: string): { x: number; y: number } {
  const at = app.office.spotOf(id);
  return { x: Math.floor(at.x), y: Math.floor(at.y) };
}

test("the seat somebody was moved away from is free floor again (CO-163, ADR 0174)", async () => {
  const app = room();
  const people = [employee({ id: "e1" }), employee({ id: "e2", name: "ミナ" })];
  app.show(company(people));
  run(app, 1);
  const left = seatTile(app, "e1");
  // ソラ moved to another seat: the first seat now looks empty.
  app.show({ ...company(people), layout: { "seat:e1": { x: 4, y: 12 } } });
  run(app, 3);
  assert.deepEqual(seatTile(app, "e1"), { x: 4, y: 12 });
  const mina = app.office.spotOf("e2");
  drag(app, { x: mina.x, y: mina.y - 0.3 }, [
    { x: left.x + 0.5, y: left.y + 0.5 },
  ]);
  await settle();
  assert.deepEqual(
    app.work.at(-1),
    `move:seat:e2:${String(left.x)}:${String(left.y)}`,
  );
  assert.notEqual(app.line(), LINES.objects.moveBad);
});

test("the seat of somebody who left, and a seat kept in their name, are free floor (CO-163, ADR 0174)", async () => {
  const app = room();
  const sora = employee({ id: "e1" });
  const people = [
    sora,
    employee({ id: "e2", name: "ミナ" }),
    employee({ id: "e3", name: "ユイ" }),
  ];
  app.show(company(people));
  run(app, 1);
  const gone = seatTile(app, "e2");
  // ミナ left; ユイ stays where they sat, and a seat in ミナ's name is still
  // in the saved layout.
  app.show({
    ...company([sora, people[2]!]),
    layout: { "seat:e2": { x: 4, y: 12 } },
  });
  run(app, 3);
  const from = () => {
    const at = app.office.spotOf("e1");
    return { x: at.x, y: at.y - 0.3 };
  };
  drag(app, from(), [{ x: gone.x + 0.5, y: gone.y + 0.5 }]);
  await settle();
  assert.deepEqual(
    app.work.at(-1),
    `move:seat:e1:${String(gone.x)}:${String(gone.y)}`,
  );
  drag(app, from(), [{ x: 4.5, y: 12.5 }]);
  await settle();
  assert.deepEqual(app.work.at(-1), "move:seat:e1:4:12");
});

test("somebody's seat, and the tile above a seat somebody sits in, stay taken (ADR 0103, ADR 0174)", async () => {
  const app = room();
  const people = [employee({ id: "e1" }), employee({ id: "e2", name: "ミナ" })];
  app.show(company(people));
  run(app, 1);
  const sora = seatTile(app, "e1");
  const rows = app.office.currentMap().rows;
  // The tile above is floor, with floor where a desk would go: only being
  // where a busy person steps keeps it.
  assert.equal(rows[sora.y - 1]?.[sora.x], ".");
  const moves = () => app.work.filter((one) => one.startsWith("move:"));
  const mina = app.office.spotOf("e2");
  for (const to of [sora, { x: sora.x, y: sora.y - 1 }]) {
    drag(app, { x: mina.x, y: mina.y - 0.3 }, [
      { x: to.x + 0.5, y: to.y + 0.5 },
    ]);
    await settle();
    assert.deepEqual(moves(), []);
    assert.equal(app.line(), LINES.objects.moveBad);
  }
});

test("the owner is told when somebody calls: a new reply, or a request, once each (ADR 0088)", () => {
  const app = room();
  // What waited before the office opened is not told: the room shows it.
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t1", status: "completed", reply: "前から" }),
      }),
    ]),
  );
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("notify:")),
    [],
  );
  app.show(
    company([
      employee({
        state: "thinking",
        lastTurn: turn({ id: "t2", status: "running", reply: "" }),
      }),
    ]),
  );
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t2", status: "completed", reply: "できました" }),
      }),
    ]),
  );
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t2", status: "completed", reply: "できました" }),
      }),
    ]),
  );
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("notify:")),
    [
      `notify:${LINES.notify.replyMark}${LINES.notify.replied.replace("{name}", "ソラ")}`,
    ],
  );
});

test("the menu turns notifications on, and says how it went", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "notify") ?? -1,
  );
  await settle();
  // How the owner is called, first (ADR 0102); then this browser's own.
  assert.match(app.line(), /Windows の通知を出しています/u);
  app.choose(LINES.notify.browser);
  await settle();
  // The test office has no way to notify.
  assert.equal(app.line(), LINES.notify.unsupported);
});

test("the phone's pushes are turned on after saying what goes through ntfy, and the topic is shown with its QR code (ADR 0102)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(
    app.office
      .menuScreen()
      ?.rows.findIndex((row) => row.into?.id === "notify") ?? -1,
  );
  await settle();
  app.choose(LINES.notify.phoneStart);
  assert.equal(app.line(), LINES.notify.phoneAsk);
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("attention:")),
    [],
    "nothing is turned on before the owner says so",
  );
  app.choose(LINES.notify.phoneYes);
  await settle();
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("attention:")),
    ['attention:{"phone":"on"}'],
  );
  assert.match(app.line(), /openceo-test-topic-aaaaaaaaaaaaaaaa/u);
  const picture = app.find("office__picture");
  assert.equal(picture.hidden, false);
  app.choose(LINES.notify.pcStop);
  await settle();
  assert.ok(app.work.includes('attention:{"pc":false}'));
  assert.match(app.line(), /Windows の通知は止めています/u);
  app.choose(LINES.notify.test);
  await settle();
  assert.match(app.line(), /送りました：PC・スマホ/u);
});

test("the test tries this tab's own notification too, and says what each did and what it does not prove (CO-113)", async () => {
  const lines: Record<"shown" | "failed" | "off", string> = {
    shown: LINES.notify.testTabShown,
    failed: LINES.notify.testTabFailed,
    off: LINES.notify.testTabOff,
  };
  for (const tabTest of ["shown", "failed", "off"] as const) {
    const app = room({ tabTest });
    app.show(company([employee()]));
    app.office.pressB();
    app.office.menuPick(
      app.office
        .menuScreen()
        ?.rows.findIndex((row) => row.into?.id === "notify") ?? -1,
    );
    await settle();
    app.choose(LINES.notify.test);
    await settle();
    assert.ok(app.work.includes("tab-test:test:attention"));
    assert.ok(app.line().includes(lines[tabTest]), app.line());
    assert.match(app.line(), /送りました：PC・スマホ/u);
    assert.ok(app.line().includes(LINES.notify.testHint));
  }
});

test("somebody working the PC who waits is called urgently, marked in red, and called again (ADR 0102)", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const app = room();
  const ask = {
    requestId: "req-1",
    employeeId: "e1",
    turnId: "t1",
    category: "command",
    toolName: "mcp__claude-in-chrome__click",
    command: "",
    cwd: "",
    changes: [],
    reason: "ボタンを押します",
    requestedAt: "2026-10-29T00:00:00.000Z",
    expiresAt: "2026-10-29T01:00:00.000Z",
    fingerprint: "f",
  };
  app.show(company([employee()]));
  const waitingView = company([
    employee({
      state: "thinking",
      approval: ask,
      lastTurn: turn({ id: "t1", status: "running", computerUse: true }),
    }),
  ]);
  app.show(waitingView);
  const urgentTitle = `${LINES.notify.urgent}${LINES.notify.approval.replace("{name}", "ソラ")}`;
  assert.deepEqual(
    app.signals.filter((one) => one.startsWith("alert:")),
    ["alert:true"],
  );
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("notify:")),
    [`notify:${urgentTitle}:urgent`],
  );
  assert.ok(app.signals.includes("waiting:1:true"));
  const red = app.find("office__alert--urgent");
  assert.match(red.textContent, /ソラ/u);
  // It says the work waits on the owner's answer, not that it broke
  // (ADR 0110).
  assert.match(red.textContent, /社長の返事待ち/u);
  assert.doesNotMatch(`${red.textContent}${urgentTitle}`, /停止|止まって/u);
  // Two minutes later, still waiting: called again.
  t.mock.timers.tick(2 * 60_000);
  app.show({ ...waitingView, generatedAt: "2026-10-29T00:02:00.000Z" });
  assert.ok(
    app.work.includes(`notify:${urgentTitle}（2回目）:urgent`),
    app.work.join("\n"),
  );
  // Answered: no more calls.
  app.show(company([employee()]));
  assert.equal(app.signals.at(-1), "waiting:0:false");
});

test("where the server already calls this device, the browser does not show the same call (ADR 0102, CO-076)", () => {
  // On the phone, ntfy calls: the browser does not.
  const phone = room();
  const onPhone = {
    viewer: "phone" as const,
    attention: { pc: true, phone: true },
  };
  phone.show({ ...company([employee()]), ...onPhone });
  phone.show({
    ...company([
      employee({
        lastTurn: turn({ id: "t5", status: "completed", reply: "ok" }),
      }),
    ]),
    ...onPhone,
  });
  assert.deepEqual(
    phone.work.filter((one) => one.startsWith("notify:")),
    [],
  );
  // On the PC, a tab that notifies calls by itself; OpenCEO leaves it to
  // the tab, whose notification brings it back (CO-076).
  const pc = room();
  const onPc = { viewer: "pc" as const, attention: { pc: true, phone: false } };
  pc.show({ ...company([employee()]), ...onPc });
  pc.show({
    ...company([
      employee({
        lastTurn: turn({ id: "t5", status: "completed", reply: "ok" }),
      }),
    ]),
    ...onPc,
  });
  assert.equal(pc.work.filter((one) => one.startsWith("notify:")).length, 1);
});

test("a notification says who and which work; opening it opens that talk with 返信あり (CO-076)", () => {
  const app = room();
  app.show({ ...company([employee()]), projects: [PROJECT] });
  const report = turn({
    id: "t6",
    status: "completed",
    projectId: PROJECT.id,
    said: "テストを直して",
    reply: "直しました。",
  });
  app.show({
    ...company([employee({ lastTurn: report })]),
    projects: [PROJECT],
  });
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("notify:")),
    [
      `notify:${LINES.notify.replyMark}${LINES.notify.replied.replace("{name}", "ソラ")}`,
    ],
  );
  // Opening the call opens ソラ's talk, saying which work it answers.
  app.office.openCall(`reply:e1:t6`);
  assert.match(
    app.line(),
    /【返信あり】「野菜カード」の仕事への返事（依頼:「テストを直して」）/u,
  );
  assert.match(app.line(), /直しました。/u);
});

test("a call opened before the company answered opens once it does (CO-076)", () => {
  const app = room();
  app.office.openCall("reply:e1:t7");
  app.show(
    company([
      employee({
        lastTurn: turn({ id: "t7", status: "completed", reply: "できました" }),
      }),
    ]),
  );
  assert.match(app.line(), /【返信あり】会話への返事/u);
  assert.match(app.line(), /できました/u);
});

test("the child's room offers only its own menu, and nothing to change", () => {
  // One employee, one Roblox folder, no company settings (ADR 0091).
  const app = room();
  app.show({
    ...company([
      employee({
        name: "ロビー",
        agency: "deepseek-api",
        agencyLabel: "DeepSeek（API）",
        model: "deepseek-flash",
      }),
    ]),
    child: true,
  });

  app.office.pressB();
  assert.deepEqual(
    (app.office.menuScreen()?.rows ?? [])
      .map((row) => row.into?.id)
      .filter((id): id is string => Boolean(id)),
    ["staff", "log", "icons", "notify"],
  );
  app.office.pressB();

  // The door hires nobody, and nothing opens Mind Atlas.
  app.office.tap(9.5, 19.5);
  assert.equal(app.line(), LINES.objects.door.child);
  assert.ok(
    !app.choices().some((one) => one.textContent === LINES.objects.door.call),
  );
  app.office.tap(10.5, 2);
  assert.equal(app.opened, 0);

  // The person's own menu keeps talking and the sheet; the settings are gone
  // even though this window knows how to send them.
  const person = app.office.currentMap().people[0];
  assert.ok(person);
  app.office.tap(person.x, person.y);
  app.choose(LINES.company.manage);
  const labels = app.choices().map((one) => one.textContent);
  assert.ok(labels.includes(LINES.company.sheet));
  for (const hidden of [
    LINES.company.role,
    LINES.company.rename,
    LINES.company.model,
    LINES.company.access,
    LINES.company.leave,
    LINES.company.dismiss,
  ]) {
    assert.ok(!labels.includes(hidden), hidden);
  }
});

test("a post's images show on the owner's review card, with where, digest and rights (CO-075)", () => {
  assert.equal(mediaText(undefined), "");
  assert.equal(mediaText([]), "");
  assert.equal(
    mediaText([
      {
        path: "requests/r1/heading.png",
        sha256: "0123456789abcdef0123",
        rights: { owner: "社長", license: "own-work" },
      },
    ]),
    '\n\n画像（1枚）:\nrequests/r1/heading.png / SHA-256: 0123456789abcdef… / 権利: {"owner":"社長","license":"own-work"}',
  );
});

// ------------------------------------- which post is which (CO-079)

function review(over: {
  id: string;
  request: string;
  createdAt: string;
  revision?: number;
  title?: string;
  platforms?: string[];
  approved?: boolean;
  result?: unknown;
  turnId?: string;
  ownerWords?: string;
}) {
  return {
    id: over.id,
    employeeId: "e1",
    displayMessageId: `d-${over.id}`,
    turnId: over.turnId ?? "t-old",
    fingerprint: "sha256:x",
    createdAt: over.createdAt,
    approved: over.approved ?? false,
    ...(over.ownerWords ? { ownerWords: over.ownerWords } : {}),
    ...(over.result ? { result: over.result } : {}),
    snapshot: {
      schema_version: "openceo.publisher_review.v1" as const,
      request_id: over.request,
      count: (over.platforms ?? ["note"]).length,
      targets: (over.platforms ?? ["note"]).map((platform) => ({
        request_id: over.request,
        revision: over.revision ?? 1,
        draft_sha256: "",
        draft_bytes_base64: "",
        title: platform === "x" ? "" : (over.title ?? ""),
        body: "Mind Atlas の紹介です。くわしくは本文で。",
        sources: [],
        route: {
          persona: "nicchi",
          platform,
          account_ref: "a",
          expected_handle: "h",
          chrome_profile: "p",
        },
        mode: "execute_now",
        content: {},
        content_fingerprint: "",
      })),
    },
  };
}

test("only each request's newest post card shows, unfinished first; finished only under its reply (CO-079)", () => {
  const all = [
    review({
      id: "a1",
      request: "r-atlas",
      createdAt: "2026-10-30T01:00:00Z",
      revision: 1,
    }),
    review({
      id: "a2",
      request: "r-atlas",
      createdAt: "2026-10-30T02:00:00Z",
      revision: 2,
    }),
    review({
      id: "a3",
      request: "r-atlas",
      createdAt: "2026-10-30T03:00:00Z",
      revision: 3,
    }),
    review({
      id: "m1",
      request: "r-manhole",
      createdAt: "2026-10-30T04:00:00Z",
      result: { status: "succeeded", published_count: 1 },
      turnId: "t-done",
    }),
  ];
  const now = Date.parse("2026-10-30T05:00:00Z");
  const elsewhere = reviewsShown(all, "t-other", now);
  assert.deepEqual(
    elsewhere.reviews.map((one) => one.id),
    ["a3"],
  );
  assert.equal(elsewhere.older, 3);
  const underItsReply = reviewsShown(all, "t-done", now);
  assert.deepEqual(
    underItsReply.reviews.map((one) => one.id),
    ["a3", "m1"],
  );
});

test("a post whose request is closed, or left for over a week, does not wait for the owner (CO-128)", () => {
  const closed = {
    ...review({ id: "c", request: "check", createdAt: "2026-11-30T23:41:21Z" }),
    closed: true,
  };
  const left = review({
    id: "l",
    request: "left",
    createdAt: "2026-11-15T13:31:19Z",
    turnId: "t-left",
  });
  const fresh = review({
    id: "f",
    request: "fresh",
    createdAt: "2026-12-04T10:00:00Z",
  });
  const now = Date.parse("2026-12-04T15:00:00Z");
  const all = [closed, left, fresh];
  const ids = (turnId: string) =>
    reviewsShown(all, turnId, now).reviews.map((one) => one.id);
  assert.deepEqual(ids("t-other"), ["f"]);
  assert.equal(reviewsShown(all, "t-other", now).older, 2);
  // Nothing is deleted: it is still under the reply it belongs to.
  assert.deepEqual(ids("t-left"), ["f", "l"]);
  assert.match(reviewHeading(closed), /^【依頼は終了】/u);
});

test("a folded post card says its state, what it is, where it goes, and which request (CO-079)", () => {
  assert.equal(
    reviewHeading(
      review({
        id: "a",
        request: "20261030-openceo-mind-atlas-nao",
        createdAt: "2026-10-30T00:00:00Z",
        revision: 2,
        title: "Mind Atlas を紹介します",
        platforms: ["note", "x"],
        approved: true,
        ownerWords: "note と X に出して",
      }),
    ),
    "【承認済み・投稿待ち】Mind Atlas を紹介します — note・X（依頼 20261030-openceo-mind-atlas-nao・版 2）・社長の依頼",
  );
  assert.match(
    reviewHeading(
      review({
        id: "b",
        request: "r2",
        createdAt: "2026-10-30T00:00:00Z",
        platforms: ["x"],
        result: { status: "succeeded" },
      }),
    ),
    /^【公開済み】Mind Atlas の紹介です。くわしくは本文… — X（依頼 r2・版 1）$/u,
  );
  assert.match(
    reviewHeading(
      review({ id: "c", request: "r3", createdAt: "x", title: "題" }),
    ),
    /^【社長の確認待ち】題/u,
  );
});

// -------------------------------------- pasting a screenshot (CO-080)

test("an image pasted into the box goes with the words; pasted words stay words (CO-080)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  const field = app.find("office__field");
  let prevented = false;
  field.dispatch("paste", {
    clipboardData: {
      files: [],
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => null },
        {
          kind: "file",
          type: "image/png",
          getAsFile: () => ({ type: "image/png", size: 1000 }),
        },
      ],
    },
    preventDefault: () => {
      prevented = true;
    },
  });
  await settle();
  assert.equal(prevented, true);
  assert.deepEqual(app.attachedFiles, ["image/png"]);
  // Words only: the box takes them as usual.
  prevented = false;
  field.dispatch("paste", {
    clipboardData: {
      files: [],
      items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
    },
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
  assert.deepEqual(app.attachedFiles, ["image/png"]);
});

test("CO-092 busy schedules retain question/report access, exact reads and pinned DOM across refresh", () => {
  const app = room();
  const answer = turn({
    id: "answer-A",
    reply: "修復回答Aです。詳細も残ります。",
  });
  const supplement = turn({ id: "answer-Ab", reply: "補足回答です" });
  const entry = {
    turn: answer,
    seen: false,
    pages: [
      {
        id: "report-P",
        kind: "report" as const,
        employeeId: "e1",
        turnId: answer.id,
        title: "修復報告",
        createdAt: answer.finishedAt!,
      },
    ],
  };
  const questions = [
    {
      id: "question-Q",
      title: "修復方法は？",
      source: { origin: "owner" as const },
      answers: [entry, { turn: supplement, seen: true, pages: [] }],
    },
  ];
  const running = turn({
    id: "schedule-S",
    status: "running",
    reply: "",
    said: "（予約していたこと）投稿",
  });
  const employeeView = employee({
    lastTurn: running,
    state: "thinking",
    questions,
    scheduleDigests: [],
  });
  app.show({ ...company([employeeView]), pages: entry.pages });
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /修復回答A/u);
  assert.deepEqual(app.toldSeen, [answer.id]);
  app.choose("報告ページを開く: 修復報告");
  assert.equal(app.work.at(-1), "page:/report/report-P/");
  const original = app.find("office__line").children[0];
  app.show({
    ...company([
      employee({
        ...employeeView,
        lastTurn: turn({ id: "schedule-S2", reply: "今回0本" }),
        state: "idle",
      }),
    ]),
    pages: entry.pages,
  });
  assert.match(app.line(), /修復回答A/u);
  assert.equal(
    app.find("office__line").children[0],
    original,
    "background update keeps DOM and scroll anchor",
  );
  app.show({
    ...company([
      employee({
        ...employeeView,
        lastTurn: turn({
          id: "colleague-C",
          from: "e2",
          reply: "同僚への返答",
        }),
      }),
    ]),
    pages: entry.pages,
  });
  assert.match(app.line(), /修復回答A/u);
  assert.deepEqual(app.toldSeen, [answer.id]);
  closeTalk(app);
  app.show({
    ...company([
      employee({
        ...employeeView,
        questions: [
          {
            ...questions[0]!,
            answers: [
              { ...entry, seen: true },
              { turn: supplement, seen: false, pages: [] },
            ],
          },
        ],
      }),
    ]),
    pages: entry.pages,
  });
  app.office.openCall("reply:e1:answer-A");
  assert.match(
    app.line(),
    /修復回答A/u,
    "even an already-read notification targets its own answer",
  );
});

test("somebody free shows their newest reply, not the oldest one in the answer list (CO-107)", () => {
  const app = room();
  // 10/17: a reply about a stopped check, never answered by the owner.
  const old = turn({
    id: "t-1017",
    said: "フォルダを作って",
    reply:
      "社長、「sato」フォルダの場所を探そうとしたんですが、その確認が止められてしまいました。",
    startedAt: "2026-10-17T03:38:00.000Z",
    finishedAt: "2026-10-17T03:39:05.000Z",
  });
  const earlier = turn({
    id: "t-1107a",
    said: "改善メモを書いて",
    reply: "書き始めました。",
    startedAt: "2026-11-07T13:59:00.000Z",
    finishedAt: "2026-11-07T14:00:00.000Z",
  });
  const newest = turn({
    id: "t-1107b",
    said: "改善メモを書いて",
    reply: "11/08 の改善メモに書きました。",
    startedAt: "2026-11-07T14:10:00.000Z",
    finishedAt: "2026-11-07T14:13:02.000Z",
  });
  const thread = (id: string, ...turns: TurnView[]) => ({
    id,
    title: turns[0]!.said,
    source: { origin: "owner" as const },
    answers: turns.map((one) => ({ turn: one, seen: true, pages: [] })),
  });
  app.show(
    company([
      employee({
        lastTurn: newest,
        lastTurnSeen: true,
        // As the server orders them: the newest question first, each
        // question's answers oldest first.
        questions: [thread("t-1107a", earlier, newest), thread("t-1017", old)],
        scheduleDigests: [],
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /11\/08 の改善メモに書きました/u);
  assert.doesNotMatch(app.line(), /sato/u);

  // The reply badge reads unread answers in arrival order, across threads.
  const unread = room();
  unread.show(
    company([
      employee({
        lastTurn: newest,
        questions: [
          {
            ...thread("t-1107a", earlier, newest),
            answers: [
              { turn: earlier, seen: false, pages: [] },
              { turn: newest, seen: false, pages: [] },
            ],
          },
          {
            ...thread("t-1017", old),
            answers: [{ turn: old, seen: false, pages: [] }],
          },
        ],
        scheduleDigests: [],
      }),
    ]),
  );
  const openUnread = () =>
    unread
      .find("office__alerts")
      .children.find((entry) => entry.textContent.startsWith("返事アリ"))!
      .click();
  openUnread();
  assert.match(unread.line(), /sato/u);
  openUnread();
  assert.match(unread.line(), /書き始めました/u);
  openUnread();
  assert.match(unread.line(), /11\/08 の改善メモに書きました/u);
});

test("the answer list says something is new only when it is, in local time (CO-092)", () => {
  const app = room();
  const answer = turn({
    id: "answer-A",
    reply: "修復回答Aです。",
    finishedAt: "2026-11-06T10:09:00.000Z",
  });
  const question = {
    id: "question-Q",
    title: "修復方法は？",
    source: { origin: "owner" as const },
    answers: [{ turn: answer, seen: false, pages: [] }],
  };
  const view = employee({
    lastTurn: answer,
    questions: [question],
    scheduleDigests: [],
  });
  app.show(company([view]));
  app.office.tap(DESK.x, DESK.y);
  // The note and the list sit under the reply, in the same talk line.
  const texts = (): string =>
    app
      .find("office__line")
      .descendants()
      .map((one) => one.textContent)
      .join("\n");
  assert.match(texts(), /自動更新で切り替わりません/u);
  assert.doesNotMatch(texts(), /\d{4}-\d\d-\d\dT\d\d:\d\d/u);
  // Every refresh brings the same view again: nothing new to say.
  app.show(company([view]));
  assert.match(texts(), /自動更新で切り替わりません/u);
  const later = turn({ id: "answer-B", reply: "補足です" });
  app.show(
    company([
      employee({
        ...view,
        questions: [
          {
            ...question,
            answers: [
              ...question.answers,
              { turn: later, seen: false, pages: [] },
            ],
          },
        ],
      }),
    ]),
  );
  assert.match(texts(), /新しい回答か定期予定の記録があります/u);
  assert.match(app.line(), /修復回答A/u, "the opened answer stays");
});

test("out of credit, only the failure that says so is news, and the rest are read with one press (ADR 0178)", () => {
  const app = room();
  const failed = (id: string, minute: number, error: string): TurnView =>
    turn({
      id,
      status: "failed",
      reply: "",
      error,
      startedAt: `2026-12-17T01:${String(minute).padStart(2, "0")}:00.000Z`,
      finishedAt: `2026-12-17T01:${String(minute).padStart(2, "0")}:02.000Z`,
    });
  const older = failed("f1", 1, "うまく答えられませんでした（API Error: 402）");
  const old = failed("f2", 2, "うまく答えられませんでした（API Error: 402）");
  const credit = failed(
    "f3",
    3,
    "派遣元の残高が切れています（DeepSeek・deepseek-flash）。入金するか、社員管理の「モデル」で別のモデルに変えてください。",
  );
  app.show(
    company([
      employee({
        lastTurn: credit,
        outOfCredit: true,
        questions: [
          {
            id: "q",
            title: "知らせ",
            source: { origin: "system" as const },
            answers: [older, old, credit].map((one) => ({
              turn: one,
              seen: false,
              pages: [],
            })),
          },
        ],
        scheduleDigests: [],
      }),
    ]),
  );
  const unreadAlert = () =>
    app
      .find("office__alerts")
      .children.find((entry) => entry.textContent.startsWith("返事アリ"));
  // One call: the failure that says what to do.
  unreadAlert()!.click();
  assert.match(app.line(), /派遣元の残高が切れています/u);
  assert.equal(unreadAlert(), undefined, "the failures before it do not call");
  run(app, 0.2);
  assert.ok(
    labelOf(app).some((one) => one.endsWith(LINES.company.status.noCredit)),
  );

  // The two before it are still unread in the list: one press reads both.
  const readAll = app
    .find("office__line")
    .descendants()
    .find((one) => one.textContent === "未読 2件をまとめて既読にする");
  assert.ok(readAll, "the list offers to read them all");
  readAll.click();
  assert.ok(app.seen.has("f1") && app.seen.has("f2"));
});

// ------------------------------------------------------- a longer room

/** Sixty employees, ids e1… in hiring order. */
const sixty = (): EmployeeView[] =>
  Array.from({ length: 60 }, (_, at) =>
    employee({ id: `e${String(at + 1)}`, name: `社員${String(at + 1)}` }),
  );

test("a room made longer holds fifty more desks below, with the door at the bottom (ADR 0149)", () => {
  const app = room();
  app.show({ ...company(sixty()), roomExtra: 1 });
  run(app, 1);
  const map = app.office.currentMap();
  assert.equal(map.rows.length, 40);
  assert.equal(map.rows[39], WORLD.maps.office.rows[19]);
  assert.equal(map.rows[19], `#${".".repeat(18)}#`);
  assert.equal(map.objects.find((one) => one.id === "door")?.y, 39);
  // Everybody has a desk; the fifty-first and after sit in the added room,
  // and the first fifty where they always did.
  const desks = map.objects.filter((one) => one.id === "desk");
  assert.equal(desks.length, 60);
  assert.ok(app.office.spotOf("e51").y > 20);
  assert.ok(app.office.spotOf("e50").y < 19);
  // Without the added room, the same company fills the first and no more.
  const one = room();
  one.show(company(sixty()));
  run(one, 1);
  assert.equal(one.office.currentMap().rows.length, 20);
  assert.equal(
    one.office.currentMap().objects.filter((it) => it.id === "desk").length,
    50,
  );
});

test("the long room scrolls by wheel and finger, half a screen past either end, and a room that fits does not (ADR 0149)", async () => {
  const app = room();
  app.show({ ...company(sixty()), roomExtra: 1 });
  const clock = { now: 0 };
  run(app, 1, clock);
  assert.equal(app.office.camera().y, 0);
  const stage = app.find("office__stage");
  stage.dispatch("wheel", { deltaY: 160, preventDefault: () => undefined });
  assert.equal(app.office.camera().y, 160);
  app.office.scrollBy(10_000);
  assert.equal(app.office.camera().y, 40 * 16 - 160);
  app.office.scrollBy(-10_000);
  assert.equal(app.office.camera().y, -160);
  app.office.scrollBy(160);
  // A finger sliding up on somebody's desk moves the view, not their seat.
  const desk = app.office
    .currentMap()
    .objects.find((one) => one.id === "desk" && one.y > 20);
  assert.ok(desk);
  const before = app.office.camera().y;
  const screenY = (desk.y + 0.5) * 16 - before;
  const touch = {
    pointerId: 1,
    pointerType: "touch",
    clientX: (desk.x + 0.5) * 16,
    preventDefault: () => undefined,
  };
  stage.dispatch("pointerdown", { ...touch, clientY: screenY, timeStamp: 0 });
  stage.dispatch("pointermove", {
    ...touch,
    clientY: screenY - 80,
    timeStamp: 40,
  });
  stage.dispatch("pointerup", {
    ...touch,
    clientY: screenY - 80,
    timeStamp: 80,
  });
  await settle();
  assert.equal(app.office.camera().y, before + 80);
  assert.deepEqual(
    app.work.filter((one) => one.startsWith("move:")),
    [],
  );
  // The first room alone fits the screen: nothing scrolls it.
  const fits = room();
  fits.show(company([employee()]));
  run(fits, 1);
  fits.office.scrollBy(100);
  fits
    .find("office__stage")
    .dispatch("wheel", { deltaY: 160, preventDefault: () => undefined });
  assert.equal(fits.office.camera().y, 0);
});

test("whoever begins to speak comes to the middle of the long room in half a second (ADR 0149)", () => {
  const app = room();
  app.show({ ...company(sixty()), roomExtra: 1 });
  const clock = { now: 0 };
  run(app, 1, clock);
  const at = app.office.spotOf("e55");
  app.office.tap(at.x, at.y - 0.3);
  assert.match(app.find("office__speaker").textContent, /社員55/u);
  const middle = at.y * 16 - 16 * 0.35 - 160;
  // On its way after a quarter of a second, there after half.
  run(app, 0.25, clock);
  const halfway = app.office.camera().y;
  assert.ok(halfway > 0 && halfway < middle, String(halfway));
  run(app, 0.3, clock);
  assert.ok(Math.abs(app.office.camera().y - middle) < 0.5);
});

/** The menu's 部屋を拡張する, from wherever the owner is (ADR 0149). */
function openRoomSize(app: Room): void {
  openMenuRow(app, "roomSize");
}

function openMenuRow(app: Room, row: string): void {
  for (let tries = 0; tries < 3 && !app.office.menu.open; tries += 1)
    app.office.pressB();
  app.office.menuPick(menuRow(app, row));
}

test("the menu makes the room longer, and shorter only once no desk stands in the rows that go (ADR 0149)", async () => {
  const app = room();
  const people = [employee({ id: "e1" }), employee({ id: "e2", name: "ミナ" })];
  app.show(company(people));
  run(app, 1);
  openRoomSize(app);
  assert.match(app.line(), /いまの部屋は 1 部屋ぶん（机 50 人分）/u);
  assert.deepEqual(
    app.choices().map((one) => one.textContent),
    ["+1", "+2", "+3"],
  );
  app.choose("+1");
  await settle();
  assert.deepEqual(app.work, ["room:1"]);
  assert.equal(app.office.currentMap().rows.length, 40);
  assert.match(app.line(), /2 部屋ぶん（机 100 人分）/u);
  // ミナ's seat moved into the added rows: the room may not lose them.
  app.show({
    ...company(people),
    roomExtra: 1,
    layout: { "seat:e2": { x: 4, y: 30 } },
  });
  openRoomSize(app);
  assert.deepEqual(
    app.choices().map((one) => one.textContent),
    ["+1", "+2", "+3", "-1"],
  );
  app.choose("-1");
  await settle();
  assert.deepEqual(app.work, ["room:1"]);
  assert.equal(
    app.line(),
    "机をそのエリアからなくしてください。\n（ミナの机）",
  );
  // Moved back into the first room, the room may be shorter again.
  app.show({
    ...company(people),
    roomExtra: 1,
    layout: { "seat:e2": { x: 4, y: 17 } },
  });
  openRoomSize(app);
  app.choose("-1");
  await settle();
  assert.deepEqual(app.work, ["room:1", "room:0"]);
  assert.equal(app.office.currentMap().rows.length, 20);
});

test("fifty-one employees cannot fit a room shortened back to one (ADR 0149)", async () => {
  const app = room();
  const many = sixty().slice(0, 51);
  // The fifty-first sits in the first room, moved there by the owner.
  app.show({
    ...company(many),
    roomExtra: 1,
    layout: { "seat:e51": { x: 4, y: 17 } },
  });
  run(app, 1);
  openRoomSize(app);
  app.choose("-1");
  await settle();
  assert.deepEqual(app.work, []);
  assert.equal(
    app.line(),
    "机をそのエリアからなくしてください。\n社員が 51 人いて、短くした部屋の机は 50 人分です。",
  );
});

test("a desk opens whoever sits at it, the same as touching them, even while they are away from it (ADR 0149)", () => {
  const app = room();
  const people = [employee(), employee({ id: "e2", name: "ミナ" })];
  app.show(company(people));
  const clock = { now: 0 };
  run(app, 1, clock);
  const desk = app.office
    .currentMap()
    .objects.find((one) => one.id === "desk" && one.label.includes("ミナ"))!;
  app.office.tap(desk.x + 0.5, desk.y + 0.5);
  // The greeting is picked at random; who speaks and what may be chosen
  // are the same.
  const fromDesk = {
    speaker: app.find("office__speaker").textContent,
    choices: app.choices().map((one) => one.textContent),
  };
  closeTalk(app);
  const at = app.office.spotOf("e2");
  app.office.tap(at.x, at.y - 0.3);
  assert.deepEqual(fromDesk, {
    speaker: app.find("office__speaker").textContent,
    choices: app.choices().map((one) => one.textContent),
  });
  assert.match(fromDesk.speaker, /^ミナ/u);
  // Asleep or out walking, they are still reached by their desk.
  app.show(
    company([
      employee(),
      employee({
        id: "e2",
        name: "ミナ",
        resting: { until: "2026-10-04T09:00:00.000Z" },
      }),
    ]),
  );
  run(app, 5, clock);
  closeTalk(app);
  app.office.tap(desk.x + 0.5, desk.y + 0.5);
  assert.match(app.find("office__speaker").textContent, /^ミナ/u);
});

// -------------------------------------------------- a booked restart

test("the menu books a restart for when everybody stops, marks it, and takes it back (ADR 0150)", async () => {
  const app = room();
  app.show({ ...company([employee()]), restart: { reserved: false } });
  run(app, 0.2);
  const open = () => {
    for (let tries = 0; tries < 3 && !app.office.menu.open; tries += 1)
      app.office.pressB();
    app.office.menuPick(menuRow(app, "restartReserve"));
  };
  open();
  assert.equal(
    app.line(),
    "AI社員の作業が全員止まった瞬間に、OpenCEOを再起動します。よろしいですか？",
  );
  assert.deepEqual(
    app.choices().map((one) => one.textContent),
    ["YES", "NO"],
  );
  app.choose("YES");
  await settle();
  assert.deepEqual(app.work, ["restart:true"]);
  assert.match(app.line(), /再起動を予約しました/u);
  run(app, 0.2);
  assert.ok(
    app
      .find("office__alerts")
      .children.some((one) => one.textContent.startsWith("再起動予約中")),
  );
  // Booked, the same item offers to take it back.
  open();
  assert.match(app.line(), /予約を取り消しますか/u);
  app.choose("予約を取り消す");
  await settle();
  assert.deepEqual(app.work, ["restart:true", "restart:false"]);
  run(app, 0.2);
  assert.ok(
    !app
      .find("office__alerts")
      .children.some((one) => one.textContent.startsWith("再起動予約中")),
  );
  // NO books nothing.
  open();
  app.choose("NO");
  await settle();
  assert.deepEqual(app.work, ["restart:true", "restart:false"]);
});

test("where OpenCEO cannot restart itself, the menu's 再起動予約 says so (ADR 0150)", () => {
  const app = room();
  app.show(company([employee()]));
  app.office.pressB();
  app.office.menuPick(menuRow(app, "restartReserve"));
  assert.equal(app.line(), "この画面からは再起動を予約できません。");
  assert.deepEqual(app.work, []);
});

test("a decision an employee asked for is a mark and a card whose buttons answer it (ADR 0153)", async () => {
  const app = room();
  app.show({
    ...company([employee()]),
    decisions: [
      {
        id: "d1",
        employeeId: "e1",
        name: "ソラ",
        question: "X の投稿を再開しますか？",
        options: ["再開する", "待つ"],
        defaultOption: 1,
        deadline: "2026-11-07T02:00:00.000Z",
      },
    ],
  });
  const mark = app
    .find("office__alerts")
    .children.find((one) => one.textContent === "判断 1") as
    (Element & { click(): void }) | undefined;
  assert.ok(mark, "the room shows the decision");
  mark.click();
  assert.match(app.line(), /ソラが決めてほしいこと/u);
  assert.match(app.line(), /X の投稿を再開しますか？/u);
  assert.match(app.line(), /答えがなければ「待つ」で進みます/u);
  app.choose("再開する");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(app.work, ["decision:d1:0"]);
  assert.match(app.line(), /「再開する」と伝えました/u);
  // Opened from a notification, it is the same card.
  app.show({
    ...company([employee()]),
    decisions: [
      {
        id: "d2",
        employeeId: "e1",
        name: "ソラ",
        question: "note も止めますか？",
        options: ["止める", "続ける"],
        defaultOption: 1,
        deadline: "2026-11-07T02:00:00.000Z",
      },
    ],
  });
  app.office.openCall("decision:e1:d2");
  assert.match(app.line(), /note も止めますか？/u);
  // One that leads outside says that it waits, not a default (ADR 0175).
  app.show({
    ...company([employee()]),
    decisions: [
      {
        id: "d3",
        employeeId: "e1",
        name: "ソラ",
        question: "記事を公開しますか？",
        options: ["公開する", "待つ"],
        defaultOption: 1,
        deadline: "2026-11-07T02:00:00.000Z",
        waits: true,
      },
    ],
  });
  app.office.openCall("decision:e1:d3");
  assert.match(app.line(), /過ぎても、答えがあるまで止めて待ちます/u);
  assert.doesNotMatch(app.line(), /答えがなければ/u);
});

test("the decisions that went on with their default are listed in the menu (ADR 0175)", () => {
  const app = room();
  app.show({ ...company([employee()]), defaulted: [] });
  openMenuRow(app, "defaulted");
  assert.equal(app.line(), LINES.defaulted.empty);
  closeTalk(app);
  app.show({
    ...company([employee()]),
    defaulted: [
      {
        id: "d1",
        name: "ソラ",
        project: "記事",
        question: "題は案Aにしますか？",
        answer: "案A",
        at: "2026-11-07T02:00:00.000Z",
      },
    ],
  });
  openMenuRow(app, "defaulted");
  assert.match(app.line(), /ソラ［記事］：題は案Aにしますか？ → 「案A」/u);
});

test("an account waiting for the owner's own check is a red mark and a card whose button lifts it (ADR 0154)", async () => {
  const app = room();
  const held = {
    account: "x/example",
    reason: "Xの人間確認の画面が出た",
    since: "2026-12-07T14:31:40.000Z",
    employeeId: "e1",
    name: "ソラ",
  };
  app.show({ ...company([employee()]), accountHolds: [held] });
  const mark = app
    .find("office__alerts")
    .children.find((one) => one.textContent === "確認待ちのアカウント 1") as
    (Element & { click(): void; className: string }) | undefined;
  assert.ok(mark, "the room shows the held account");
  assert.match(mark.className, /office__alert--urgent/u);
  mark.click();
  assert.match(app.line(), /x\/example を止めています/u);
  assert.match(
    app.line(),
    /ソラの仕事で「Xの人間確認の画面が出た」が出ました/u,
  );
  assert.match(app.line(), /スマホのXアプリでこのアカウントにログインすると/u);
  app.choose(LINES.hold.lift);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(app.work, ["lift:x/example"]);
  assert.match(app.line(), /x\/example の止めを外しました/u);
  assert.match(app.line(), /自動では始まりません/u);
  assert.equal(
    app
      .find("office__alerts")
      .children.some((one) => one.textContent === "確認待ちのアカウント 1"),
    false,
  );
  // Opened from a notification, it is the same card.
  app.show({ ...company([employee()]), accountHolds: [held] });
  app.office.openCall("hold:openceo:x/example");
  assert.match(app.line(), /x\/example を止めています/u);
});

test("the owner makes somebody an autonomous employee, sets how they are woken, and sets them back (ADR 0153)", async () => {
  const app = room();
  app.show(company([employee()]));
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.autonomy);
  // A waiting employee: what changes, and that waking approves nothing.
  assert.match(app.line(), /ソラは指示待ち社員です/u);
  assert.match(app.line(), /2時間ごとに起こし/u);
  assert.match(app.line(), /社長の承認ではありません/u);
  assert.match(app.line(), /役割がまだ決まっていません/u);
  app.choose(LINES.company.autonomyStart);
  await settle();
  assert.deepEqual(app.work, ['autonomy:e1:{"on":true}']);
  assert.match(app.line(), /ソラは自律的社員です/u);
  assert.match(app.line(), /起こす間隔: 2時間/u);
  assert.match(app.line(), /1日の上限: 500,000 トークン（今日 0）/u);
  assert.match(app.line(), /起こさない時間: 22:00〜07:00/u);
  assert.match(app.line(), /完了の条件: （まだ書かれていません）/u);

  app.choose(LINES.company.autonomyInterval);
  assert.match(app.line(), /どのくらいの間隔で/u);
  app.choose("30分");
  await settle();
  assert.match(app.line(), /起こす間隔: 30分/u);
  app.choose(LINES.company.autonomyTokens);
  app.choose("1,000,000");
  await settle();
  assert.match(app.line(), /1日の上限: 1,000,000 トークン/u);
  app.choose(LINES.company.autonomyQuiet);
  app.choose(LINES.company.autonomyQuietNone);
  await settle();
  assert.match(app.line(), /起こさない時間: なし/u);
  // What done looks like goes through the text box.
  app.choose(LINES.company.autonomyDone);
  const field = app.find("office__field") as Element & { value: string };
  field.value = "下書きが3本そろう";
  app.find("office__send").click();
  await settle();
  assert.match(app.line(), /完了の条件: 下書きが3本そろう/u);
  app.choose(LINES.company.autonomyStop);
  await settle();
  assert.match(app.line(), /ソラは指示待ち社員です/u);
  assert.deepEqual(app.work.slice(1), [
    'autonomy:e1:{"everyMinutes":30}',
    'autonomy:e1:{"dailyTokens":1000000}',
    'autonomy:e1:{"quiet":null}',
    'autonomy:e1:{"doneWhen":"下書きが3本そろう"}',
    'autonomy:e1:{"on":false}',
  ]);
});

test("an autonomous employee's card shows today's use and the last line they reported (ADR 0153)", () => {
  const app = room();
  app.show(
    company([
      employee({
        role: { title: "記事担当", mission: "記事を出す", reportsTo: "owner" },
        autonomy: {
          on: true,
          everyMinutes: 240,
          dailyTokens: 500_000,
          quiet: { from: "22:00", to: "07:00" },
          doneWhen: "下書きが3本そろう",
          spentToday: 12_345,
          lastLine: {
            at: "2026-11-07T03:00:00.000Z",
            line: "下書きを1本進めました",
          },
        },
      }),
    ]),
  );
  app.office.tap(DESK.x, DESK.y);
  app.choose(LINES.company.manage);
  app.choose(LINES.company.autonomy);
  assert.match(app.line(), /起こす間隔: 4時間/u);
  assert.match(app.line(), /今日 12,345/u);
  assert.match(app.line(), /最後の報告: .* 下書きを1本進めました/u);
  assert.doesNotMatch(app.line(), /役割がまだ決まっていません/u);
});

test("the morning or evening report is a mark and three lines; shown is read (ADR 0153)", async () => {
  const digest = {
    id: "20261106T230000000Z",
    at: "2026-11-06T23:00:20.000Z",
    title: "朝の報告（11/07 08:00）",
    lines: [
      "進んだこと: 依頼1件（ソラ「記事を書いて」）",
      "止まっていること: なし",
      "社長に要ること: 判断1件（ソラ「X の投稿を再開しますか？」）",
    ] as const,
    counts: [1, 0, 1] as const,
  };
  const marked = (app: ReturnType<typeof room>) =>
    app
      .find("office__alerts")
      .children.find((one) => one.textContent === LINES.alerts.digest) as
      (Element & { click(): void }) | undefined;
  const app = room();
  app.show({ ...company([employee()]), digest });
  const mark = marked(app);
  assert.ok(mark, "the room shows that there is a report");
  mark.click();
  assert.equal(app.line(), digest.lines.join("\n"));
  assert.equal(app.find("office__speaker").textContent, digest.title);
  await settle();
  assert.deepEqual(app.work, [`digest-read:${digest.id}`]);
  assert.equal(marked(app), undefined, "read, the mark is gone");

  // Opened from a notification, it is the same three lines; one that was
  // read already opens nothing.
  const other = room();
  other.show({ ...company([employee()]), digest });
  other.office.openCall(`digest:openceo:${digest.id}`);
  assert.equal(other.line(), digest.lines.join("\n"));
  await settle();
  assert.deepEqual(other.work, [`digest-read:${digest.id}`]);
  other.office.openCall(`digest:openceo:${digest.id}`);
  await settle();
  assert.deepEqual(other.work, [`digest-read:${digest.id}`]);
});

for (const [agency, label, recipient] of [
  ["chatgpt-dot", "ChatGPT dot", "dot"],
  ["claude-duet", "Claude Duet", "Duet"],
] as const) {
  test(
    agency +
      ": explicit mailbox opening uses the latest answer while the conversation stays pinned",
    () => {
      const app = room();
      const first = turn({
        id: "first",
        reply: "一件目の回答",
        status: "completed",
        system: true,
      });
      const second = turn({
        id: "second",
        reply: "二件目の回答",
        status: "completed",
        system: true,
      });
      const question = (answer: typeof first) => ({
        id: "question-" + answer.id,
        title: "相談",
        source: { origin: "owner" as const },
        answers: [{ turn: answer, seen: false, pages: [] }],
      });
      const one = employee({
        agency,
        tool: "outside",
        mailbox: "/example/mailbox",
        lastTurn: first,
        outsideAnswer: first,
        questions: [question(first)],
      });
      app.show(company([one]));
      app.office.tap(DESK.x, DESK.y);
      assert.match(app.line(), /一件目の回答/u);
      app.show(
        company([
          {
            ...one,
            lastTurn: second,
            outsideAnswer: second,
            questions: [question(first), question(second)],
          },
        ]),
      );
      assert.match(
        app
          .find("office__line")
          .descendants()
          .map((item) => item.textContent)
          .join(""),
        /新しい回答か定期予定の記録があります/u,
      );
      assert.match(app.line(), /一件目の回答/u);
      app.choose("受け箱・直近の回答");
      assert.match(app.line(), /二件目の回答/u);
      assert.doesNotMatch(app.line(), /一件目の回答/u);
    },
  );

  test(
    agency + ": the owner chooses a mailbox instead of a model",
    async () => {
      const app = room();
      app.show(company([]));
      app.office.pressB();
      const hire =
        app.office
          .menuScreen()
          ?.rows.findIndex((row) => row.into?.id === "hire") ?? -1;
      app.office.menuPick(hire);
      app.office.pressB(); // closes the announcement

      const first = app.office.currentMap().people[0];
      assert.ok(first);
      app.office.tap(first.x, first.y);
      app.choose(LINES.hire.take);

      app.choose("外の社員（" + label + "）");
      if (agency === "claude-duet")
        assert.match(app.line(), /会社 API.*社長扱い.*専用の受け箱/u);

      const field = app.find("office__field") as Element & { value: string };
      field.value = "/example/mailbox";
      app.find("office__send").click();
      app.choose(LINES.hire.yes);
      await settle();
      assert.equal(app.hired[0]?.agency, agency);
      assert.equal(app.hired[0]?.tool, "outside");
      assert.equal(app.hired[0]?.mailbox, "/example/mailbox");
      assert.equal(app.hired[0]?.model, undefined);
      assert.match(app.line(), /途中経過・承認・停止・使用量/u);
      assert.match(app.line(), /outbox/u);
    },
  );

  test(
    agency +
      ": the mailbox shows the latest answer separately from a new receipt and copies only the guide",
    async () => {
      const copied: string[] = [];
      const app = room({
        copyText: async (text) => {
          copied.push(text);
        },
      });
      const one = employee({
        agency,
        tool: "outside",
        mailbox: "/example/mailbox",
        outsideAnswer: turn({
          id: "result",
          status: "completed",
          reply: "前の相談への回答",
          system: true,
        }),
        lastTurn: turn({
          id: "receipt",
          status: "completed",
          reply: "受け箱に入れました。",
        }),
      });
      app.show(company([one]));
      app.office.tap(DESK.x, DESK.y);
      app.choose("受け箱・直近の回答");
      assert.match(app.line(), /前の相談への回答/u);
      app.choose("受け箱の場所をコピー");
      await settle();
      app.choose(recipient + " への文をコピー");
      await settle();
      assert.equal(copied[0], one.mailbox);
      if (agency === "claude-duet") {
        assert.match(app.line(), /会社 API.*社長扱い/u);
        assert.match(
          copied[1] ?? "",
          /Remote Control.*受け箱「\/example\/mailbox」.*Claude Code.*中止.*会社 API を使わず/u,
        );
      }
      assert.match(copied[1] ?? "", /権限や承認ではありません/u);
      assert.match(copied[1] ?? "", /outbox/u);
      assert.doesNotMatch(copied[1] ?? "", /前の相談への回答/u);
    },
  );
}

for (const agency of ["chatgpt-dot", "claude-duet"] as const) {
  test(
    "CO-228 " +
      agency +
      " seat uses the request notice without saying the whole seat has stopped",
    (t) => {
      const app = room();
      t.after(() => app.office.destroy());
      const receipt = turn({
        id: "req",
        reply: "社長の確認待ちの下書きです。未送信・本人未受理です。",
      });
      const error =
        agency === "chatgpt-dot"
          ? "本人の会話で依頼を拒否しました。"
          : "社長が下書きを取り消しました。";
      const result = turn({
        id: "outside-req",
        outsideRequestId: receipt.id,
        runId: null,
        system: true,
        status: "failed",
        error,
      });
      const e = employee({
        tool: "outside",
        agency,
        state: "failed",
        lastTurn: result,
        questions: [
          {
            id: "thread",
            title: "架空の依頼",
            source: { origin: "owner" },
            answers: [
              { turn: receipt, seen: true, pages: [] },
              { turn: result, seen: false, pages: [] },
            ],
          },
        ],
      });
      app.show({
        ...company([e], "recorded"),
        nativeConversations: true,
        viewer: "pc",
      });
      app.office.tap(DESK.x, DESK.y);
      run(app, 0.2);
      const visible = app
        .find("office__labels")
        .children.filter((el) => !el.hidden);
      const seat = visible.find((el) =>
        el.getAttribute("aria-label")?.startsWith(e.name + "："),
      );
      assert.ok(seat, "the opened seat must have an accessible description");
      assert.match(seat.getAttribute("aria-label") ?? "", /依頼結果を確認/u);
      assert.equal(seat.getAttribute("title"), seat.getAttribute("aria-label"));
      assert.doesNotMatch(seat.textContent, /失敗して止まっている/u);
      assert.ok(
        app.line().includes(error),
        "the individual result stays in the conversation",
      );
      assert.equal(app.office.activityOf(e.id), "native_request_result");
    },
  );
}
test("CO-228 some failed results really are unknown or work failures and must still warn", (t) => {
  const app = room();
  t.after(() => app.office.destroy());
  const notice = turn({
    id: "outside-unknown-req",
    outsideRequestId: "req",
    status: "failed",
    error: "送信結果が不明です。再送せず同じIDを照合してください。",
    system: true,
  });
  const e = employee({
    tool: "outside",
    agency: "claude-duet",
    state: "failed",
    lastTurn: notice,
  });
  const show = (one: EmployeeView, native = true) =>
    app.show({
      ...company([one], "recorded"),
      nativeConversations: native,
      viewer: "pc",
    });
  show(e);
  const clock = { now: 0 };
  run(app, 0.2, clock);
  const seat = app
    .find("office__labels")
    .children.find(
      (el) =>
        !el.hidden && el.getAttribute("aria-label")?.startsWith(e.name + "："),
    );
  assert.match(seat?.getAttribute("aria-label") ?? "", /結果不明.*再送禁止/u);
  app.office.tap(DESK.x, DESK.y);
  assert.match(app.line(), /送信結果が不明.*再送せず/u);
  const failed = turn({
    status: "failed",
    error: "ローカル処理で失敗しました。",
    runId: "real-run",
  });
  show(employee({ state: "failed", lastTurn: failed }));
  assert.equal(app.office.activityOf(e.id), "failed");
  show({ ...e, lastTurn: failed });
  assert.equal(app.office.activityOf(e.id), "failed");
  show({
    ...e,
    lastTurn: turn({
      status: "failed",
      error: "本人への依頼を記録できませんでした。",
    }),
  });
  assert.equal(app.office.activityOf(e.id), "native_request_failed");
  show(e, false);
  assert.equal(app.office.activityOf(e.id), "failed");
  show({ ...e, state: "unavailable", reachable: false, reason: "休止中" });
  assert.equal(app.office.activityOf(e.id), "unavailable");
});

test("native seats immediately mount one private panel, suppress legacy instructions and release on close", () => {
  const seen: string[] = [];
  const app = room({
    desk: (target) => {
      seen.push(target);
      return () => seen.push("closed");
    },
  });
  const a = employee({
    tool: "outside",
    agency: "chatgpt-dot",
    mailbox: "example",
  });
  const view = {
    ...company([a]),
    nativeConversations: true,
    viewer: "pc" as const,
  };
  app.show(view);
  app.office.tap(DESK.x, DESK.y);
  assert.deepEqual(seen, [a.id]);
  assert.equal(app.find("office__native").hidden, false);
  assert.ok(!app.choices().some((b) => b.textContent.includes("受け箱")));
  app.show(view);
  assert.equal(seen.length, 1);
  closeTalk(app);
  assert.deepEqual(seen, [a.id, "closed"]);
  app.show({ ...view, viewer: "phone" });
  app.office.tap(DESK.x, DESK.y);
  assert.equal(app.find("office__native").hidden, true);
  app.office.destroy();
});

test("native desk reconciles only the visible receipt without a company refresh", () => {
  let update: (id: string) => void = () => {};
  const app = room({
    desk: (_, receive) => {
      update = (id) =>
        receive([
          { id, state: "answered", answer: "本人からの返事", error: "" },
        ]);
      return () => {};
    },
  });
  const a = employee({
    tool: "outside",
    agency: "chatgpt-dot",
    mailbox: "example",
    lastTurn: turn({
      id: "receipt",
      status: "completed",
      reply: "社長の確認待ちの下書きです。未送信・本人未受理です。",
    }),
  });
  const view = {
    ...company([a]),
    nativeConversations: true,
    viewer: "pc" as const,
  };
  app.show(view);
  app.office.tap(DESK.x, DESK.y);
  update("different");
  assert.doesNotMatch(app.line(), /本人からの返事|未送信/u);
  update("receipt");
  assert.match(app.line(), /本人からの返事/u);
  app.show(view);
  assert.match(app.line(), /本人からの返事/u);
  app.office.destroy();
});

for (const agency of ["chatgpt-dot", "claude-duet"] as const) {
  test(
    agency +
      " labels mailbox history before loading, keeps seen state and pins the selected answer",
    () => {
      let receive: (
        items: { id: string; state: string; answer: string; error: string }[],
        screen?: boolean,
      ) => void = () => {};
      const app = room({
        desk: (_, update) => {
          receive = update;
          return () => {};
        },
      });
      const receipt = turn({ id: "legacy", reply: "受け箱に入れました。" });
      const result = turn({
        id: "outside-legacy",
        outsideRequestId: receipt.id,
        reply: "古い回答",
        system: true,
        finishedAt: "2026-10-04T00:01:00Z",
      });
      const a = employee({
        agency,
        tool: "outside",
        lastTurn: result,
        outsideAnswer: result,
        questions: [
          {
            id: "q",
            title: "過去の質問",
            source: { origin: "owner" },
            answers: [
              { turn: receipt, seen: true, pages: [] },
              { turn: result, seen: false, pages: [] },
            ],
          },
        ],
      });
      const view = {
        ...company([a]),
        nativeConversations: true,
        viewer: "pc" as const,
      };
      app.show(view);
      app.office.tap(DESK.x, DESK.y);
      assert.match(app.line(), /以前の受け箱の履歴\n古い回答/u);
      assert.match(
        app.line(),
        agency === "chatgpt-dot"
          ? /親 Dot の確認時点.*即時配送/u
          : /Duet の受付状況を確認中/u,
      );
      assert.ok(app.seen.has(result.id));
      assert.ok(!app.seen.has(receipt.id));
      const told = app.toldSeen.slice();
      if (agency === "claude-duet") {
        receive([], true);
        assert.match(app.line(), /Duet の窓口/u);
        assert.doesNotMatch(app.line(), /貼り付けて送信/u);
        receive([], false);
        assert.match(app.line(), /Claude Duet 本人に貼り付けて送信/u);
      }
      receive([{ id: "new", answer: "別件", state: "answered", error: "" }]);
      receive([]);
      assert.deepEqual(app.toldSeen, told);
      assert.ok(
        app.choices().some((b) => b.textContent === "これまでの話・社員管理"),
      );
      assert.ok(
        app
          .find("office__line")
          .descendants()
          .some((item) =>
            item.textContent.includes("以前の受け箱の履歴・古い回答"),
          ),
      );
      app.fail("OpenCEO のサーバーに届きません。");
      assert.doesNotMatch(app.line(), /本人の回答|別件/u);
      app.show({ ...view, nativeConversations: false });
      assert.match(app.line(), /古い回答/u);
      assert.doesNotMatch(app.line(), /以前の受け箱|即時配送|本人に貼り付け/u);
      app.office.destroy();
    },
  );
  test(
    agency +
      " resolves a projected answer by its request id, never a different response or an expired panel",
    () => {
      let receive: (
        items: { id: string; state: string; answer: string; error: string }[],
      ) => void = () => {};
      const app = room({
        desk: (_, update) => {
          receive = update;
          return () => {};
        },
      });
      const result = turn({
        id: "outside-current",
        outsideRequestId: "current",
        reply: "保存済みの履歴",
        system: true,
      });
      const a = employee({
        agency,
        tool: "outside",
        lastTurn: result,
        outsideAnswer: result,
        questions: [
          {
            id: "q",
            title: "相談",
            source: { origin: "owner" },
            answers: [{ turn: result, seen: true, pages: [] }],
          },
        ],
      });
      const view = {
        ...company([a]),
        nativeConversations: true,
        viewer: "pc" as const,
      };
      app.show(view);
      app.office.tap(DESK.x, DESK.y);
      assert.match(app.line(), /経路未確認/u);
      receive([
        { id: result.id, answer: "別件", state: "answered", error: "" },
      ]);
      assert.doesNotMatch(app.line(), /本人の回答|別件/u);
      receive([
        { id: "current", answer: "本人の返信", state: "answered", error: "" },
      ]);
      assert.match(app.line(), /本人の回答（未検証）\n本人の返信/u);
      receive([]);
      assert.doesNotMatch(app.line(), /本人の回答|本人の返信/u);
      assert.match(app.line(), /経路未確認/u);
      app.office.destroy();
    },
  );
}
