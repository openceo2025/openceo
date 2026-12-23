import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { BridgePort, RunEvent, StartRunRequest } from "./bridge.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";
import type { ToolTrialsView } from "./tool-trials.ts";

class QuietBridge implements BridgePort {
  async capabilities() {
    return [
      {
        provider: "codex",
        route: "codex-app-server",
        available: true,
        reason: "",
      },
    ];
  }
  async startRun(request: StartRunRequest) {
    void request;
    return { runId: "run-1" };
  }
  async follow(
    _runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ) {
    await onEvent({ kind: "lifecycle", status: "completed", sequence: 1 });
  }
  async describe(runId: string) {
    return {
      runId,
      status: "completed",
      route: "codex-app-server",
      text: "",
      error: "",
      session: null,
    };
  }
  async resolveApproval() {}
  async answerQuestion() {}
  async interrupt() {}
}

async function fixture(options: { child?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "tool-trials-company-"));
  const store = new CompanyStore(dir);
  const profile = await store.hire({
    name: "道具係",
    look: "look-a",
    agency: "openai-plan",
    tool: "codex",
    model: "synthetic-model",
    effort: "high",
  });
  const service = new CompanyService({
    store,
    bridge: new QuietBridge(),
    publisher: null,
    constitution: null,
    child: options.child === true,
    settleMs: 0,
  });
  const token = await store.toolToken(profile.id);
  return {
    dir,
    store,
    profile,
    service,
    token,
    cleanup: async () => {
      await service.idle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const TRIAL = {
  purpose: "動画生成",
  current: "動画モデルA",
  candidate: "動画モデルB",
  eval_set: "評価セット 10件",
  quality: "動きの破綻が10件中2件に減った",
  cost: "1本あたり1.5倍",
  verdict: "switch",
  evidence: "評価セット/比較ノート",
};

test("an employee records a trial, which lands in the company's file and changes nothing", async () => {
  const f = await fixture();
  try {
    const answer = (await f.service.useTool(f.token, {
      tool: "record_tool_trial",
      args: TRIAL,
    })) as { recorded: boolean; seq: number; next: string };
    assert.equal(answer.recorded, true);
    assert.equal(answer.seq, 1);
    assert.match(answer.next, /ask_owner/u);
    assert.match(answer.next, /何も入れ替えません/u);
    const file = await readFile(
      join(f.store.root, "tool-trials.jsonl"),
      "utf8",
    );
    assert.equal(file.trim().split("\n").length, 1);
    const kept = await f.store.toolTrials();
    assert.equal(kept[0]?.by, f.profile.id);
    assert.equal(kept[0]?.candidate, "動画モデルB");
    // The employee's model is what it was.
    const employee = (await f.store.employees()).find(
      (one) => one.id === f.profile.id,
    );
    assert.equal(employee?.model, "synthetic-model");
  } finally {
    await f.cleanup();
  }
});

test("a trial missing what it found is not recorded", async () => {
  const f = await fixture();
  try {
    const answer = (await f.service.useTool(f.token, {
      tool: "record_tool_trial",
      args: { ...TRIAL, quality: "", cost: "" },
    })) as { recorded: boolean; reason: string };
    assert.equal(answer.recorded, false);
    assert.match(answer.reason, /quality・speed・cost/u);
    assert.equal((await f.store.toolTrials()).length, 0);
  } finally {
    await f.cleanup();
  }
});

test("a reading names who tried, newest first, with the newest of each purpose", async () => {
  const f = await fixture();
  try {
    for (const purpose of ["動画生成", "画像生成", "動画生成"])
      await f.service.useTool(f.token, {
        tool: "record_tool_trial",
        args: { ...TRIAL, purpose, verdict: "keep" },
      });
    const view = (await f.service.useTool(f.token, {
      tool: "read_tool_trials",
      args: {},
    })) as ToolTrialsView;
    assert.deepEqual(
      view.trials.map((one) => one.seq),
      [3, 2, 1],
    );
    assert.equal(view.trials[0]?.by, "道具係");
    assert.deepEqual(
      view.latestByPurpose.map((one) => one.purpose),
      ["動画生成", "画像生成"],
    );
    const older = (await f.service.useTool(f.token, {
      tool: "read_tool_trials",
      args: { before: 2 },
    })) as ToolTrialsView;
    assert.deepEqual(
      older.trials.map((one) => one.seq),
      [1],
    );
  } finally {
    await f.cleanup();
  }
});

test("the child's room refuses the trial tools", async () => {
  const f = await fixture({ child: true });
  try {
    for (const tool of ["record_tool_trial", "read_tool_trials"])
      await assert.rejects(
        f.service.useTool(f.token, { tool, args: TRIAL }),
        /この部屋では/u,
      );
    assert.equal((await f.store.toolTrials()).length, 0);
  } finally {
    await f.cleanup();
  }
});

test("the owner's improvement screen shows the trials and refuses the child's room", async () => {
  const f = await fixture();
  try {
    await f.service.useTool(f.token, {
      tool: "record_tool_trial",
      args: TRIAL,
    });
    const view = await f.service.improvementView();
    assert.equal(view.trials.latestByPurpose[0]?.candidate, "動画モデルB");
    assert.equal(view.trials.latestByPurpose[0]?.by, "道具係");
    assert.equal(view.tools.at, null);
    assert.deepEqual(view.content, []);
  } finally {
    await f.cleanup();
  }
  const child = await fixture({ child: true });
  try {
    await assert.rejects(child.service.improvementView(), /この部屋では/u);
  } finally {
    await child.cleanup();
  }
});
