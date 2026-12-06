/**
 * A startup failure caused by the environment rather than by a business rule.
 *
 * Everything this error carries is safe to log: it names the variables that are
 * wrong and states what was expected, and it never contains a received value.
 * A wrong value is often a real credential, and configuration failures are the
 * most likely thing to end up in a crash log or an issue report.
 */
export class ConfigurationError extends Error {
  readonly code: string;
  readonly variables: readonly string[];
  readonly issues: readonly string[];

  constructor(code: string, issues: readonly Issue[]) {
    const variables = [
      ...new Set(issues.map((issue) => issue.variable)),
    ].sort();
    super(
      `Configuration is invalid. Check these environment variables: ${variables.join(", ")}.`,
    );
    this.name = new.target.name;
    this.code = code;
    this.variables = Object.freeze(variables);
    this.issues = Object.freeze(
      issues.map((issue) => `${issue.variable}: ${issue.expectation}`),
    );
  }
}

export interface Issue {
  readonly variable: string;
  /**
   * What the variable should have been. This must describe the requirement,
   * never the value that was found.
   */
  readonly expectation: string;
}

export function isConfigurationError(
  value: unknown,
): value is ConfigurationError {
  return value instanceof ConfigurationError;
}
