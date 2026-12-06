import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "../scripts/lib/backlog.mjs";
import {
  checkImports,
  classifySpecifier,
  matchesGlob,
  resolveLayer,
  validateWorkspacePackages,
} from "../scripts/lib/boundaries.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const config = readJson(
  path.join(repositoryRoot, "config", "architecture-boundaries.json"),
);

const workspacePackages = [
  {
    dir: "packages/domain",
    name: "@openceo/domain",
    owner: "openceo2025",
    declaredDependencies: [],
  },
  {
    dir: "packages/contracts",
    name: "@openceo/contracts",
    owner: "openceo2025",
    declaredDependencies: [],
  },
  {
    dir: "packages/database",
    name: "@openceo/database",
    owner: "openceo2025",
    declaredDependencies: ["@openceo/domain"],
  },
  {
    dir: "packages/integrations",
    name: "@openceo/integrations",
    owner: "openceo2025",
    declaredDependencies: ["@openceo/domain"],
  },
  {
    dir: "apps/web",
    name: "@openceo/web",
    owner: "openceo2025",
    declaredDependencies: [
      "@openceo/domain",
      "@openceo/contracts",
      "@openceo/database",
      "@openceo/integrations",
    ],
  },
];

function file(relativePath, specifiers) {
  const packageDir = workspacePackages.find((candidate) =>
    relativePath.startsWith(`${candidate.dir}/`),
  ).dir;
  return { path: relativePath, packageDir, specifiers };
}

function check(files) {
  return checkImports(files, workspacePackages, config);
}

test("a trailing ** matches the directory itself and everything under it", () => {
  assert.equal(matchesGlob("packages/database", "packages/database/**"), true);
  assert.equal(
    matchesGlob("packages/database/src/client.ts", "packages/database/**"),
    true,
  );
  assert.equal(
    matchesGlob("packages/database-legacy", "packages/database/**"),
    false,
  );
  assert.equal(matchesGlob("packages/domain/src/a.ts", "packages/*"), false);
  assert.equal(matchesGlob("packages/domain", "packages/*"), true);
  assert.equal(
    matchesGlob(
      "packages/workflows/src/workflows/run.ts",
      "packages/workflows/**/workflows/**",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "packages/workflows/src/activities/run.ts",
      "packages/workflows/**/workflows/**",
    ),
    false,
  );
});

test("a leading ** matches at any depth, including none", () => {
  assert.equal(
    matchesGlob("packages/domain/src/a.test.ts", "**/*.test.ts"),
    true,
  );
  assert.equal(matchesGlob("a.test.ts", "**/*.test.ts"), true);
  assert.equal(matchesGlob("packages/domain/src/a.ts", "**/*.test.ts"), false);
  assert.equal(matchesGlob("packages/domain/src/a.tsx", "**/*.test.ts"), false);
});

test("the most specific layer wins when patterns overlap", () => {
  assert.equal(
    resolveLayer("apps/web/src/page.tsx", config.layers).name,
    "web",
  );
  assert.equal(
    resolveLayer("apps/api/src/server.ts", config.layers).name,
    "delivery",
  );
  assert.equal(resolveLayer("packages/unknown/src/a.ts", config.layers), null);
});

test("specifiers are classified by kind, not by spelling", () => {
  assert.deepEqual(classifySpecifier("./errors.ts"), {
    kind: "relative",
    name: "./errors.ts",
  });
  assert.equal(classifySpecifier("node:fs").kind, "builtin");
  assert.equal(classifySpecifier("fs").kind, "builtin");
  assert.deepEqual(classifySpecifier("@openceo/domain/sub"), {
    kind: "external",
    name: "@openceo/domain",
  });
  assert.deepEqual(classifySpecifier("drizzle-orm/pg-core"), {
    kind: "external",
    name: "drizzle-orm",
  });
});

test("the repository packages declare one owner and a unique @openceo name", () => {
  assert.deepEqual(validateWorkspacePackages(workspacePackages, config), []);

  const errors = validateWorkspacePackages(
    [
      { dir: "packages/domain", name: "domain", declaredDependencies: [] },
      {
        dir: "packages/contracts",
        name: "@openceo/domain",
        owner: "  ",
        declaredDependencies: [],
      },
      {
        dir: "packages/elsewhere",
        name: "@openceo/elsewhere",
        owner: "openceo2025",
        declaredDependencies: [],
      },
    ],
    config,
  );

  assert.ok(errors.some((error) => error.includes("name must match")));
  assert.ok(errors.some((error) => error.includes("exactly one owner")));
  assert.ok(
    errors.some((error) =>
      error.includes(
        "not covered by any layer in config/architecture-boundaries.json",
      ),
    ),
  );
});

test("a domain import of a framework or provider package is rejected", () => {
  const errors = check([
    file("packages/domain/src/policy.ts", ["fastify", "next", "stripe"]),
  ]);

  assert.equal(errors.length, 3);
  for (const specifier of ["fastify", "next", "stripe"]) {
    assert.ok(
      errors.some(
        (error) =>
          error.includes(specifier) &&
          error.includes(
            'layer "domain" allows no external runtime dependency',
          ),
      ),
      `${specifier} was not rejected`,
    );
  }
});

test("a domain import of persistence or an adapter package is rejected", () => {
  const errors = check([
    file("packages/domain/src/policy.ts", [
      "@openceo/database",
      "@openceo/integrations",
    ]),
  ]);

  assert.ok(errors.some((error) => error.includes("BOUNDARY-001")));
  assert.ok(
    errors.some((error) =>
      error.includes('layer "domain" may not depend on layer "database"'),
    ),
  );
  assert.ok(
    errors.some((error) =>
      error.includes('layer "domain" may not depend on layer "integrations"'),
    ),
  );
});

test("a web import of persistence or a provider SDK is rejected", () => {
  const errors = check([
    file("apps/web/src/page.tsx", [
      "@openceo/database",
      "@openceo/integrations",
      "stripe",
      "drizzle-orm",
    ]),
  ]);

  assert.ok(
    errors.some(
      (error) =>
        error.includes("BOUNDARY-002") && error.includes("packages/database"),
    ),
  );
  assert.ok(
    errors.some(
      (error) =>
        error.includes("BOUNDARY-002") &&
        error.includes("packages/integrations"),
    ),
  );
  assert.ok(
    errors.some(
      (error) => error.includes("stripe") && error.includes('"provider" group'),
    ),
  );
  assert.ok(
    errors.some(
      (error) =>
        error.includes("drizzle-orm") && error.includes('"database" group'),
    ),
  );
});

test("a web import of allowed packages passes", () => {
  assert.deepEqual(
    check([
      file("apps/web/src/page.tsx", ["@openceo/domain", "@openceo/contracts"]),
    ]),
    [],
  );
});

test("domain source may not import built-in modules, but its tests may", () => {
  assert.deepEqual(
    check([
      file("packages/domain/src/policy.test.ts", [
        "node:test",
        "node:assert/strict",
      ]),
    ]),
    [],
  );

  const errors = check([
    file("packages/domain/src/policy.ts", ["node:fs", "node:test"]),
  ]);
  assert.equal(errors.length, 2);
  assert.ok(errors.every((error) => error.includes("does not allow it")));
});

test("workflow code may not import non-deterministic modules", () => {
  const workflowPackages = [
    {
      dir: "packages/workflows",
      name: "@openceo/workflows",
      owner: "openceo2025",
      declaredDependencies: [],
    },
  ];
  const errors = checkImports(
    [
      {
        path: "packages/workflows/src/workflows/run.ts",
        packageDir: "packages/workflows",
        specifiers: ["node:fs", "node:crypto"],
      },
    ],
    workflowPackages,
    config,
  );

  assert.equal(errors.length, 2);
  assert.ok(errors.every((error) => error.includes("BOUNDARY-003")));
});

test("a relative import may not escape its own package", () => {
  const errors = check([
    file("packages/domain/src/policy.ts", ["../../contracts/src/index.ts"]),
  ]);

  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes("reaches outside its package"));
});

test("an undeclared workspace dependency is rejected", () => {
  const errors = check([
    file("packages/database/src/repository.ts", ["@openceo/contracts"]),
  ]);

  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes("does not declare in dependencies"));
});

test("a @openceo specifier that is not a workspace package is rejected", () => {
  const errors = check([
    file("packages/domain/src/policy.ts", ["@openceo/imaginary"]),
  ]);

  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes("not a workspace package"));
});

test("a file outside every layer is reported instead of silently skipped", () => {
  const errors = checkImports(
    [
      {
        path: "packages/elsewhere/src/a.ts",
        packageDir: "packages/elsewhere",
        specifiers: ["stripe"],
      },
    ],
    workspacePackages,
    config,
  );

  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes("not covered by any layer"));
});
