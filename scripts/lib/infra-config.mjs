/**
 * The facts about the local stack that both the runner and its tests need.
 *
 * They live here, apart from the process handling, so that the one genuinely
 * dangerous decision — which volumes `infra:reset` is allowed to destroy — is a
 * pure function that can be tested without a container runtime.
 */

/** The compose project name. Must match `name:` in infra/docker-compose.yml. */
export const PROJECT_NAME = "openceo-dev";

/**
 * The prefix every volume this project owns must carry.
 *
 * `infra:reset` refuses anything else. A reset that trusted its argument would
 * be one typo away from deleting a volume belonging to unrelated work, and the
 * developer running it would have no warning and no undo.
 */
export const VOLUME_NAMESPACE = `${PROJECT_NAME}_`;

/** Volumes this project owns. Exactly these may be removed by a reset. */
export const PROJECT_VOLUMES = Object.freeze([
  `${VOLUME_NAMESPACE}postgres-data`,
]);

export const SERVICES = Object.freeze({
  postgres: { host: "127.0.0.1", port: 55432, container: 5432 },
  temporal: { host: "127.0.0.1", port: 57233, container: 7233 },
  temporalUi: { host: "127.0.0.1", port: 58080, container: 8080 },
});

/** The local-only database identity. Never a production credential. */
export const DATABASE = Object.freeze({
  user: "openceo",
  database: "openceo",
});

/** Extensions the server must actually offer before the stack is usable. */
export const REQUIRED_EXTENSIONS = Object.freeze(["ltree", "vector"]);

/**
 * Decides whether a reset may remove a named volume.
 *
 * Written as an allowlist against the exact names this project declares, not as
 * a prefix test alone. A prefix test would accept `openceo-dev_anything`, and
 * "anything" is precisely what a mistake looks like.
 */
export function isRemovableVolume(name) {
  return PROJECT_VOLUMES.includes(name);
}

/**
 * Splits requested targets into what may be removed and what must be refused,
 * with a reason for each refusal.
 */
export function planReset(requested) {
  const targets = requested.length === 0 ? [...PROJECT_VOLUMES] : requested;
  const removable = [];
  const refused = [];

  for (const name of targets) {
    if (isRemovableVolume(name)) {
      removable.push(name);
      continue;
    }
    refused.push({
      name,
      reason: name.startsWith(VOLUME_NAMESPACE)
        ? `is not one of this project's declared volumes (${PROJECT_VOLUMES.join(", ")})`
        : `is outside the ${VOLUME_NAMESPACE} namespace this project owns`,
    });
  }

  return { removable, refused };
}
