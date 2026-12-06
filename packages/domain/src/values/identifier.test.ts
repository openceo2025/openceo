import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import {
  ID_KINDS,
  companyId,
  isIdentifierText,
  opaqueId,
  projectId,
  runId,
  sameIdentifier,
} from "./identifier.ts";

const SHORTEST = "a1b2c3d4";
const LONGEST = `a${"b".repeat(127)}`;

test("well-formed identifier text is accepted and returned unchanged", () => {
  for (const value of [
    SHORTEST,
    LONGEST,
    "company_0001".replaceAll("_", "-"),
    "run.2026.08.10",
    "cmp:tenant:0001",
    "ABCDEFGH",
    "01234567",
  ]) {
    assert.equal(opaqueId("company", value), value);
  }
});

test("every declared kind has a working constructor", () => {
  for (const kind of ID_KINDS) {
    assert.equal(opaqueId(kind, SHORTEST), SHORTEST);
  }
});

test("length boundaries are inclusive on both ends", () => {
  assert.equal(opaqueId("company", SHORTEST).length, 8);
  assert.equal(opaqueId("company", LONGEST).length, 128);
  assert.throws(() => opaqueId("company", SHORTEST.slice(1)), DomainError);
  assert.throws(() => opaqueId("company", `${LONGEST}c`), DomainError);
});

test("characters that would change the meaning of a URL or log line are rejected", () => {
  for (const value of [
    "company/0001",
    "company 0001",
    "company%2F01",
    "company?a=1",
    "company#0001",
    "company\n0001",
    "companyの識別子",
    ".leading-dot",
    "-leading-dash",
    ":leading-colon",
  ]) {
    assert.throws(
      () => opaqueId("company", value),
      DomainError,
      `expected ${JSON.stringify(value)} to be rejected`,
    );
  }
});

test("a non-string is rejected instead of being coerced", () => {
  for (const value of [undefined, null, 12345678, {}, [], Symbol("id")]) {
    assert.throws(() => opaqueId("company", value), DomainError);
  }
});

test("rejection reports the kind and shape without echoing the value", () => {
  const secretish = "token/must-not-be-logged";
  assert.throws(
    () => opaqueId("employee", secretish),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "INVALID_IDENTIFIER");
      assert.deepEqual(
        { ...error.details },
        { kind: "employee", reason: "unsupported_characters" },
      );
      assert.ok(!JSON.stringify(error.details).includes(secretish));
      return true;
    },
  );
});

test("identifier text detection agrees with the constructor", () => {
  for (const value of [SHORTEST, LONGEST, "run.2026.08.10"]) {
    assert.equal(isIdentifierText(value), true);
    assert.doesNotThrow(() => opaqueId("run", value));
  }
  for (const value of ["short", "has space", 1, null]) {
    assert.equal(isIdentifierText(value), false);
    assert.throws(() => opaqueId("run", value), DomainError);
  }
});

test("identifiers are compared byte for byte and are never normalised", () => {
  const left = companyId("Acme-0001");
  const right = companyId("acme-0001");

  assert.equal(sameIdentifier(left, left), true);
  assert.equal(sameIdentifier(left, right), false);
});

test("kinds separate identifiers in the type system, not at runtime", () => {
  // Both constructors accept the same text: the brand is erased at runtime, so
  // the compiler is the only thing preventing a project id from being passed
  // where a run id is expected. This test pins that fact so nobody writes code
  // that expects a runtime check to catch the mistake.
  const text = "shared-0001";

  assert.equal(projectId(text), runId(text));
  assert.equal(typeof projectId(text), "string");
});
