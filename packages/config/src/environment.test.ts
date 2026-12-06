import assert from "node:assert/strict";
import test from "node:test";
import { EnvironmentReader } from "./environment.ts";
import { isSecret } from "./secret.ts";

const MODES = ["fake", "live"] as const;

test("a valid value is returned and records no issue", () => {
  const reader = new EnvironmentReader({ OPENCEO_SANDBOX: "live" });

  assert.equal(reader.enumeration("OPENCEO_SANDBOX", MODES), "live");
  assert.deepEqual([...reader.issues], []);
});

test("a missing value uses the fallback when one is offered", () => {
  const reader = new EnvironmentReader({});

  assert.equal(
    reader.enumeration("OPENCEO_SANDBOX", MODES, { fallback: "fake" }),
    "fake",
  );
  assert.deepEqual([...reader.issues], []);
});

test("a missing value with no fallback records a required issue", () => {
  const reader = new EnvironmentReader({});

  reader.enumeration("OPENCEO_SANDBOX", MODES);

  assert.deepEqual(
    [...reader.issues],
    [
      {
        variable: "OPENCEO_SANDBOX",
        expectation: "is required and must be one of fake, live",
      },
    ],
  );
});

test("an unsupported value records the allowed set, not the value", () => {
  const reader = new EnvironmentReader({
    OPENCEO_SANDBOX: "never-log-this-credential-4f2a9c",
  });

  reader.enumeration("OPENCEO_SANDBOX", MODES);

  assert.equal(reader.issues.length, 1);
  assert.equal(reader.issues[0]?.expectation, "must be one of fake, live");
  assert.ok(
    !JSON.stringify([...reader.issues]).includes(
      "never-log-this-credential-4f2a9c",
    ),
  );
});

test("a secret is wrapped rather than returned as a string", () => {
  const reader = new EnvironmentReader({ OPENCEO_TOKEN: "  value  " });

  const secret = reader.secret("OPENCEO_TOKEN");

  assert.ok(isSecret(secret));
  assert.equal(secret.reveal(), "value");
  assert.deepEqual([...reader.issues], []);
});

test("a missing secret records an issue and never returns a usable value", () => {
  const reader = new EnvironmentReader({ OPENCEO_TOKEN: "" });

  const secret = reader.secret("OPENCEO_TOKEN");

  assert.equal(secret.reveal(), "");
  assert.equal(reader.issues.length, 1);
  assert.equal(reader.issues[0]?.variable, "OPENCEO_TOKEN");
});

test("only unread variables with the prefix are rejected", () => {
  const reader = new EnvironmentReader({
    OPENCEO_SANDBOX: "live",
    OPENCEO_TYPO: "live",
    PATH: "/usr/bin",
  });

  reader.enumeration("OPENCEO_SANDBOX", MODES);
  reader.rejectUnknown("OPENCEO_");

  assert.deepEqual(
    reader.issues.map((issue) => issue.variable),
    ["OPENCEO_TYPO"],
  );
});

test("a variable is counted as read even when its value was rejected", () => {
  const reader = new EnvironmentReader({ OPENCEO_SANDBOX: "wrong" });

  reader.enumeration("OPENCEO_SANDBOX", MODES);
  reader.rejectUnknown("OPENCEO_");

  assert.deepEqual(
    reader.issues.map((issue) => issue.expectation),
    ["must be one of fake, live"],
  );
});

test("issues accumulate in the order they were found", () => {
  const reader = new EnvironmentReader({});

  reader.enumeration("OPENCEO_A", MODES);
  reader.addIssue({ variable: "OPENCEO_B", expectation: "must be set" });

  assert.deepEqual(
    reader.issues.map((issue) => issue.variable),
    ["OPENCEO_A", "OPENCEO_B"],
  );
});
