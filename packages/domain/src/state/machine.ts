import { DomainError } from "../errors.ts";
import { StateTransitionError } from "./errors.ts";

/**
 * The transition table of one aggregate: for every state, the named transitions
 * that may leave it and where each one lands.
 *
 * A state whose entry is empty is terminal. Terminality is therefore derived
 * from the table rather than declared beside it, so the two can never disagree.
 */
export type StateEdges<
  TState extends string,
  TTransition extends string,
> = Readonly<{
  [From in TState]: Readonly<Partial<Record<TTransition, TState>>>;
}>;

export interface StateMachineDefinition<
  TState extends string,
  TTransition extends string,
> {
  /** Aggregate name, reported in errors so a rejection names its machine. */
  readonly name: string;
  readonly initialState: TState;
  readonly states: readonly TState[];
  readonly transitions: readonly TTransition[];
  readonly edges: StateEdges<TState, TTransition>;
}

export interface StateEdge<TState extends string, TTransition extends string> {
  readonly from: TState;
  readonly transition: TTransition;
  readonly to: TState;
}

export interface StateMachine<
  TState extends string,
  TTransition extends string,
> {
  readonly name: string;
  readonly initialState: TState;
  readonly states: readonly TState[];
  readonly transitions: readonly TTransition[];
  /** Every legal edge, in `states` then `transitions` declaration order. */
  readonly edges: readonly StateEdge<TState, TTransition>[];
  readonly terminalStates: readonly TState[];
  isState(value: unknown): value is TState;
  isTransition(value: unknown): value is TTransition;
  isTerminal(state: TState): boolean;
  allowedTransitions(state: TState): readonly TTransition[];
  /** The landing state, or `null` when the edge does not exist. */
  target(state: TState, transition: TTransition): TState | null;
  canApply(state: TState, transition: TTransition): boolean;
  /** Applies an edge, or throws {@link StateTransitionError}. */
  apply(state: TState, transition: TTransition): TState;
}

function definitionError(name: string, reason: string): never {
  throw new DomainError(
    "INVALID_STATE_MACHINE",
    `The ${name} state machine definition is invalid: ${reason}`,
    { details: { machine: name, reason } },
  );
}

/**
 * Builds a state machine from a transition table.
 *
 * The table is validated when the module loads rather than when a transition is
 * first attempted. A typo in a state name would otherwise become a
 * transition that is silently impossible, and the missing edge would only
 * surface as a stuck work item in production.
 *
 * The result is pure: it holds no clock, no storage, and no aggregate data, so
 * a Temporal Workflow can replay a decision made through it (INV-005).
 */
export function defineStateMachine<
  TState extends string,
  TTransition extends string,
>(
  definition: StateMachineDefinition<TState, TTransition>,
): StateMachine<TState, TTransition> {
  const { name, initialState, states, transitions, edges } = definition;

  const stateSet = new Set<string>(states);
  const transitionSet = new Set<string>(transitions);

  if (states.length === 0) {
    definitionError(name, "no states are declared");
  }
  if (stateSet.size !== states.length) {
    definitionError(name, "a state name is declared twice");
  }
  if (transitionSet.size !== transitions.length) {
    definitionError(name, "a transition name is declared twice");
  }
  if (!stateSet.has(initialState)) {
    definitionError(name, "the initial state is not a declared state");
  }

  const edgeKeys = Object.keys(edges);
  for (const state of states) {
    if (!edgeKeys.includes(state)) {
      definitionError(name, `state ${state} has no entry in the edge table`);
    }
  }
  for (const key of edgeKeys) {
    if (!stateSet.has(key)) {
      definitionError(name, `the edge table has an unknown state ${key}`);
    }
  }

  const orderedEdges: StateEdge<TState, TTransition>[] = [];

  for (const from of states) {
    const outgoing = edges[from];
    for (const key of Object.keys(outgoing)) {
      if (!transitionSet.has(key)) {
        definitionError(
          name,
          `state ${from} uses an unknown transition ${key}`,
        );
      }
    }
    for (const transition of transitions) {
      const to = outgoing[transition];
      if (to === undefined) {
        continue;
      }
      if (!stateSet.has(to)) {
        definitionError(
          name,
          `transition ${transition} from ${from} lands on an unknown state ${to}`,
        );
      }
      orderedEdges.push({ from, transition, to });
    }
  }

  for (const transition of transitions) {
    if (!orderedEdges.some((edge) => edge.transition === transition)) {
      definitionError(name, `transition ${transition} is never usable`);
    }
  }

  // An unreachable state cannot be entered from the initial state, so code that
  // handles it is dead and documentation that mentions it is wrong. Reachability
  // is walked rather than approximated by "is some edge's target", because a
  // state that is only reachable from itself would pass that weaker check.
  const reachable = new Set<TState>([initialState]);
  const frontier: TState[] = [initialState];
  while (frontier.length > 0) {
    const from = frontier.pop() as TState;
    for (const edge of orderedEdges) {
      if (edge.from === from && !reachable.has(edge.to)) {
        reachable.add(edge.to);
        frontier.push(edge.to);
      }
    }
  }
  for (const state of states) {
    if (!reachable.has(state)) {
      definitionError(name, `state ${state} is unreachable`);
    }
  }

  const frozenEdges = Object.freeze(
    orderedEdges.map((edge) => Object.freeze(edge)),
  );
  const terminalStates = Object.freeze(
    states.filter((state) => Object.keys(edges[state]).length === 0),
  );

  function isState(value: unknown): value is TState {
    return typeof value === "string" && stateSet.has(value);
  }

  function isTransition(value: unknown): value is TTransition {
    return typeof value === "string" && transitionSet.has(value);
  }

  function target(state: TState, transition: TTransition): TState | null {
    return edges[state][transition] ?? null;
  }

  return Object.freeze({
    name,
    initialState,
    states: Object.freeze([...states]),
    transitions: Object.freeze([...transitions]),
    edges: frozenEdges,
    terminalStates,
    isState,
    isTransition,
    isTerminal: (state: TState) => terminalStates.includes(state),
    allowedTransitions: (state: TState) =>
      Object.freeze(
        transitions.filter(
          (transition) => edges[state][transition] !== undefined,
        ),
      ),
    target,
    canApply: (state: TState, transition: TTransition) =>
      target(state, transition) !== null,
    apply(state: TState, transition: TTransition): TState {
      // A stored or replayed state can be text that no longer exists in this
      // build. Rejecting it is safer than treating it as the initial state,
      // which would restart work that already happened.
      if (!isState(state)) {
        throw new StateTransitionError(
          "UNKNOWN_STATE",
          `${name} does not have this state.`,
          {
            machine: name,
            from: String(state),
            transition: String(transition),
          },
        );
      }
      if (!isTransition(transition)) {
        throw new StateTransitionError(
          "UNKNOWN_TRANSITION",
          `${name} does not have this transition.`,
          { machine: name, from: state, transition: String(transition) },
        );
      }
      const to = target(state, transition);
      if (to !== null) {
        return to;
      }
      // Terminality is reported separately because the caller's remedy differs:
      // an illegal edge is a bug or a lost update, whereas a terminal state
      // means the attempt is over and a new attempt identity is required.
      if (Object.keys(edges[state]).length === 0) {
        throw new StateTransitionError(
          "TERMINAL_STATE",
          `${name} has already reached a terminal state.`,
          { machine: name, from: state, transition },
        );
      }
      throw new StateTransitionError(
        "ILLEGAL_STATE_TRANSITION",
        `${name} cannot take this transition from its current state.`,
        { machine: name, from: state, transition },
      );
    },
  });
}
