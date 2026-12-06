import assert from "node:assert/strict";
import test from "node:test";
import {
  findOutsideScope,
  matchesAllowedPath,
} from "../scripts/lib/task-scope.mjs";

test("exact paths match only the exact repository path", () => {
  assert.equal(matchesAllowedPath("README.md", "README.md"), true);
  assert.equal(matchesAllowedPath("docs/README.md", "README.md"), false);
});

test("recursive directory rules match the directory and descendants", () => {
  assert.equal(
    matchesAllowedPath("packages/domain", "packages/domain/**"),
    true,
  );
  assert.equal(
    matchesAllowedPath("packages/domain/src/id.ts", "packages/domain/**"),
    true,
  );
  assert.equal(
    matchesAllowedPath("packages/database/src/id.ts", "packages/domain/**"),
    false,
  );
});

test("Windows separators are normalized before matching", () => {
  assert.equal(
    matchesAllowedPath("docs\\security\\baseline.md", "docs/security/**"),
    true,
  );
});

test("outside-scope paths are reported", () => {
  assert.deepEqual(
    findOutsideScope(
      ["packages/domain/src/id.ts", "apps/web/src/page.tsx"],
      ["packages/domain/**"],
    ),
    ["apps/web/src/page.tsx"],
  );
});
