import { resolveLayer } from "./boundaries.mjs";

/**
 * Finds source that reaches for the outside world from a layer that is not
 * allowed to.
 *
 * `INV-018` says the normal test path runs with no network and no real
 * credential. The usual way that stops being true is not a deliberate decision:
 * it is one `fetch` added inside a fake, or a `child_process` spawned to "just
 * check something", and from then on the suite passes only on a machine that
 * happens to have the thing it reached for.
 *
 * The rule is about our own source, not a dependency's internals. Fastify opens
 * a socket; that is the point of Fastify, and it is allowed in the delivery
 * layer. What is checked here is whether our code opens one itself, from a
 * layer whose job is not to talk to the outside world.
 *
 * `files` carries already-extracted specifiers and text so this module stays
 * free of file-system and parser concerns and can be unit tested directly.
 */
export function findExternalIo(files, config) {
  const policy = config.external_io;
  const errors = [];
  const forbiddenModules = new Set(policy.forbidden_modules);
  const capableLayers = new Set(policy.network_capable_layers);

  for (const file of files) {
    const resolved = resolveLayer(file.path, config.layers);
    if (resolved === null) {
      errors.push(
        `${file.path} is not covered by any layer, so its external I/O policy is unknown.`,
      );
      continue;
    }
    if (capableLayers.has(resolved.name)) {
      continue;
    }

    for (const specifier of file.specifiers) {
      // `node:net/promises` and the bare `net` spelling are the same module.
      const normalized = specifier.startsWith("node:")
        ? `node:${specifier.slice(5).split("/")[0]}`
        : `node:${specifier.split("/")[0]}`;
      if (forbiddenModules.has(normalized)) {
        errors.push(
          `${file.path} imports ${specifier}; layer "${resolved.name}" must not perform external I/O (INV-018).`,
        );
      }
    }

    for (const global of policy.forbidden_globals) {
      // Matched as a whole word followed by a call or member access, so a
      // comment mentioning fetch, or a property named `fetchPolicy`, is not a
      // finding. A string that merely contains the word is not a call either.
      const pattern = new RegExp(`(?<![\\w.$"'\`])${global}\\s*\\(`, "u");
      if (pattern.test(stripComments(file.text))) {
        errors.push(
          `${file.path} calls ${global}(); layer "${resolved.name}" must not perform external I/O (INV-018).`,
        );
      }
    }
  }

  return errors;
}

/**
 * Removes comments before matching, so that prose explaining why a file does
 * not call `fetch` is not itself reported as a call to `fetch`.
 *
 * It is a scanner, not a parser: it tracks strings and template literals only
 * well enough to avoid mistaking a `//` inside a URL for a comment.
 */
export function stripComments(text) {
  let result = "";
  let index = 0;
  let state = "code";

  while (index < text.length) {
    const character = text[index];
    const next = text[index + 1];

    if (state === "code") {
      if (character === "/" && next === "/") {
        state = "line-comment";
        index += 2;
        continue;
      }
      if (character === "/" && next === "*") {
        state = "block-comment";
        index += 2;
        continue;
      }
      if (character === '"' || character === "'" || character === "`") {
        state = character;
        result += character;
        index += 1;
        continue;
      }
      result += character;
      index += 1;
      continue;
    }

    if (state === "line-comment") {
      if (character === "\n") {
        state = "code";
        result += character;
      }
      index += 1;
      continue;
    }

    if (state === "block-comment") {
      if (character === "*" && next === "/") {
        state = "code";
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }

    // Inside a string or template literal.
    if (character === "\\") {
      result += text.slice(index, index + 2);
      index += 2;
      continue;
    }
    result += character;
    if (character === state) {
      state = "code";
    }
    index += 1;
  }

  return result;
}
