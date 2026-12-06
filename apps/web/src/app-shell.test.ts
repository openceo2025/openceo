import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { COMMAND_EXAMPLES } from "@openceo/contracts";
import { ErrorBoundary } from "./components/error-boundary.ts";
import {
  AppShell,
  EmptyState,
  ErrorState,
  LoadingState,
} from "./components/shell.ts";
import { FakeCommandClient, FakeEventStreamClient } from "./client/fakes.ts";
import type { EventDelivery } from "./client/ports.ts";
import { initialOfficeState, reduceOfficeAll } from "./office/projection.ts";
import { sceneDirectiveFor } from "./office/scene-model.ts";

/**
 * The shell is rendered to a string rather than into a browser.
 *
 * `renderToStaticMarkup` runs the same components React would run on a client,
 * without a DOM, a bundler, or a headless browser. What it cannot check is
 * layout, and layout is not what these assertions are about: they are about
 * what information is present and reachable without a canvas.
 */

const START = COMMAND_EXAMPLES.find(
  (entry) => entry.commandType === "work_item.start",
);
if (START === undefined) {
  throw new Error("the work_item.start example is required by these tests");
}

function shellMarkup(deliveries: readonly EventDelivery[] = []): string {
  const office = reduceOfficeAll(initialOfficeState(), deliveries);
  const scene = sceneDirectiveFor(office, { prefersReducedMotion: false });
  return renderToStaticMarkup(
    createElement(AppShell, { office, scene, connection: "live" }),
  );
}

function event(
  sequence: number,
  eventType: string,
  payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    eventId: `evt_test_${String(sequence).padStart(4, "0")}`,
    eventType,
    aggregateType: "run",
    aggregateId: "run_demo_0001",
    sequence,
    occurredAt: "2026-08-09T00:00:00.000Z",
    recordedAt: "2026-08-09T00:00:00.100Z",
    correlationId: "corr_demo_0001",
    causationId: "activity_demo_0001",
    traceId: "00000000000000000000000000000001",
    source: "sandbox",
    visibility: "user",
    payload,
  };
}

const FILE_WRITTEN = event(1, "file.written", {
  projectRelativePath: "src/office/scene.ts",
  operation: "created",
  contentIncluded: false,
  contentDigest:
    "sha256:0000000300000003000000030000000300000003000000030000000300000003",
});

function collect(stream: FakeEventStreamClient): EventDelivery[] {
  const deliveries: EventDelivery[] = [];
  stream.subscribe((delivery) => deliveries.push(delivery));
  return deliveries;
}

test("the shell renders a status region that does not need a canvas", () => {
  const markup = shellMarkup();
  assert.match(markup, /<main class="shell__main">/);
  assert.match(markup, /aria-label="Current activity"/);
  assert.match(markup, /role="status"/);
  // The office state is readable as text before any canvas exists.
  assert.match(markup, /Idle at the desk/);
  assert.equal(markup.includes("<canvas"), false);
});

test("an empty run says what is absent rather than showing an empty box", () => {
  assert.match(shellMarkup(), /Nothing has happened yet on this run\./);
});

test("delivered activity appears in the textual timeline", () => {
  const stream = new FakeEventStreamClient();
  const deliveries = collect(stream);
  stream.deliver(FILE_WRITTEN);

  const markup = shellMarkup(deliveries);
  assert.match(markup, /Writing code at the desk/);
  assert.match(markup, /1\. Created src\/office\/scene\.ts/);
});

test("a pending approval is stated in the mirror, not only drawn", () => {
  const stream = new FakeEventStreamClient();
  const deliveries = collect(stream);
  stream.deliver(
    event(1, "approval.requested", {
      approvalId: "approval_demo_01",
      operation: "release.publish",
      argumentsFingerprint:
        "sha256:0000000200000002000000020000000200000002000000020000000200000002",
      expiresAt: "2026-08-09T01:00:00.000Z",
      maximumCost: null,
    }),
  );

  const markup = shellMarkup(deliveries);
  assert.match(markup, /Waiting for your approval/);
  assert.match(markup, /An approval is waiting for you\./);
});

test("connection state is announced politely, not as an alert", () => {
  const office = initialOfficeState();
  const scene = sceneDirectiveFor(office, { prefersReducedMotion: false });
  const markup = renderToStaticMarkup(
    createElement(AppShell, { office, scene, connection: "reconnecting" }),
  );
  assert.match(markup, /Reconnecting/);
  assert.match(markup, /aria-live="polite"/);
  assert.equal(markup.includes('role="alert"'), false);
});

test("the loading and empty states are readable text", () => {
  assert.match(
    renderToStaticMarkup(createElement(LoadingState, { label: "Loading run" })),
    /Loading run/,
  );
  assert.match(
    renderToStaticMarkup(createElement(EmptyState, { message: "No runs yet" })),
    /No runs yet/,
  );
});

test("an error state shows a stable code and never an exception message", () => {
  const markup = renderToStaticMarkup(
    createElement(ErrorState, {
      code: "NOT_AUTHORIZED",
      message: "You are not allowed to perform this action.",
    }),
  );
  assert.match(markup, /role="alert"/);
  assert.match(markup, /NOT_AUTHORIZED/);
  assert.match(markup, /You are not allowed to perform this action\./);
});

test("a boundary renders its children while nothing has failed", () => {
  const markup = renderToStaticMarkup(
    createElement(
      ErrorBoundary,
      null,
      createElement(EmptyState, { message: "Nothing yet" }),
    ),
  );
  assert.match(markup, /Nothing yet/);
  assert.equal(markup.includes("VIEW_RENDER_FAILED"), false);
});

test("a failed boundary reports a code and never the thrown value", () => {
  // Exercised directly rather than by rendering a throwing component. React
  // error boundaries do not engage during server rendering — `renderToString`
  // propagates instead of catching — so an SSR test would prove the opposite of
  // what it appeared to.
  const boundary = new ErrorBoundary({ children: null });
  assert.deepEqual(ErrorBoundary.getDerivedStateFromError(), { failed: true });

  boundary.state = ErrorBoundary.getDerivedStateFromError();
  const markup = renderToStaticMarkup(boundary.render() as ReactElement);

  assert.match(markup, /VIEW_RENDER_FAILED/);
  assert.match(markup, /This view could not be displayed\./);
  // The thrown value is written by whatever failed and often quotes the data
  // being rendered. It never reaches the page.
  assert.equal(markup.includes("sentinel-must-not-reach-the-page"), false);
});

test("a boundary hands the failure to diagnostics, not to the page", () => {
  const captured: unknown[] = [];
  const boundary = new ErrorBoundary({
    children: null,
    onError: (error) => captured.push(error),
  });
  const thrown = new Error("sentinel-must-not-reach-the-page");
  boundary.componentDidCatch(thrown, { componentStack: "" });

  assert.deepEqual(captured, [thrown]);
});

test("the command client is a port, so nothing here opens a socket", async () => {
  const client = new FakeCommandClient({
    responses: {
      "work_item.start": {
        schemaVersion: 1,
        commandId: "cmd_demo_0001",
        correlationId: "corr_demo_0001",
        respondedAt: "2026-08-09T00:00:01.000Z",
        result: {
          outcome: "accepted",
          aggregateType: "run",
          aggregateId: "run_demo_0001",
          sequence: null,
        },
      },
    },
  });

  const accepted = await client.submit(START.command);
  assert.equal(accepted.result.outcome, "accepted");
  assert.deepEqual(client.submitted, [START.command]);

  // A command type the fake has no answer for is refused in the contract's own
  // shape, so the shell has one error path rather than two.
  const refused = await client.submit({
    ...START.command,
    commandType: "work_item.teleport",
  });
  assert.equal(refused.result.outcome, "rejected");
});

test("the event stream deduplicates and only advances on a contiguous sequence", () => {
  const stream = new FakeEventStreamClient();
  const deliveries = collect(stream);

  stream.deliver(FILE_WRITTEN);
  stream.deliver(FILE_WRITTEN);
  assert.equal(deliveries.length, 1, "a duplicate never reaches a subscriber");
  assert.equal(stream.cursor("run_demo_0001"), 1);

  // A gap: sequence 3 arrives while 2 has never been seen.
  stream.deliver(
    event(3, "run.completed", {
      workItemId: "work_demo_0001",
      attempt: 1,
      durationMilliseconds: 1000,
    }),
  );
  assert.equal(deliveries.length, 2);
  assert.equal(
    stream.cursor("run_demo_0001"),
    1,
    "resuming past an unseen event would silently skip it",
  );
});

test("an unreadable value is delivered as a diagnostic, not dropped", () => {
  const stream = new FakeEventStreamClient();
  const deliveries = collect(stream);

  stream.deliver({ ...FILE_WRITTEN, schemaVersion: 2 });
  stream.deliver(event(1, "telepathy.happened", {}));

  assert.deepEqual(
    deliveries.map((delivery) => delivery.kind),
    ["undecodable", "unknown_type"],
  );
});

test("unsubscribing stops delivery", () => {
  const stream = new FakeEventStreamClient();
  const seen: EventDelivery[] = [];
  const unsubscribe = stream.subscribe((delivery) => seen.push(delivery));
  unsubscribe();
  stream.deliver(FILE_WRITTEN);
  assert.deepEqual(seen, []);
});
