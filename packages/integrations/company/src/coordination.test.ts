import assert from "node:assert/strict";
import test from "node:test";
import {
  CoordinationDesk,
  EMPTY_COORDINATION,
  openGraph,
  readyNodes,
  type CoordinationState,
  type CoordinationPorts,
} from "./coordination.ts";

const node = (id: string, dependencies: string[] = [], extra = {}) => ({
  id,
  task: `Do ${id}`,
  assignee: "worker",
  project: "project",
  dependencies,
  resources: [],
  criteria: ["file and tests"],
  ...extra,
});
const request = (nodes = [node("one"), node("two", ["one"])]) => ({
  id: "graph-one",
  title: "Example",
  nodes,
});
function rig() {
  let state: CoordinationState = structuredClone(EMPTY_COORDINATION);
  const store = {
    coordination: async () => structuredClone(state),
    saveCoordination: async (value: CoordinationState) => {
      state = structuredClone(value);
    },
  };
  const calls: string[] = [];
  let status = "completed";
  const ports: CoordinationPorts = {
    now: () => "2026-11-10T00:00:00.000Z",
    turn: async () => ({ status, error: "" }),
    assign: async (one) => {
      calls.push(one.id);
      return { started: true, turnId: `turn-${one.id}`, reason: "" };
    },
  };
  const desk = new CoordinationDesk(store);
  const use = (
    tool: string,
    args: Record<string, unknown> = {},
    caller = "leader",
  ) => desk.use(caller, tool, args, ports, "owner-turn");
  const advance = async () =>
    use("advance_work_graph", {
      id: "graph-one",
      based_on: state.graphs[0]!.version,
    });
  const check = async (id: string, result = "pass") =>
    use("check_work_graph_node", {
      id: "graph-one",
      based_on: state.graphs[0]!.version,
      node: id,
      result,
      reason: "inspected",
      checked_criteria: ["file and tests"],
      evidence: ["artifact:one"],
    });
  return {
    store,
    ports,
    desk,
    calls,
    use,
    advance,
    check,
    state: () => state,
    status: (next: string) => {
      status = next;
    },
  };
}
test("graphs reject cycles, absent dependencies, duplicate ids and invalid budgets", () => {
  for (const nodes of [
    [node("one", ["two"]), node("two", ["one"])],
    [node("one", ["missing"])],
    [node("one"), node("one")],
    [node("one", [], { max_attempts: 30 })],
  ])
    assert.throws(() => openGraph(request(nodes), "leader", null));
});
test("runs require checks, retry only the failed local node, and preserve successful work", async () => {
  const r = rig();
  await r.use("create_work_graph", request());
  await r.advance();
  assert.deepEqual(r.calls, ["one"]);
  await r.use("read_work_graph", { id: "graph-one" });
  assert.equal(r.state().graphs[0]!.nodes[0]!.status, "checking");
  assert.deepEqual(readyNodes(r.state().graphs[0]!, r.state().graphs), []);
  await r.check("one");
  await r.advance();
  await r.use("read_work_graph", { id: "graph-one" });
  await r.check("two", "fail");
  await r.advance();
  assert.deepEqual(r.calls, ["one", "two", "two"]);
  await r.use("read_work_graph", { id: "graph-one" });
  await r.check("two", "fail");
  await r.advance();
  assert.equal(r.state().graphs[0]!.nodes[1]!.status, "blocked");
  assert.equal(r.state().graphs[0]!.nodes[0]!.status, "done");
  assert.equal(r.calls.length, 3);
});
test("CAS, owner boundary and shared resources serialize independent workers", async () => {
  const r = rig();
  r.status("running");
  await r.use(
    "create_work_graph",
    request([
      node("one", [], { resources: ["pc"] }),
      node("two", [], { resources: ["pc"] }),
    ]),
  );
  await r.advance();
  assert.deepEqual(r.calls, ["one"]);
  const stale = await r.use("advance_work_graph", {
    id: "graph-one",
    based_on: 1,
  });
  assert.equal((stale as { conflict: boolean }).conflict, true);
  await assert.rejects(
    r.use("advance_work_graph", { id: "graph-one", based_on: 3 }, "stranger"),
  );
  r.status("completed");
  await r.use("read_work_graph", { id: "graph-one" });
  await r.check("one");
  await r.advance();
  assert.deepEqual(r.calls, ["one", "two"]);
});
test("unknown/external effects never enter the retry loop, including lost launch acknowledgement", async () => {
  const r = rig();
  await r.use(
    "create_work_graph",
    request([node("one", [], { effect: "external" })]),
  );
  await r.advance();
  await r.use("read_work_graph", { id: "graph-one" });
  await r.check("one", "inconclusive");
  await r.advance();
  assert.deepEqual(r.calls, ["one"]);
  const state = r.state();
  await r.store.saveCoordination({
    ...state,
    graphs: state.graphs.map((g) => ({
      ...g,
      nodes: g.nodes.map((n) => ({ ...n, status: "starting", noRetry: false })),
    })),
  });
  const restarted = new CoordinationDesk(r.store);
  await restarted.use(
    "leader",
    "read_work_graph",
    { id: "graph-one" },
    r.ports,
  );
  await r.advance();
  assert.deepEqual(r.calls, ["one"]);
});
test("dreaming retains sources and requires separate review; retirement preserves cursor", async () => {
  const r = rig();
  await r.use("create_work_graph", request([node("one")]));
  await r.advance();
  await r.use("read_work_graph", { id: "graph-one" });
  await r.check("one");
  const batch = r.state().episodes;
  await r.use("write_learning_candidate", {
    based_on: 0,
    project: "project",
    sources: batch.map((e) => e.id),
    principles: ["Check the file before reporting completion"],
  });
  const candidate = r.state().candidates[0]!;
  assert.equal(r.state().cursor, 0);
  await assert.rejects(
    r.use("promote_learning_candidate", {
      id: candidate.id,
      reason: "reviewed",
    }),
  );
  await r.use(
    "promote_learning_candidate",
    { id: candidate.id, reason: "reviewed" },
    "reviewer",
  );
  assert.equal(r.state().cursor, 1);
  assert.match(await r.desk.context("worker"), /Check the file/u);
  await r.use("retire_learning_candidate", {
    id: candidate.id,
    reason: "no longer valid",
  });
  assert.equal(r.state().cursor, 1);
  assert.doesNotMatch(await r.desk.context("worker"), /Check the file/u);
});

test("a backend-recorded publication attempt disables local retry even when the proposed node was labeled local", async () => {
  const r = rig();
  await r.use("create_work_graph", request([node("one")]));
  await r.advance();
  await r.desk.use(
    "leader",
    "read_work_graph",
    { id: "graph-one" },
    {
      ...r.ports,
      turn: async () => ({
        status: "completed",
        error: "unknown result",
        publicationAttempted: true,
      }),
    },
  );
  await r.check("one", "fail");
  await r.advance();
  assert.deepEqual(r.calls, ["one"]);
  assert.equal(r.state().graphs[0]?.nodes[0]?.effect, "external");
  assert.equal(r.state().graphs[0]?.nodes[0]?.noRetry, true);
});
