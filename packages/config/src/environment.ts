import type { Issue } from "./errors.ts";
import { Secret } from "./secret.ts";

/**
 * Any string map: `process.env`, a fixture, or a secret manager's output. The
 * package never reads the ambient environment itself, so tests need no `.env`
 * file and no global mutation.
 */
export type EnvironmentSource = Readonly<Record<string, string | undefined>>;

/**
 * Collects every problem instead of failing on the first one, so one restart
 * reports the whole list.
 *
 * On a bad value a reader returns a placeholder and records an issue. Callers
 * must therefore refuse to build a configuration while `issues` is non-empty;
 * `loadConfiguration` enforces that, and a test covers it.
 */
export class EnvironmentReader {
  readonly #source: EnvironmentSource;
  readonly #issues: Issue[] = [];
  readonly #requested = new Set<string>();

  constructor(source: EnvironmentSource) {
    this.#source = source;
  }

  get issues(): readonly Issue[] {
    return this.#issues;
  }

  addIssue(issue: Issue): void {
    this.#issues.push(issue);
  }

  /**
   * An unset variable and a whitespace-only variable mean the same thing. A
   * shell that exports an empty value must not silently disable a check.
   */
  #present(name: string): string | undefined {
    this.#requested.add(name);
    const raw = this.#source[name];
    if (raw === undefined) {
      return undefined;
    }
    const trimmed = raw.trim();
    return trimmed === "" ? undefined : trimmed;
  }

  enumeration<T extends string>(
    name: string,
    allowed: readonly [T, ...T[]],
    options: { readonly fallback?: T } = {},
  ): T {
    const value = this.#present(name);
    const expectation = `must be one of ${allowed.join(", ")}`;

    if (value === undefined) {
      if (options.fallback !== undefined) {
        return options.fallback;
      }
      this.addIssue({
        variable: name,
        expectation: `is required and ${expectation}`,
      });
      return allowed[0];
    }

    const match = allowed.find((candidate) => candidate === value);
    if (match === undefined) {
      this.addIssue({ variable: name, expectation });
      return options.fallback ?? allowed[0];
    }
    return match;
  }

  secret(name: string): Secret {
    const value = this.#present(name);
    if (value === undefined) {
      this.addIssue({
        variable: name,
        expectation: "is required and must not be empty",
      });
      return new Secret(name, "");
    }
    return new Secret(name, value);
  }

  /**
   * A typo in an owned variable name would otherwise leave the default in
   * place, which in production means leaving a fake adapter enabled.
   */
  rejectUnknown(prefix: string): void {
    for (const name of Object.keys(this.#source)) {
      if (name.startsWith(prefix) && !this.#requested.has(name)) {
        this.addIssue({
          variable: name,
          expectation: "is not a configuration variable this build understands",
        });
      }
    }
  }
}
