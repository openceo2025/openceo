import assert from "node:assert/strict";
import test from "node:test";
import { isSecret, Secret } from "./secret.ts";

const VALUE = "never-log-this-credential-4f2a9c";

test("a secret reveals its value only when asked", () => {
  const secret = new Secret("OPENCEO_EXAMPLE_TOKEN", VALUE);

  assert.equal(secret.reveal(), VALUE);
  assert.equal(secret.name, "OPENCEO_EXAMPLE_TOKEN");
  assert.equal(isSecret(secret), true);
});

test("the usual ways a value reaches a log produce no value", () => {
  const secret = new Secret("OPENCEO_EXAMPLE_TOKEN", VALUE);

  const rendered = [
    String(secret),
    `${secret}`,
    JSON.stringify(secret),
    JSON.stringify({ token: secret }),
    JSON.stringify({ nested: { token: secret } }),
    JSON.stringify({ ...secret }),
    Object.keys(secret).join(","),
    Object.entries(secret)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(","),
  ].join("\n");

  assert.ok(!rendered.includes(VALUE), `a secret leaked:\n${rendered}`);
  assert.ok(rendered.includes("[redacted]"));
});

test("the value is unreachable without reveal, so inspection cannot print it", () => {
  const secret = new Secret("OPENCEO_EXAMPLE_TOKEN", VALUE);

  // Node's util.inspect, and therefore console.log, prints own properties. A
  // private field is not one, which is why the value is not merely hidden by a
  // formatting hook that a caller could bypass.
  assert.deepEqual(Object.keys(secret), ["name"]);
  assert.deepEqual(Object.getOwnPropertyNames(secret), ["name"]);
  assert.deepEqual(Object.getOwnPropertySymbols(secret), []);
});

test("the variable name is preserved so a failure stays diagnosable", () => {
  const secret = new Secret("OPENCEO_EXAMPLE_TOKEN", VALUE);

  assert.equal(Object.keys(secret).includes("name"), true);
  assert.equal(secret.name, "OPENCEO_EXAMPLE_TOKEN");
});

test("an unrelated value is not treated as a secret", () => {
  const values: unknown[] = [VALUE, { reveal: () => VALUE }, null, undefined];
  for (const value of values) {
    assert.equal(isSecret(value), false);
  }
});
