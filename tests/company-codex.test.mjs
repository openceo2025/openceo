import assert from "node:assert/strict";
import test from "node:test";
import { companyCodexEnv } from "../scripts/lib/company-codex.mjs";

test("the launcher selects the installed desktop CLI without changing explicit CLI or WSL choices", () => {
  const options = {
    platform: "win32",
    installed: () => "C:\\Codex app\\codex.exe",
  };
  assert.equal(
    companyCodexEnv({}, options).MIND_ATLAS_CODEX_BIN,
    "C:\\Codex app\\codex.exe",
  );
  for (const env of [
    { MIND_ATLAS_CODEX_BIN: "custom" },
    { MIND_ATLAS_CODEX_USE_WSL: "1" },
    { MIND_ATLAS_CODEX_USE_WSL: "true" },
  ])
    assert.equal(companyCodexEnv(env, options), env);
  const env = { PATH: "kept" };
  assert.equal(companyCodexEnv(env, { ...options, installed: () => "" }), env);
  assert.equal(companyCodexEnv(env, { ...options, platform: "linux" }), env);
  assert.deepEqual(env, { PATH: "kept" });
});
