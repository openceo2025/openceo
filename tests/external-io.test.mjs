import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "../scripts/lib/backlog.mjs";
import { findExternalIo, stripComments } from "../scripts/lib/external-io.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const config = readJson(
  path.join(repositoryRoot, "config", "architecture-boundaries.json"),
);

function file(relativePath, specifiers = [], text = "") {
  return { path: relativePath, specifiers, text };
}

test("a network import from an offline layer is reported", () => {
  const errors = findExternalIo(
    [file("packages/domain/src/values/leak.ts", ["node:https"])],
    config,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /node:https/);
  assert.match(errors[0], /INV-018/);
});

test("a submodule and the bare spelling are the same module", () => {
  for (const specifier of ["node:net/promises", "node:dns/promises"]) {
    assert.equal(
      findExternalIo([file("packages/testkit/src/a.ts", [specifier])], config)
        .length,
      1,
      specifier,
    );
  }
});

test("a layer that exists to talk to the outside world is exempt", () => {
  // Fastify opens a socket; that is the point of Fastify, and the delivery
  // layer is where that belongs.
  assert.deepEqual(
    findExternalIo(
      [file("apps/api/src/server.ts", ["node:http"], "await fetch(url);")],
      config,
    ),
    [],
  );
});

test("a call to a network global is reported", () => {
  const errors = findExternalIo(
    [file("packages/sandbox/src/a.ts", [], "const r = await fetch(url);")],
    config,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fetch\(\)/);
});

test("prose about fetch is not a call to fetch", () => {
  assert.deepEqual(
    findExternalIo(
      [
        file(
          "packages/sandbox/src/a.ts",
          [],
          "// This module must never call fetch(url).\nconst x = 1;",
        ),
      ],
      config,
    ),
    [],
  );
});

test("a property that merely ends in the name is not a call", () => {
  assert.deepEqual(
    findExternalIo(
      [file("packages/domain/src/a.ts", [], "client.fetch(url);")],
      config,
    ),
    [],
  );
});

test("a file outside every layer is reported rather than skipped", () => {
  const errors = findExternalIo(
    [file("packages/unknown/src/a.ts", [])],
    config,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /not covered by any layer/);
});

test("comment stripping leaves strings alone", () => {
  assert.equal(stripComments("const a = 1; // fetch(x)\n"), "const a = 1; \n");
  assert.equal(stripComments("/* fetch(x) */const a = 1;"), "const a = 1;");
  // A `//` inside a string is not the start of a comment.
  assert.equal(
    stripComments('const url = "https://example.test/a";'),
    'const url = "https://example.test/a";',
  );
  assert.equal(
    stripComments('const a = "\\" // not a comment";'),
    'const a = "\\" // not a comment";',
  );
});
