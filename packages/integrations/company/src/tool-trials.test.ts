import assert from "node:assert/strict";
import test from "node:test";

import {
  TOOL_TRIAL_LIMITS,
  isToolTrial,
  toolTrialFrom,
  toolTrialsView,
  type ToolTrial,
} from "./tool-trials.ts";

const AT = "2026-12-23T01:00:00.000Z";

const ARGS = {
  purpose: "画像生成",
  current: "画像モデルA",
  candidate: "画像モデルB",
  eval_set: "Mind Atlas の「評価セット」10件",
  quality: "10件中7件でBのほうが指示どおり",
  speed: "1枚あたりAと同じくらい",
  cost: "Bは1枚あたり2倍",
  verdict: "switch",
  evidence: "評価セット/2026-12-23 の比較ノート",
};

function trial(seq: number, purpose: string, verdict = "keep"): ToolTrial {
  const draft = toolTrialFrom(
    { ...ARGS, purpose, verdict },
    "employee-1",
    new Date(Date.parse(AT) + seq * 60_000).toISOString(),
    `trial-${String(seq)}`,
  );
  assert.ok(!("problem" in draft));
  return { ...draft, seq };
}

test("a trial with what it compared and found is recorded as given", () => {
  const draft = toolTrialFrom(ARGS, "employee-1", AT, "trial-1");
  assert.ok(!("problem" in draft));
  assert.equal(draft.kind, "trial");
  assert.equal(draft.purpose, "画像生成");
  assert.equal(draft.current, "画像モデルA");
  assert.equal(draft.candidate, "画像モデルB");
  assert.equal(draft.verdict, "switch");
  assert.equal(draft.by, "employee-1");
  assert.ok(isToolTrial({ ...draft, seq: 1 }));
});

test("a trial without a finding, a set, evidence or a verdict is refused", () => {
  for (const missing of ["purpose", "candidate", "eval_set", "evidence"]) {
    const draft = toolTrialFrom(
      { ...ARGS, [missing]: "  " },
      "employee-1",
      AT,
      "trial-1",
    );
    assert.ok("problem" in draft, missing);
    assert.match(draft.problem, new RegExp(missing));
  }
  const none = toolTrialFrom(
    { ...ARGS, quality: "", speed: "", cost: "" },
    "employee-1",
    AT,
    "trial-1",
  );
  assert.ok("problem" in none);
  assert.match(none.problem, /quality・speed・cost/u);
  const wrong = toolTrialFrom(
    { ...ARGS, verdict: "adopted" },
    "employee-1",
    AT,
    "trial-1",
  );
  assert.ok("problem" in wrong);
  assert.match(wrong.problem, /verdict/u);
});

test("words are trimmed to their limits and the current model may be empty", () => {
  const draft = toolTrialFrom(
    { ...ARGS, current: undefined, note: "あ".repeat(1000) },
    "employee-1",
    AT,
    "trial-1",
  );
  assert.ok(!("problem" in draft));
  assert.equal(draft.current, "");
  assert.equal(draft.note.length, TOOL_TRIAL_LIMITS.note);
});

test("a broken line is not a trial", () => {
  assert.equal(
    isToolTrial({ ...trial(1, "画像生成"), verdict: "maybe" }),
    false,
  );
  assert.equal(isToolTrial({ ...trial(1, "画像生成"), seq: 0 }), false);
  assert.equal(isToolTrial(null), false);
});

test("a reading shows the newest first, pages with before, and the newest of each purpose", () => {
  const trials: ToolTrial[] = [];
  for (let seq = 1; seq <= 15; seq += 1)
    trials.push(trial(seq, seq % 3 === 0 ? "動画生成" : "画像生成"));
  const view = toolTrialsView({
    trials,
    nameOf: (id) => (id === "employee-1" ? "ツムギ" : ""),
  });
  assert.equal(view.trials.length, TOOL_TRIAL_LIMITS.readTrials);
  assert.equal(view.trials[0]?.seq, 15);
  assert.equal(view.trials[0]?.by, "ツムギ");
  assert.equal(view.more, 3);
  assert.equal(view.total, 15);
  assert.deepEqual(
    view.latestByPurpose.map((one) => [one.purpose, one.seq]),
    [
      ["動画生成", 15],
      ["画像生成", 14],
    ],
  );
  const older = toolTrialsView({ trials, before: 4 });
  assert.deepEqual(
    older.trials.map((one) => one.seq),
    [3, 2, 1],
  );
  assert.equal(older.more, 0);
  const video = toolTrialsView({ trials, purpose: "動画生成" });
  assert.ok(video.trials.every((one) => one.purpose === "動画生成"));
  assert.equal(video.trials.length, 5);
});

test("a reading says that a recommendation is not a change", () => {
  const view = toolTrialsView({ trials: [trial(1, "画像生成", "switch")] });
  assert.equal(view.trials[0]?.verdictLabel, "入れ替えを勧める");
  assert.match(view.note, /社長が決めます/u);
  assert.equal(view.trials[0]?.by, "employee-1");
});
