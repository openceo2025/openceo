import assert from "node:assert/strict";
import test from "node:test";
import { isDomainError } from "../errors.ts";
import { isStateTransitionError } from "./errors.ts";
import { defineStateMachine } from "./machine.ts";

type LightState = "off" | "on" | "broken";
type LightTransition = "switch_on" | "switch_off" | "break";

function lightMachine() {
  return defineStateMachine<LightState, LightTransition>({
    name: "light",
    initialState: "off",
    states: ["off", "on", "broken"],
    transitions: ["switch_on", "switch_off", "break"],
    edges: {
      off: { switch_on: "on" },
      on: { switch_off: "off", break: "broken" },
      broken: {},
    },
  });
}

test("a machine reports its declared shape", () => {
  const machine = lightMachine();
  assert.equal(machine.name, "light");
  assert.equal(machine.initialState, "off");
  assert.deepEqual([...machine.states], ["off", "on", "broken"]);
  assert.deepEqual([...machine.terminalStates], ["broken"]);
});

test("edges are listed in state then transition declaration order", () => {
  assert.deepEqual(
    lightMachine().edges.map((edge) => `${edge.from}/${edge.transition}`),
    ["off/switch_on", "on/switch_off", "on/break"],
  );
});

test("a legal transition returns its target", () => {
  const machine = lightMachine();
  assert.equal(machine.apply("off", "switch_on"), "on");
  assert.equal(machine.canApply("off", "switch_on"), true);
  assert.equal(machine.target("off", "switch_on"), "on");
});

test("an illegal transition is refused with the machine, state, and transition", () => {
  const machine = lightMachine();
  assert.throws(
    () => machine.apply("off", "switch_off"),
    (error: unknown) => {
      assert.ok(isStateTransitionError(error));
      assert.equal(error.code, "ILLEGAL_STATE_TRANSITION");
      assert.equal(error.machine, "light");
      assert.equal(error.from, "off");
      assert.equal(error.transition, "switch_off");
      return true;
    },
  );
});

test("a terminal state is refused with its own code", () => {
  // The remedy differs from an illegal edge: the attempt is over, so a caller
  // must open a new one rather than retry this transition.
  assert.throws(
    () => lightMachine().apply("broken", "switch_on"),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "TERMINAL_STATE",
  );
});

test("state or transition text this build does not know is refused, not guessed", () => {
  const machine = lightMachine();
  assert.throws(
    () => machine.apply("flickering" as LightState, "switch_on"),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "UNKNOWN_STATE",
  );
  assert.throws(
    () => machine.apply("off", "explode" as LightTransition),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "UNKNOWN_TRANSITION",
  );
});

test("a transition error is also a domain error and carries no payload", () => {
  const machine = lightMachine();
  try {
    machine.apply("off", "switch_off");
    assert.fail("the transition should have been refused");
  } catch (error) {
    assert.ok(isDomainError(error));
    assert.deepEqual(Object.keys((error as { details: object }).details), [
      "machine",
      "from",
      "transition",
    ]);
  }
});

test("detection accepts only declared states and transitions", () => {
  const machine = lightMachine();
  assert.equal(machine.isState("on"), true);
  assert.equal(machine.isState("ON"), false);
  assert.equal(machine.isState(1), false);
  assert.equal(machine.isTransition("break"), true);
  assert.equal(machine.isTransition(null), false);
});

test("allowed transitions are reported per state", () => {
  const machine = lightMachine();
  assert.deepEqual(
    [...machine.allowedTransitions("on")],
    ["switch_off", "break"],
  );
  assert.deepEqual([...machine.allowedTransitions("broken")], []);
});

test("the machine and its edges are frozen", () => {
  const machine = lightMachine();
  assert.equal(Object.isFrozen(machine), true);
  assert.equal(Object.isFrozen(machine.edges), true);
  assert.equal(Object.isFrozen(machine.edges[0]), true);
});

test("a table that lands on an undeclared state is rejected at definition time", () => {
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "off",
        states: ["off", "on", "broken"],
        transitions: ["switch_on", "switch_off", "break"],
        edges: {
          off: { switch_on: "lit" as LightState },
          on: { switch_off: "off", break: "broken" },
          broken: {},
        },
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
});

test("a state with no entry in the edge table is rejected", () => {
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "off",
        states: ["off", "on", "broken"],
        transitions: ["switch_on", "switch_off", "break"],
        edges: {
          off: { switch_on: "on" },
          on: { switch_off: "off", break: "broken" },
        } as never,
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
});

test("an unreachable state is rejected instead of becoming dead code", () => {
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "off",
        states: ["off", "on", "broken"],
        transitions: ["switch_on", "switch_off", "break"],
        edges: {
          off: { switch_on: "on" },
          on: { switch_off: "off" },
          broken: { break: "broken" },
        },
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
});

test("a transition that no state can take is rejected", () => {
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "off",
        states: ["off", "on"],
        transitions: ["switch_on", "switch_off", "break"],
        edges: {
          off: { switch_on: "on" },
          on: { switch_off: "off" },
        } as never,
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
});

test("a duplicate state name and an unknown initial state are rejected", () => {
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "off",
        states: ["off", "off", "on"] as LightState[],
        transitions: ["switch_on"],
        edges: { off: { switch_on: "on" }, on: {}, broken: {} } as never,
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
  assert.throws(
    () =>
      defineStateMachine<LightState, LightTransition>({
        name: "light",
        initialState: "missing" as LightState,
        states: ["off", "on"],
        transitions: ["switch_on"],
        edges: { off: { switch_on: "on" }, on: {} } as never,
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INVALID_STATE_MACHINE",
  );
});
