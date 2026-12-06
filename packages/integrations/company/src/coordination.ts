/** Durable, bounded work graphs and evidence-backed reference learning (ADR 0134). */
export type Check = "pass" | "fail" | "inconclusive" | "blocked";
export interface GraphNode {
  readonly id: string;
  readonly task: string;
  readonly assignee: string;
  readonly project: string;
  readonly dependencies: readonly string[];
  readonly resources: readonly string[];
  readonly criteria: readonly string[];
  readonly effect: "local" | "external";
  readonly maxAttempts: number;
  readonly attempts: number;
  readonly status:
    "pending" | "starting" | "running" | "checking" | "done" | "blocked";
  readonly turnId: string | null;
  readonly reason: string;
  readonly evidence: readonly string[];
  readonly check: Check | null;
  readonly noRetry: boolean;
}
export interface GraphEvent {
  readonly sequence: number;
  readonly id: string;
  readonly at: string;
  readonly actor: string;
  readonly kind: string;
  readonly node: string | null;
}
export interface WorkGraph {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly owner: string;
  /** Pointer to original owner words, never authority supplied by the model. */
  readonly grantTurnId: string | null;
  readonly nodes: readonly GraphNode[];
  readonly events: readonly GraphEvent[];
}
export interface LearningEpisode {
  readonly id: string;
  readonly graph: string;
  readonly node: string;
  readonly project: string;
  readonly outcome: Check;
  readonly reason: string;
  readonly evidence: readonly string[];
  readonly at: string;
}
export interface LearningCandidate {
  readonly id: string;
  readonly writer: string;
  readonly sources: readonly string[];
  readonly basedOn: number;
  readonly through: number;
  readonly project: string;
  readonly principles: readonly string[];
  readonly status: "candidate" | "active" | "retired";
  readonly reviewer: string | null;
  readonly reviewReason?: string;
  readonly reviewedAt?: string;
  readonly at: string;
}
export interface CoordinationState {
  readonly schemaVersion: 1;
  readonly graphs: readonly WorkGraph[];
  readonly episodes: readonly LearningEpisode[];
  readonly candidates: readonly LearningCandidate[];
  readonly cursor: number;
}
export const EMPTY_COORDINATION: CoordinationState = {
  schemaVersion: 1,
  graphs: [],
  episodes: [],
  candidates: [],
  cursor: 0,
};
export const COORDINATION_TOOLS = [
  "create_work_graph",
  "read_work_graph",
  "advance_work_graph",
  "check_work_graph_node",
  "link_work_graph_run",
  "read_learning_batch",
  "write_learning_candidate",
  "promote_learning_candidate",
  "retire_learning_candidate",
] as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("項目の集まりが必要です。");
  return value as Record<string, unknown>;
}
function word(value: unknown, max = 400): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`1〜${String(max)}文字で書いてください。`);
  return value.trim();
}
function id(value: unknown): string {
  const found = word(value, 60);
  if (!/^[a-z0-9][a-z0-9-]{2,59}$/u.test(found))
    throw new Error("IDは英小文字・数字・ハイフンの3〜60文字です。");
  return found;
}
function words(value: unknown, max = 20): string[] {
  if (!Array.isArray(value) || value.length > max)
    throw new Error("項目数が多すぎるか、配列ではありません。");
  return value.map((one) => word(one));
}
export function openGraph(
  args: Record<string, unknown>,
  caller: string,
  grant: string | null,
): WorkGraph {
  const nodes = args["nodes"];
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 40)
    throw new Error("nodesは1〜40件です。");
  const parsed: GraphNode[] = nodes.map((raw) => {
    const one = object(raw);
    const max = one["max_attempts"] ?? 2;
    if (typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > 3)
      throw new Error("試行上限は1〜3です。");
    const effect = one["effect"] ?? "local";
    if (effect !== "local" && effect !== "external")
      throw new Error("effectはlocalかexternalです。");
    const criteria = words(one["criteria"]);
    if (!criteria.length) throw new Error("各作業に検査条件が必要です。");
    return {
      id: id(one["id"]),
      task: word(one["task"], 2000),
      assignee: word(one["assignee"], 100),
      project: word(one["project"], 300),
      dependencies: words(one["dependencies"] ?? []),
      resources: words(one["resources"] ?? []),
      criteria,
      effect,
      maxAttempts: effect === "external" ? 1 : max,
      attempts: 0,
      status: "pending",
      turnId: null,
      reason: "",
      evidence: [],
      check: null,
      noRetry: false,
    };
  });
  const ids = new Set(parsed.map((node) => node.id));
  if (ids.size !== parsed.length) throw new Error("作業IDが重複しています。");
  const visiting = new Set<string>(),
    visited = new Set<string>();
  function visit(node: GraphNode): void {
    if (visiting.has(node.id)) throw new Error("依存が循環しています。");
    if (visited.has(node.id)) return;
    visiting.add(node.id);
    for (const dependency of node.dependencies) {
      const next = parsed.find((one) => one.id === dependency);
      if (!next) throw new Error("存在しない依存先です。");
      visit(next);
    }
    visiting.delete(node.id);
    visited.add(node.id);
  }
  parsed.forEach(visit);
  return {
    schemaVersion: 1,
    id: id(args["id"]),
    title: word(args["title"], 120),
    version: 1,
    owner: caller,
    grantTurnId: grant,
    nodes: parsed,
    events: [],
  };
}
export function readyNodes(
  graph: WorkGraph,
  all: readonly WorkGraph[],
): GraphNode[] {
  const held = new Set(
    all.flatMap((one) =>
      one.nodes
        .filter(
          (node) => node.status === "running" || node.status === "starting",
        )
        .flatMap((node) => node.resources),
    ),
  );
  return graph.nodes.filter(
    (node) =>
      node.status === "pending" &&
      !node.noRetry &&
      node.attempts < node.maxAttempts &&
      node.dependencies.every((dependency) =>
        graph.nodes.some(
          (one) => one.id === dependency && one.status === "done",
        ),
      ) &&
      node.resources.every((resource) => !held.has(resource)),
  );
}
export function learningBatch(
  state: CoordinationState,
): readonly LearningEpisode[] {
  const selected: LearningEpisode[] = [];
  let used = 0;
  for (const episode of state.episodes.slice(state.cursor)) {
    if (selected.length && selected[0]?.project !== episode.project) break;
    const size = JSON.stringify(episode).length;
    if (selected.length >= 12 || used + size > 12000) break;
    selected.push(episode);
    used += size;
  }
  return selected;
}
export interface CoordinationRecords {
  coordination(): Promise<CoordinationState>;
  saveCoordination(state: CoordinationState): Promise<void>;
}
export interface CoordinationPorts {
  readonly now: () => string;
  readonly turn: (id: string) => Promise<{
    status: string;
    error: string;
    publicationAttempted?: boolean;
    employeeId?: string;
    projectId?: string;
    said?: string;
  } | null>;
  readonly assign: (
    node: GraphNode,
    graph: WorkGraph,
  ) => Promise<{ started: boolean; turnId: string | null; reason: string }>;
}

/** One bounded advancement per tool call; model runs themselves are never awaited here. */
export class CoordinationDesk {
  private writes: Promise<unknown> = Promise.resolve();
  private readonly store: CoordinationRecords;
  constructor(store: CoordinationRecords) {
    this.store = store;
  }
  async recordEpisode(episode: LearningEpisode): Promise<void> {
    const work = this.writes.then(async () => {
      const state = await this.store.coordination();
      if (!state.episodes.some((one) => one.id === episode.id))
        await this.store.saveCoordination({
          ...state,
          episodes: [...state.episodes, episode],
        });
    });
    this.writes = work.catch(() => undefined);
    await work;
  }
  async use(
    caller: string,
    tool: string,
    args: Record<string, unknown>,
    ports: CoordinationPorts,
    grant: string | null = null,
  ): Promise<unknown> {
    const work = this.writes.then(() =>
      this.apply(caller, tool, args, ports, grant),
    );
    this.writes = work.catch(() => undefined);
    return await work;
  }
  private async apply(
    caller: string,
    tool: string,
    args: Record<string, unknown>,
    ports: CoordinationPorts,
    grant: string | null,
  ): Promise<unknown> {
    let state = await this.store.coordination();
    const save = async (): Promise<void> => {
      await this.store.saveCoordination(state);
    };
    if (tool === "create_work_graph") {
      const graph = openGraph(args, caller, grant);
      if (state.graphs.some((one) => one.id === graph.id))
        throw new Error("同じグラフIDが既にあります。");
      state = { ...state, graphs: [...state.graphs, graph] };
      await save();
      return { graph };
    }
    if (tool === "read_learning_batch") {
      return {
        schemaVersion: 1,
        based_on: state.cursor,
        episodes: learningBatch(state),
        unread: state.episodes.length - state.cursor,
        candidates: state.candidates
          .filter((one) => one.status === "candidate")
          .slice(-12),
        authority: "参考知識です。権限・承認・実行成功を作りません。",
      };
    }
    if (tool === "write_learning_candidate") {
      const batch = learningBatch(state);
      const sources = words(args["sources"]);
      const principles = words(args["principles"], 7);
      if (
        args["based_on"] !== state.cursor ||
        !batch.length ||
        !principles.length ||
        sources.length !== batch.length ||
        batch.some((one) => !sources.includes(one.id))
      )
        throw new Error("最新の読取バッチ全件とbased_onが必要です。");
      const candidate: LearningCandidate = {
        id: globalThis.crypto.randomUUID(),
        writer: caller,
        sources,
        principles,
        basedOn: state.cursor,
        through: state.cursor + batch.length,
        project: word(args["project"], 300),
        status: "candidate",
        reviewer: null,
        at: ports.now(),
      };
      if (batch.some((one) => one.project !== candidate.project))
        throw new Error("異なるプロジェクトの経験を混ぜられません。");
      state = { ...state, candidates: [...state.candidates, candidate] };
      await save();
      return { candidate };
    }
    if (
      tool === "promote_learning_candidate" ||
      tool === "retire_learning_candidate"
    ) {
      const candidate = state.candidates.find((one) => one.id === args["id"]);
      if (!candidate) throw new Error("候補がありません。");
      const retire = tool === "retire_learning_candidate";
      if (
        !retire &&
        (candidate.status !== "candidate" ||
          candidate.writer === caller ||
          candidate.basedOn !== state.cursor)
      )
        throw new Error("別担当の検査と、最新の読了位置が必要です。");
      word(args["reason"]);
      const changed: LearningCandidate = {
        ...candidate,
        status: retire ? "retired" : "active",
        reviewer: caller,
        reviewReason: word(args["reason"]),
        reviewedAt: ports.now(),
      };
      state = {
        ...state,
        cursor: retire ? state.cursor : candidate.through,
        candidates: state.candidates.map((one) =>
          one.id === candidate.id
            ? changed
            : !retire &&
                one.status === "active" &&
                one.project === candidate.project
              ? { ...one, status: "retired" }
              : one,
        ),
      };
      await save();
      return { candidate: changed, cursor: state.cursor };
    }
    let graph = state.graphs.find((one) => one.id === args["id"]);
    if (tool === "read_work_graph" && !args["id"])
      return { graphs: state.graphs, schemaVersion: 1 };
    if (!graph) throw new Error("グラフがありません。");
    if (tool !== "read_work_graph" && graph.owner !== caller)
      throw new Error("このグラフを進めるのは作成担当です。");
    const update = async (node: GraphNode, kind: string): Promise<void> => {
      if (!graph) throw new Error("グラフがありません。");
      graph = {
        ...graph,
        version: graph.version + 1,
        nodes: graph.nodes.map((one) => (one.id === node.id ? node : one)),
        events: [
          ...graph.events,
          {
            sequence: graph.events.length + 1,
            id: globalThis.crypto.randomUUID(),
            actor: caller,
            at: ports.now(),
            kind,
            node: node.id,
          },
        ],
      };
      state = {
        ...state,
        graphs: state.graphs.map((one) => (one.id === graph?.id ? graph : one)),
      };
      await save();
    };
    if (tool !== "read_work_graph" && args["based_on"] !== graph.version)
      return { conflict: true, graph };
    // A lost launch acknowledgement is never a reason to dispatch the node again.
    for (const node of graph.nodes) {
      if (node.status === "starting") {
        await update(
          {
            ...node,
            status: "blocked",
            noRetry: true,
            check: "inconclusive",
            reason: "開始の応答が失われました。既存実行を照合してください。",
          },
          "launch_unknown",
        );
      } else if (node.status === "running" && node.turnId) {
        const turn = await ports.turn(node.turnId);
        let observed = node;
        if (
          turn?.publicationAttempted &&
          (node.effect !== "external" || !node.noRetry)
        ) {
          observed = {
            ...node,
            effect: "external",
            maxAttempts: node.attempts,
            noRetry: true,
          };
          await update(observed, "external_effect_recorded");
        }
        if (!turn || !["starting", "running"].includes(turn.status)) {
          await update(
            {
              ...observed,
              status: "checking",
              reason: turn?.error ?? "実行の記録を確認してください。",
            },
            "inspection_due",
          );
        }
      }
    }
    if (tool === "link_work_graph_run") {
      const node = graph.nodes.find((one) => one.id === args["node"]);
      const turnId = word(args["turn_id"]);
      const turn = await ports.turn(turnId);
      if (
        !node ||
        node.status !== "blocked" ||
        !turn ||
        turn.employeeId !== node.assignee ||
        turn.projectId !== node.project ||
        !turn.said?.includes(
          `仕事: ${graph.id}/${node.id}、試行 ${String(node.attempts)}。`,
        )
      )
        throw new Error(
          "この作業・試行に一致する既存実行が必要です。新しく実行しません。",
        );
      await update(
        {
          ...node,
          turnId,
          status: ["starting", "running"].includes(turn.status)
            ? "running"
            : "checking",
          reason: "既存実行を照合しました。成果は別に検査してください。",
        },
        "existing_run_linked",
      );
    } else if (tool === "check_work_graph_node") {
      const node = graph.nodes.find((one) => one.id === args["node"]);
      if (!node || node.status !== "checking")
        throw new Error("終了した実行の検査待ちノードが必要です。");
      if (caller === node.assignee)
        throw new Error("実行担当とは別の担当が検査してください。");
      const check = args["result"];
      if (!["pass", "fail", "inconclusive", "blocked"].includes(String(check)))
        throw new Error("検査結果が不正です。");
      const reason = word(args["reason"]),
        evidence = words(args["evidence"]);
      const checked = words(args["checked_criteria"]);
      if (
        !evidence.length ||
        checked.length !== node.criteria.length ||
        node.criteria.some((one) => !checked.includes(one))
      )
        throw new Error("全検査条件と根拠への参照が必要です。");
      const retry =
        check === "fail" &&
        node.effect === "local" &&
        node.attempts < node.maxAttempts;
      const changed: GraphNode = {
        ...node,
        status: check === "pass" ? "done" : retry ? "pending" : "blocked",
        check: check as Check,
        reason,
        evidence,
        noRetry: node.effect === "external" && check !== "pass",
      };
      const episode: LearningEpisode = {
        id: `${graph.id}/${node.id}/${String(node.attempts)}`,
        graph: graph.id,
        node: node.id,
        project: node.project,
        outcome: check as Check,
        reason,
        evidence,
        at: ports.now(),
      };
      state = {
        ...state,
        episodes: [
          ...state.episodes.filter((one) => one.id !== episode.id),
          episode,
        ],
      };
      await update(changed, "checked");
    } else if (tool === "advance_work_graph") {
      let started = 0;
      for (;;) {
        const node = readyNodes(graph, state.graphs)[0];
        if (!node || started >= 4) break;
        const claiming: GraphNode = {
          ...node,
          status: "starting",
          attempts: node.attempts + 1,
        };
        await update(claiming, "dispatch_reserved");
        try {
          const run = await ports.assign(claiming, graph);
          await update(
            {
              ...claiming,
              status: run.started && run.turnId ? "running" : "blocked",
              turnId: run.turnId,
              reason: run.reason,
              noRetry: !run.started || !run.turnId,
            },
            run.started ? "dispatched" : "dispatch_refused",
          );
        } catch {
          await update(
            {
              ...claiming,
              status: "blocked",
              noRetry: true,
              check: "inconclusive",
              reason: "開始結果不明。既存実行の照合が必要です。",
            },
            "launch_unknown",
          );
        }
        started += 1;
      }
    } else if (tool !== "read_work_graph")
      throw new Error("道具がありません。");
    return {
      graph,
      ready: readyNodes(graph, state.graphs).map((one) => one.id),
      progress: {
        completed: graph.nodes.filter((one) => one.status === "done").length,
        blocked: graph.nodes.filter((one) => one.status === "blocked").length,
        total: graph.nodes.length,
      },
    };
  }
  async context(employee: string): Promise<string> {
    const state = await this.store.coordination();
    const lines = state.graphs
      .flatMap((graph) =>
        graph.nodes
          .filter(
            (node) => node.assignee === employee && node.status !== "done",
          )
          .map(
            (node) =>
              `- ${graph.id}/${node.id} v${String(graph.version)}: ${node.status}; 次: ${node.task.slice(0, 250)}`,
          ),
      )
      .slice(0, 5);
    const projects = new Set(
      state.graphs.flatMap((graph) =>
        graph.nodes
          .filter((node) => node.assignee === employee)
          .map((node) => node.project),
      ),
    );
    const principles = state.candidates
      .filter((one) => one.status === "active" && projects.has(one.project))
      .slice(-2)
      .flatMap((one) =>
        one.principles.map((line) => `- ${line} (source: learning/${one.id})`),
      )
      .slice(0, 7);
    return (
      (lines.length
        ? `仕事グラフ（記録であり承認ではありません）\n${lines.join("\n")}\n`
        : "") +
      (principles.length
        ? `経験からの参考方針（現在の依頼と証拠で再確認）\n${principles.join("\n")}\n`
        : "")
    );
  }
}

/** Reject corrupt state rather than silently replacing the user's records. */
export function parseCoordination(value: unknown): CoordinationState {
  const raw = object(value);
  if (
    raw["schemaVersion"] !== 1 ||
    !Array.isArray(raw["graphs"]) ||
    !Array.isArray(raw["episodes"]) ||
    !Array.isArray(raw["candidates"]) ||
    !Number.isSafeInteger(raw["cursor"]) ||
    Number(raw["cursor"]) < 0 ||
    Number(raw["cursor"]) > raw["episodes"].length
  )
    throw new Error("coordination schema invalid");
  for (const graph of raw["graphs"]) {
    const row = object(graph);
    id(row["id"]);
    word(row["owner"]);
    word(row["title"]);
    if (
      !Number.isSafeInteger(row["version"]) ||
      !Array.isArray(row["events"]) ||
      !Array.isArray(row["nodes"])
    )
      throw new Error("graph schema invalid");
    for (const node of row["nodes"]) {
      const one = object(node);
      id(one["id"]);
      word(one["task"], 2000);
      word(one["project"]);
      word(one["assignee"]);
      words(one["dependencies"]);
      words(one["resources"]);
      words(one["criteria"]);
      words(one["evidence"]);
      if (
        ![
          "pending",
          "starting",
          "running",
          "checking",
          "done",
          "blocked",
        ].includes(String(one["status"])) ||
        !Number.isInteger(one["attempts"]) ||
        typeof one["noRetry"] !== "boolean"
      )
        throw new Error("node schema invalid");
    }
  }
  for (const episode of raw["episodes"]) {
    const one = object(episode);
    word(one["id"]);
    word(one["project"]);
    words(one["evidence"]);
    if (
      !["pass", "fail", "inconclusive", "blocked"].includes(
        String(one["outcome"]),
      )
    )
      throw new Error("episode schema invalid");
  }
  for (const candidate of raw["candidates"]) {
    const one = object(candidate);
    word(one["id"]);
    word(one["project"]);
    words(one["principles"], 7);
    words(one["sources"]);
    if (!["candidate", "active", "retired"].includes(String(one["status"])))
      throw new Error("candidate schema invalid");
  }
  return value as CoordinationState;
}
