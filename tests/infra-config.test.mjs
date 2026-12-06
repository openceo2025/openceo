import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  isRemovableVolume,
  planReset,
  PROJECT_NAME,
  PROJECT_VOLUMES,
  REQUIRED_EXTENSIONS,
  SERVICES,
  VOLUME_NAMESPACE,
} from "../scripts/lib/infra-config.mjs";

/**
 * The reset rule is tested without a container runtime, because it is the one
 * decision in the infrastructure scripts that destroys something. A rule that
 * could only be exercised by actually running a reset would be a rule nobody
 * exercises.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const compose = fs.readFileSync(
  path.join(repositoryRoot, "infra", "docker-compose.yml"),
  "utf8",
);

test("a reset with no arguments targets exactly this project's volumes", () => {
  const { removable, refused } = planReset([]);
  assert.deepEqual(removable, [...PROJECT_VOLUMES]);
  assert.deepEqual(refused, []);
});

test("a volume outside the project namespace is refused", () => {
  const { removable, refused } = planReset([
    "postgres-data",
    "some-other-project_postgres-data",
    "/var/lib/postgresql/data",
  ]);
  assert.deepEqual(removable, []);
  assert.equal(refused.length, 3);
  for (const entry of refused) {
    assert.match(entry.reason, /outside the openceo-dev_ namespace/);
  }
});

test("a name inside the namespace but not declared is still refused", () => {
  // A prefix test alone would accept this, and "anything" is what a mistake
  // looks like.
  const { removable, refused } = planReset([`${VOLUME_NAMESPACE}anything`]);
  assert.deepEqual(removable, []);
  assert.match(refused[0].reason, /not one of this project's declared volumes/);
});

test("one bad target refuses the whole plan", () => {
  const { removable, refused } = planReset([
    PROJECT_VOLUMES[0],
    "unrelated_volume",
  ]);
  assert.equal(removable.length, 1);
  assert.equal(refused.length, 1);
});

test("removable volumes are an allowlist, not a pattern", () => {
  assert.equal(isRemovableVolume(PROJECT_VOLUMES[0]), true);
  for (const name of [
    "",
    "openceo-dev_",
    "openceo-dev_postgres-data-backup",
    "openceo-dev_postgres-dat",
    "xopenceo-dev_postgres-data",
  ]) {
    assert.equal(isRemovableVolume(name), false, name);
  }
});

test("every image is pinned to a digest, not only to a tag", () => {
  const images = [...compose.matchAll(/^\s*image:\s*(\S+)$/gm)].map(
    (match) => match[1],
  );
  assert.equal(images.length, 3, images.join(", "));
  for (const image of images) {
    assert.match(image, /@sha256:[0-9a-f]{64}$/, image);
  }
});

test("the compose project name matches what reset validates against", () => {
  assert.match(compose, new RegExp(`^name:\\s*${PROJECT_NAME}$`, "m"));
  for (const name of PROJECT_VOLUMES) {
    assert.ok(compose.includes(`name: ${name}`), name);
  }
});

test("every published port binds to the loopback address only", () => {
  const published = [...compose.matchAll(/^\s*-\s*"([^"]+)"$/gm)]
    .map((match) => match[1])
    .filter((value) => /^\d|^127\./.test(value));
  assert.ok(published.length >= 3, published.join(", "));
  for (const mapping of published) {
    assert.match(mapping, /^127\.0\.0\.1:/, mapping);
  }
});

test("no service publishes a default port that could collide with a local install", () => {
  for (const service of Object.values(SERVICES)) {
    assert.notEqual(service.port, service.container, JSON.stringify(service));
  }
  assert.equal(SERVICES.postgres.port, 55432);
});

test("the initialisation script creates exactly the required extensions", () => {
  const initialisation = fs.readFileSync(
    path.join(
      repositoryRoot,
      "infra",
      "postgres",
      "init",
      "01-openceo-extensions.sql",
    ),
    "utf8",
  );
  for (const extension of REQUIRED_EXTENSIONS) {
    assert.match(
      initialisation,
      new RegExp(`CREATE EXTENSION IF NOT EXISTS ${extension};`),
      extension,
    );
  }
});

test("stopping the stack never removes a volume", () => {
  const runner = fs.readFileSync(
    path.join(repositoryRoot, "scripts", "infra.mjs"),
    "utf8",
  );
  const downCommand = runner.slice(
    runner.indexOf("function commandDown"),
    runner.indexOf("function commandReset"),
  );
  // The argument list, not the surrounding text: a comment explaining why the
  // flag is absent must not read as the flag being present.
  const composeCall = /compose\(\[(?<args>[^\]]*)\]/u.exec(downCommand);
  assert.ok(composeCall?.groups !== undefined, "down must run compose");
  const composeArguments = composeCall.groups["args"];
  assert.match(composeArguments, /"down"/);
  assert.equal(
    /--volumes|"-v"/.test(composeArguments),
    false,
    "`down` must not remove volumes; that is what `reset` is for",
  );
});
