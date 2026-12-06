import assert from "node:assert/strict";
import test from "node:test";
import { Value } from "@sinclair/typebox/value";
import type { TSchema } from "@sinclair/typebox";
import {
  CommitSha,
  Digest,
  Money,
  Nullable,
  OpaqueId,
  ProjectRelativePath,
  Sequence,
  StableCode,
  TraceId,
  UtcTimestamp,
  WorkspacePath,
} from "./primitives.ts";

function accepts(schema: TSchema, values: readonly unknown[]) {
  for (const value of values) {
    assert.equal(
      Value.Check(schema, value),
      true,
      `expected to accept ${JSON.stringify(value)}`,
    );
  }
}

function rejects(schema: TSchema, values: readonly unknown[]) {
  for (const value of values) {
    assert.equal(
      Value.Check(schema, value),
      false,
      `expected to reject ${JSON.stringify(value)}`,
    );
  }
}

test("an opaque identifier accepts the published character set and bounds", () => {
  accepts(OpaqueId, ["run_demo_0001", "a.b:c-d_e", "A".repeat(128)]);
  rejects(OpaqueId, [
    "short",
    "A".repeat(129),
    "-leading-dash",
    "has space",
    "has/slash",
    "has%25",
    42,
    null,
  ]);
});

test("a timestamp accepts only canonical UTC with three fractional digits", () => {
  accepts(UtcTimestamp, ["2026-08-09T00:00:04.000Z"]);
  rejects(UtcTimestamp, [
    // Second precision, a numeric offset, a lowercase z, and microseconds are
    // all one instant spelled differently. Two spellings of one instant must
    // not exist inside a system that compares fingerprints byte for byte.
    "2026-08-09T00:00:04Z",
    "2026-08-09T09:00:04+09:00",
    "2026-08-09T00:00:04.000z",
    "2026-08-09T00:00:04.000000Z",
    "2026-08-09 00:00:04.000Z",
  ]);
});

test("a timestamp that matches the pattern but denotes no real instant is rejected", () => {
  // Date.parse rolls both of these forward instead of refusing them, so the
  // pattern alone would let an impossible expiry or posting date through.
  rejects(UtcTimestamp, [
    "2026-02-30T00:00:00.000Z",
    "2026-01-01T24:00:00.000Z",
    "2026-13-01T00:00:00.000Z",
  ]);
  accepts(UtcTimestamp, ["2028-02-29T00:00:00.000Z"]);
});

test("a digest carries its algorithm and the exact hex length that algorithm produces", () => {
  accepts(Digest, [`sha256:${"a".repeat(64)}`, `sha512:${"f".repeat(128)}`]);
  rejects(Digest, [
    // A truncated hash is still valid hex and would be far easier to collide.
    `sha256:${"a".repeat(63)}`,
    `sha512:${"a".repeat(64)}`,
    "a".repeat(64),
    `sha256:${"A".repeat(64)}`,
    `md5:${"a".repeat(32)}`,
  ]);
});

test("a trace identifier is 32 lowercase hex characters", () => {
  accepts(TraceId, ["0123456789abcdef0123456789abcdef"]);
  rejects(TraceId, [
    "0123456789ABCDEF0123456789ABCDEF",
    "0123456789abcdef",
    "",
  ]);
});

test("a sequence starts at one, because zero means nothing consumed yet", () => {
  accepts(Sequence, [1, 2, 9007199254740991]);
  rejects(Sequence, [0, -1, 1.5, "1"]);
});

test("a stable code carries no value from untrusted input", () => {
  accepts(StableCode, ["SANDBOX_PROVISION_TIMEOUT", "E2"]);
  rejects(StableCode, ["lower_case", "TRAILING_", "_LEADING", "HAS SPACE"]);
});

test("a project relative path cannot escape the project", () => {
  accepts(ProjectRelativePath, [
    "src/example.ts",
    "a",
    ".github/workflows/ci.yml",
  ]);
  rejects(ProjectRelativePath, [
    // A traversal that survives validation would let a sandbox report writes
    // outside its own project as if they were inside it.
    "../secret",
    "src/../../secret",
    "src/..",
    "/absolute/path",
    "C:/windows/path",
    "src\\windows\\separator",
    "",
    "src//double",
  ]);
});

test("a workspace path is named as people name files, and still cannot escape", () => {
  accepts(WorkspacePath, [
    "src/example.ts",
    "野菜カード/ルール.md",
    "My Documents/meeting notes.md",
    "資料/会議　メモ（第2回）・最新.md",
    "emoji/🍅.md",
    ".github/workflows/ci.yml",
  ]);
  rejects(WorkspacePath, [
    "../secret",
    "野菜/../../secret",
    "..",
    "/absolute/path",
    "C:/windows/path",
    "c:relative",
    "src\\windows\\separator",
    "",
    "src//double",
    " leading/space",
    "trailing /space",
    "line\nbreak",
    "tab\there",
    // A right-to-left override makes "txt.exe" read as "exe.txt".
    "invoice\u202etxt.exe",
    "zero\u200bwidth",
    "bom\ufeff",
    "glob*",
    "what?",
    'quote"d',
    "pipe|d",
    "<angle>",
    "x".repeat(1025),
  ]);
});

test("a workspace path means the same to a validator with the Unicode flag", () => {
  // TypeBox compiles patterns without the flag; Ajv and most JSON Schema
  // validators compile them with it.
  const plain = new RegExp(WorkspacePath.pattern ?? "");
  const unicode = new RegExp(WorkspacePath.pattern ?? "", "u");
  for (const value of [
    "野菜カード/ルール.md",
    "emoji/🍅.md",
    "invoice\u202etxt.exe",
    "a/../b",
    "trailing /space",
  ]) {
    assert.equal(plain.test(value), unicode.test(value), value);
  }
});

test("a commit name is a full object name, not an abbreviation", () => {
  accepts(CommitSha, ["0".repeat(40)]);
  rejects(CommitSha, ["0".repeat(7), "0".repeat(41), "G".repeat(40)]);
});

test("money is an integer minor amount and a currency, with one spelling of zero", () => {
  accepts(Money, [
    { minorUnits: "0", currency: "JPY" },
    { minorUnits: "-1500", currency: "USD" },
    { minorUnits: "99999999999999999999999999", currency: "EUR" },
  ]);
  rejects(Money, [
    { minorUnits: "-0", currency: "JPY" },
    { minorUnits: "007", currency: "JPY" },
    { minorUnits: "1.5", currency: "JPY" },
    { minorUnits: 1500, currency: "JPY" },
    { minorUnits: "1500", currency: "jpy" },
    { minorUnits: "1500", currency: "JPY", note: "extra" },
    { minorUnits: "1500" },
  ]);
});

test("a nullable field keeps the key present rather than allowing it to be absent", () => {
  const schema = Nullable(Digest);
  accepts(schema, [null, `sha256:${"a".repeat(64)}`]);
  rejects(schema, [undefined, "", "not-a-digest"]);
});
