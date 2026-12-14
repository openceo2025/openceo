import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeRuntimeEvent } from "@openceo/contracts";

import type { EventDelivery } from "../../client/ports.ts";
import { LINES, WORLD } from "../data/index.ts";
import { mountOffice } from "./office.ts";
import type { OfficeHandle, StreamLink } from "./office.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";
import type { ObservedStaff } from "./world.ts";

/**
 * The office while it only observes (ADR 0044).
 *
 * These mount the real engine with a source that reports its own staff, the
 * way the Mind Atlas overlay does, and fix three promises: the office is filled
 * by whoever the source has working and by nobody from the fixture; everybody
 * stands somewhere they can stand; and nothing a player does in the office
 * writes anything back.
 */

const sequences = new Map<string, number>();

interface Overlay {
  readonly office: OfficeHandle;
  readonly container: ReturnType<typeof stubElement>;
  deliver(delivery: EventDelivery): void;
  report(roster: readonly ObservedStaff[]): void;
  link(status: StreamLink): void;
  text(): string;
}

function overlay(): Overlay {
  // Each office reads every run from sequence one. Carrying a counter over
  // from another test would hand this office a gap, which it rightly holds
  // back instead of drawing (INV-004).
  sequences.clear();
  const listeners = new Set<(delivery: EventDelivery) => void>();
  const watchers = new Set<(status: StreamLink) => void>();
  const rosterWatchers = new Set<(roster: readonly ObservedStaff[]) => void>();
  const container = stubElement();
  const office = mountOffice({
    document: stubDocument(),
    container,
    window: stubWindow(),
    stream: {
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      watch(watcher) {
        watchers.add(watcher);
        watcher({ kind: "connecting", attempt: 0 });
        return () => {
          watchers.delete(watcher);
        };
      },
      watchEmployments(watcher) {
        rosterWatchers.add(watcher);
        watcher([]);
        return () => {
          rosterWatchers.delete(watcher);
        };
      },
    },
  });
  return {
    office,
    container,
    deliver: (delivery) => {
      for (const listener of listeners) listener(delivery);
    },
    report: (roster) => {
      for (const watcher of rosterWatchers) watcher(roster);
    },
    link: (status) => {
      for (const watcher of watchers) watcher(status);
    },
    text: () =>
      container
        .descendants()
        .map((one) => one.textContent)
        .join("|"),
  };
}

const OPUS: ObservedStaff = {
  employmentId: "ma.claude.subscription.claude-opus-5",
  provider: "claude",
  authMode: "subscription",
  model: "claude-opus-5",
  effort: "max",
};
const OPUS_API: ObservedStaff = {
  ...OPUS,
  employmentId: "ma.claude.api.claude-opus-5",
  authMode: "api",
  effort: "high",
};
const SOL: ObservedStaff = {
  employmentId: "ma.codex.unrecorded.gpt-5.6-sol",
  provider: "codex",
  authMode: "",
  model: "gpt-5.6-sol",
  effort: "medium",
};
const UNLISTED: ObservedStaff = {
  employmentId: "ma.claude.subscription.claude-sonnet-4-6",
  provider: "claude",
  authMode: "subscription",
  model: "claude-sonnet-4-6",
  effort: "",
};

/** An observed activity, decoded exactly as the overlay client decodes one. */
function observed(employmentId: string, activity: string): EventDelivery {
  const aggregateId = `run-overlay-${employmentId}`;
  const sequence = (sequences.get(aggregateId) ?? 0) + 1;
  sequences.set(aggregateId, sequence);
  const decoded = decodeRuntimeEvent({
    schemaVersion: 1,
    eventId: `ma:${aggregateId}:${String(sequence)}`,
    eventType: "agent.activity",
    aggregateType: "run",
    aggregateId,
    sequence,
    occurredAt: "2026-09-14T00:00:00.000Z",
    recordedAt: "2026-09-14T00:00:00.000Z",
    correlationId: "ma-run:overlay-test",
    causationId: `ma-event:overlay-test:${String(sequence)}`,
    traceId: "0123456789abcdef0123456789abcdef",
    source: "agent-runtime",
    employmentId,
    visibility: "user",
    payload: { activity, tool: null },
  });
  if (decoded.kind !== "event") {
    throw new Error(
      `the test event did not decode: ${JSON.stringify(decoded)}`,
    );
  }
  return { kind: "event", event: decoded.event };
}

/** The numbered choice buttons a conversation puts on screen. */
function choiceButtons(app: Overlay) {
  return app.container
    .descendants()
    .filter((one) => /^\d+\. /.test(one.textContent));
}

test("an observing office is staffed by whoever the source reports, and nobody else", () => {
  const app = overlay();
  assert.equal(
    app.office.currentMap().people.length,
    0,
    "the fixture company's employments step aside",
  );

  app.report([OPUS, SOL, UNLISTED]);
  const people = app.office.currentMap().people;
  // Named as Mind Atlas names them: the 図鑑 keeps no model names to
  // translate them into, so none is ever matched to a near one (ADR 0158).
  assert.deepEqual(
    people.map((one) => one.name),
    ["claude-opus-5", "gpt-5.6-sol", "claude-sonnet-4-6"],
  );
  assert.equal(people[2]?.model, "claude-sonnet-4-6");
  assert.equal(people[0]?.role, "Claude サブスクリプション（プラン不明）");
  assert.equal(people[1]?.role, "Codex（支払い方の記録なし）");
  app.office.destroy();
});

test("the same model paid for two ways wears one face in two seats", () => {
  const app = overlay();
  app.report([OPUS, OPUS_API]);
  const [one, two] = app.office.currentMap().people;
  assert.ok(one && two);
  assert.equal(one.row, two.row, "one model, one face (ADR 0038)");
  assert.notDeepEqual([one.x, one.y], [two.x, two.y], "two people, two seats");
  app.office.destroy();
});

test("every seat is walkable, and so is the step a busy person takes", () => {
  const app = overlay();
  const crowd: ObservedStaff[] = Array.from({ length: 20 }, (_, index) => ({
    ...OPUS,
    employmentId: `ma.claude.subscription.model-${String(index)}`,
    model: `model-${String(index)}`,
  }));
  app.report(crowd);

  const map = app.office.currentMap();
  const middle = (map.rows[0]?.length ?? 0) / 2;
  for (const person of map.people) {
    const col = Math.floor(person.x);
    const row = Math.floor(person.y);
    const cell = map.rows[row]?.[col];
    assert.ok(
      cell !== undefined && !map.solid.has(cell),
      `${person.id} stands in scenery`,
    );
    const step = col + (person.x < middle ? 1 : -1);
    const beside = map.rows[row]?.[step];
    assert.ok(
      beside !== undefined && !map.solid.has(beside),
      `${person.id} would walk into scenery at ${String(step)},${String(row)}`,
    );
  }

  const distinct = WORLD.seats.length + WORLD.overflow.xs.length;
  const taken = map.people
    .slice(0, distinct)
    .map((one) => `${String(one.x)},${String(one.y)}`);
  assert.equal(new Set(taken).size, taken.length, "nobody shares a seat");
  app.office.destroy();
});

test("reporting the roster again stands nobody up twice", () => {
  const app = overlay();
  app.report([OPUS]);
  app.report([OPUS, SOL]);
  app.report([OPUS, SOL]);
  assert.equal(app.office.currentMap().people.length, 2);
  app.office.destroy();
});

test("a changed effort is the same person in the same seat", () => {
  const app = overlay();
  app.report([OPUS]);
  const before = app.office.currentMap().people[0];
  assert.ok(before);
  app.report([{ ...OPUS, effort: "low" }]);
  const after = app.office.currentMap().people[0];
  assert.ok(after);
  assert.equal(after.effort, "low");
  assert.deepEqual([after.x, after.y], [before.x, before.y]);
  assert.equal(app.office.currentMap().people.length, 1);
  app.office.destroy();
});

test("talking to somebody observed writes nothing, and says where to act", () => {
  const app = overlay();
  app.report([OPUS]);
  app.deliver(observed(OPUS.employmentId, "waiting_for_approval"));
  assert.equal(
    app.office.activityOf(OPUS.employmentId),
    "waiting_for_approval",
  );

  const person = app.office.currentMap().people[0];
  assert.ok(person);
  const delivered = app.office.state.floor.delivered;
  app.office.tap(person.x, person.y);
  assert.ok(
    app.text().includes(LINES.overlay.note),
    "the office says it only observes",
  );
  assert.ok(
    !app.text().includes(LINES.approval.approve),
    "no approval is offered for Mind Atlas's run",
  );

  // Ending is a tap elsewhere now (ADR 0073), so there may be no button at
  // all. Every choice on screen, pressed. None of them may write.
  const buttons = choiceButtons(app);
  for (const button of buttons) button.dispatch("click");
  assert.equal(app.office.state.floor.delivered, delivered);
  assert.equal(
    app.office.activityOf(OPUS.employmentId),
    "waiting_for_approval",
  );
  app.office.destroy();
});

test("the panel says it is reading Mind Atlas, and shows no fixture credits", () => {
  const app = overlay();
  app.report([OPUS]);
  app.link({ kind: "connected" });
  app.deliver(observed(OPUS.employmentId, "waiting_for_approval"));

  const text = app.text();
  assert.ok(text.includes(LINES.menu.link.observing));
  assert.ok(text.includes(LINES.overlay.credits));
  assert.ok(!text.includes("12,000"), "the fixture's credits are not shown");
  assert.ok(text.includes("claude-opus-5"), "waiting is listed by name");
  app.office.destroy();
});

test("an unreachable Mind Atlas is said in words", () => {
  const app = overlay();
  app.link({ kind: "offline", reason: "BRIDGE_UNREACHABLE" });
  assert.ok(app.text().includes(LINES.menu.link.reasons.BRIDGE_UNREACHABLE));
  app.office.destroy();
});

test("a way of paying Mind Atlas recorded is named, and a missing model is said to be missing", () => {
  const app = overlay();
  app.report([
    {
      ...SOL,
      employmentId: "ma.codex.subscription.gpt-5.6-sol",
      authMode: "subscription",
    },
    {
      employmentId: "ma.codex.unrecorded.unrecorded-model",
      provider: "codex",
      authMode: "",
      model: "",
      effort: "",
    },
  ]);
  const [paid, unnamed] = app.office.currentMap().people;
  assert.equal(paid?.role, "Codex サブスクリプション（プラン不明）");
  assert.equal(unnamed?.name, "codex の既定モデル（モデル名の記録なし）");
  assert.equal(unnamed?.model, null);
  app.office.destroy();
});
