import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import type { CompanyView, EmployeeView } from "@openceo/integration-company";

import { mountOffice, type OfficeHandle } from "./office.ts";
import { stubElement, stubWindow } from "./stub-dom.ts";

/**
 * The owner's office with one room, as it is before rooms are told apart
 * (CO-170, ADR 0179).
 *
 * The floor, the seats, the furniture, the door and what is painted are
 * written down here for a company with no rooms of its own, so that choosing
 * between rooms cannot move a desk in the room everybody already has. The
 * people are made up.
 */

type Element = ReturnType<typeof stubElement>;

/**
 * A canvas that writes down what is drawn on it. Only what the office calls
 * is there; colours and shapes are kept in the order they came.
 */
function recordingContext(): { context: object; strokes: string[] } {
  const strokes: string[] = [];
  const state: Record<string, unknown> = {};
  const context = new Proxy(state, {
    get(_target, name) {
      if (typeof name !== "string") return undefined;
      if (name in state) return state[name];
      return (...args: unknown[]) => {
        strokes.push(
          `${name}(${args
            .map((one) =>
              typeof one === "number"
                ? String(Math.round(one * 100) / 100)
                : typeof one === "string"
                  ? one
                  : "",
            )
            .join(",")})`,
        );
        return undefined;
      };
    },
    set(_target, name, value) {
      state[String(name)] = value;
      strokes.push(`${String(name)}=${String(value)}`);
      return true;
    },
  });
  return { context, strokes };
}

function employee(n: number, over: Partial<EmployeeView> = {}): EmployeeView {
  return {
    id: `e${String(n)}`,
    name: `社員${String(n)}`,
    look: "haru",
    agency: "anthropic-plan",
    agencyLabel: "Anthropic（月額プラン）",
    tool: "claude-code",
    toolLabel: "Claude Code",
    model: "",
    effort: "",
    hiredAt: "2026-12-01T00:00:00.000Z",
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

const VIEW: CompanyView = {
  name: "OpenCEO",
  employees: [employee(1), employee(2), employee(3), employee(4), employee(5)],
  bridge: { state: "reachable", detail: "", mode: "live" },
  generatedAt: "2026-12-01T00:00:00.000Z",
  secretary: "e1",
  layout: {
    "shelf-docs": { x: 4, y: 12 },
    "seat:e3": { x: 5, y: 16 },
  },
  teams: [
    {
      id: "team-1",
      name: "開発チーム",
      members: ["e2", "e3"],
      colour: "#4e79a7",
      mark: "1",
    },
  ],
};

interface Mounted {
  readonly office: OfficeHandle;
  readonly strokes: string[];
  find(className: string): Element;
  /** The room as the stub server's next look, then one settled frame. */
  show(view: CompanyView): void;
}

function mount(): Mounted {
  const container = stubElement();
  const { context, strokes } = recordingContext();
  const document = {
    createElement(tag: string) {
      const element = stubElement(tag);
      if (tag === "canvas") element.getContext = () => context as never;
      return element;
    },
  };
  let onView: ((view: CompanyView) => void) | null = null;
  const never = () => Promise.reject(new Error("nothing is asked here"));
  const office = mountOffice({
    document,
    container,
    window: stubWindow(),
    company: {
      watch(view) {
        onView = view;
        return () => undefined;
      },
      hire: never,
      talk: never,
      memory: never,
      moveFurniture: never,
    },
  });
  const clock = { now: 0 };
  return {
    office,
    strokes,
    find(className) {
      const found = container
        .descendants()
        .find((one) => one.className.split(" ").includes(className));
      assert.ok(found, `the office must build ${className}`);
      return found;
    },
    show(view) {
      onView?.(view);
      for (let n = 0; n < 3; n += 1) {
        clock.now += 1000;
        if (n === 2) strokes.length = 0;
        office.frame(clock.now);
      }
    },
  };
}

test("one room: the floor, the desks, the furniture and the door stand where they did (CO-170)", () => {
  const app = mount();
  app.show(VIEW);
  const map = app.office.currentMap();
  assert.deepEqual(map.rows, [
    "####################",
    "#..................#",
    "#..................#",
    "#..................#",
    "#B................T#",
    "#........EW..W.....#",
    "#B................N#",
    "#B.................#",
    "#........E........M#",
    "#X.................#",
    "#.................C#",
    "#..................#",
    "#...B..............#",
    "#..................#",
    "#Z.................#",
    "#..................#",
    "#Z....E............#",
    "#..................#",
    "#Z.................#",
    "#########O##########",
  ]);
  assert.deepEqual(
    map.objects.map((one) => `${one.id}@${String(one.x)},${String(one.y)}`),
    [
      "shelf-brief@1,4",
      "shelf-docs@4,12",
      "shelf-code@1,6",
      "shelf-other@1,7",
      "terminal@18,4",
      "web@18,6",
      "chat@18,8",
      "cloud@18,10",
      "toolbox@1,9",
      "bed@1,14",
      "bed@1,16",
      "bed@1,18",
      "door@9,19",
      "desk@9,5",
      "desk@10,5",
      "desk@6,16",
      "desk@13,5",
      "desk@9,8",
    ],
  );
  assert.deepEqual(
    app.office.staff.map(({ id, x, y }) => [id, x, y]),
    [
      ["e1", 8.5, 5.5],
      ["e2", 11.5, 5.5],
      ["e3", 5.5, 16.5],
      ["e4", 14.5, 5.5],
      ["e5", 8.5, 8.5],
    ],
  );
  assert.deepEqual(app.office.camera(), { x: 0, y: 0 });
});

test("one room: what is painted is the same, stroke for stroke (CO-170)", () => {
  const app = mount();
  app.show(VIEW);
  assert.ok(app.strokes.length > 1000, "the room is painted");
  // A change here is a change in how everybody's office looks. If it is
  // meant, look at the office before and after and write the new digest.
  assert.equal(
    createHash("sha256").update(app.strokes.join("\n")).digest("hex"),
    "0066f854a1064cef592bdde709b82f1c54732f1dd373003b2e58ca2ad97d31aa",
  );
});

test("one room: the door calls candidates and offers no other room (CO-170)", () => {
  const app = mount();
  app.show(VIEW);
  app.office.tap(9.5, 19.5);
  assert.deepEqual(
    app.find("office__choices").children.map((one) => one.textContent),
    ["候補を呼ぶ"],
  );
  assert.equal(app.find("office__speaker").textContent, "入口のドア");
});
