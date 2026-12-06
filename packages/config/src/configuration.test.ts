import assert from "node:assert/strict";
import test from "node:test";
import {
  ADAPTER_VARIABLES,
  AUTHENTICATION_VARIABLE,
  loadConfiguration,
  PROFILE_VARIABLE,
} from "./configuration.ts";
import type { Configuration } from "./configuration.ts";
import type { EnvironmentSource } from "./environment.ts";
import type { ConfigurationError } from "./errors.ts";
import { isConfigurationError } from "./errors.ts";

const LIVE_PRODUCTION: EnvironmentSource = {
  [PROFILE_VARIABLE]: "production",
  [AUTHENTICATION_VARIABLE]: "real",
  [ADAPTER_VARIABLES.agentRuntime]: "live",
  [ADAPTER_VARIABLES.sandbox]: "live",
  [ADAPTER_VARIABLES.workflow]: "live",
};

function captureConfigurationError(
  source: EnvironmentSource,
): ConfigurationError {
  try {
    loadConfiguration(source);
  } catch (error) {
    assert.ok(
      isConfigurationError(error),
      `expected a ConfigurationError, got ${String(error)}`,
    );
    return error;
  }
  throw new Error("Expected loadConfiguration to reject this environment.");
}

test("the test and development profiles default every mode to a fake", () => {
  for (const profile of ["test", "development"]) {
    const configuration: Configuration = loadConfiguration({
      [PROFILE_VARIABLE]: profile,
    });

    assert.equal(configuration.profile, profile);
    assert.equal(configuration.authentication, "fake");
    assert.deepEqual(
      { ...configuration.adapters },
      { agentRuntime: "fake", sandbox: "fake", workflow: "fake" },
    );
  }
});

test("loading requires no ambient environment and no .env file", () => {
  const configuration = loadConfiguration({ [PROFILE_VARIABLE]: "test" });

  assert.equal(configuration.profile, "test");
  assert.ok(Object.isFrozen(configuration));
  assert.ok(Object.isFrozen(configuration.adapters));
});

test("a missing profile is reported by name", () => {
  const error = captureConfigurationError({});

  assert.equal(error.code, "INVALID_CONFIGURATION");
  assert.deepEqual([...error.variables], [PROFILE_VARIABLE]);
  assert.ok(error.issues.some((issue) => issue.includes("is required")));
});

test("every problem is reported at once, not one restart at a time", () => {
  const error = captureConfigurationError({
    [PROFILE_VARIABLE]: "staging",
    [AUTHENTICATION_VARIABLE]: "maybe",
  });

  assert.deepEqual(
    [...error.variables],
    [AUTHENTICATION_VARIABLE, PROFILE_VARIABLE].sort(),
  );
});

test("a rejected value never appears in the error", () => {
  const leak = "never-log-this-credential-4f2a9c";
  const error = captureConfigurationError({
    [PROFILE_VARIABLE]: leak,
    [`${PROFILE_VARIABLE}_TYPO`]: leak,
  });

  const rendered = [
    error.message,
    error.stack ?? "",
    ...error.issues,
    JSON.stringify({ ...error }),
  ].join("\n");

  assert.ok(!rendered.includes(leak), "the rejected value reached the error");
  assert.ok(rendered.includes(PROFILE_VARIABLE));
});

test("an empty or whitespace-only value counts as unset", () => {
  const error = captureConfigurationError({
    [PROFILE_VARIABLE]: "   ",
  });

  assert.deepEqual([...error.variables], [PROFILE_VARIABLE]);
});

test("surrounding whitespace does not change a valid value", () => {
  const configuration = loadConfiguration({ [PROFILE_VARIABLE]: "  test  " });

  assert.equal(configuration.profile, "test");
});

test("production rejects fake authentication", () => {
  const error = captureConfigurationError({
    ...LIVE_PRODUCTION,
    [AUTHENTICATION_VARIABLE]: "fake",
  });

  assert.deepEqual([...error.variables], [AUTHENTICATION_VARIABLE]);
  assert.ok(
    error.issues.some((issue) =>
      issue.includes("must not be fake in the production profile"),
    ),
  );
});

test("production rejects a fake adapter", () => {
  for (const variable of Object.values(ADAPTER_VARIABLES)) {
    const error = captureConfigurationError({
      ...LIVE_PRODUCTION,
      [variable]: "fake",
    });

    assert.deepEqual([...error.variables], [variable]);
  }
});

test("production requires every mode to be stated explicitly", () => {
  const error = captureConfigurationError({
    [PROFILE_VARIABLE]: "production",
  });

  assert.deepEqual(
    [...error.variables],
    [AUTHENTICATION_VARIABLE, ...Object.values(ADAPTER_VARIABLES)].sort(),
  );
});

test("a fully live production environment loads", () => {
  const configuration = loadConfiguration(LIVE_PRODUCTION);

  assert.equal(configuration.profile, "production");
  assert.equal(configuration.authentication, "real");
  assert.deepEqual(
    { ...configuration.adapters },
    { agentRuntime: "live", sandbox: "live", workflow: "live" },
  );
});

test("a misspelled OPENCEO_ variable is rejected instead of ignored", () => {
  const error = captureConfigurationError({
    ...LIVE_PRODUCTION,
    OPENCEO_SANDOX: "live",
  });

  assert.deepEqual([...error.variables], ["OPENCEO_SANDOX"]);
  assert.ok(
    error.issues.some((issue) =>
      issue.includes("is not a configuration variable"),
    ),
  );
});

test("variables owned by other tools are left alone", () => {
  const configuration = loadConfiguration({
    [PROFILE_VARIABLE]: "test",
    PATH: "/usr/bin",
    NODE_ENV: "test",
  });

  assert.equal(configuration.profile, "test");
});
