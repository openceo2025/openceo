import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { companyEnv } from "../scripts/lib/company-env.mjs";

test("the company's parts get CLAUDE_CODE_ARTIFACT=1 and none of this window's Claude variables", () => {
  const source = {
    CLAUDECODE: "1",
    CLAUDE_CODE_ENTRYPOINT: "cli",
    CLAUDE_CODE_SSE_PORT: "12345",
    CLAUDE_CODE_ARTIFACT: "0",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
    PORT: "4000",
    PATH: "/usr/bin",
    MIND_ATLAS_DIR: "../mind_atlas",
  };
  const env = companyEnv(source);
  assert.deepEqual(env, {
    PATH: "/usr/bin",
    MIND_ATLAS_DIR: "../mind_atlas",
    CLAUDE_CODE_ARTIFACT: "1",
  });
  assert.equal(
    source.CLAUDECODE,
    "1",
    "the window's own environment is left as it was",
  );
});

test("the child's room still removes every Claude variable, the Artifact one too", () => {
  const child = readFileSync(
    new URL("../scripts/child.mjs", import.meta.url),
    "utf8",
  );
  assert.match(child, /\^\(CLAUDE\|CLAUDECODE\$\|ANTHROPIC_BASE_URL\$\)/u);
  assert.doesNotMatch(child, /CLAUDE_CODE_ARTIFACT/u);
});
