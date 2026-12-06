import { ConfigurationError } from "./errors.ts";
import { EnvironmentReader } from "./environment.ts";
import type { EnvironmentSource } from "./environment.ts";

export const VARIABLE_PREFIX = "OPENCEO_";

export const PROFILES = ["test", "development", "production"] as const;
export type Profile = (typeof PROFILES)[number];

/** `fake` means a deterministic in-process double, not a reduced live mode. */
export const ADAPTER_MODES = ["fake", "live"] as const;
export type AdapterMode = (typeof ADAPTER_MODES)[number];

export const AUTHENTICATION_MODES = ["fake", "real"] as const;
export type AuthenticationMode = (typeof AUTHENTICATION_MODES)[number];

/**
 * The ports that already exist in the backlog as replaceable boundaries. An
 * adapter task adds its port here together with the code that consumes it.
 */
export const ADAPTER_VARIABLES = {
  agentRuntime: `${VARIABLE_PREFIX}AGENT_RUNTIME`,
  sandbox: `${VARIABLE_PREFIX}SANDBOX`,
  workflow: `${VARIABLE_PREFIX}WORKFLOW`,
} as const satisfies Record<string, string>;

export type AdapterName = keyof typeof ADAPTER_VARIABLES;

export const PROFILE_VARIABLE = `${VARIABLE_PREFIX}PROFILE`;
export const AUTHENTICATION_VARIABLE = `${VARIABLE_PREFIX}AUTH_MODE`;

export interface Configuration {
  readonly profile: Profile;
  readonly authentication: AuthenticationMode;
  readonly adapters: Readonly<Record<AdapterName, AdapterMode>>;
}

const ADAPTER_NAMES = Object.keys(ADAPTER_VARIABLES) as AdapterName[];

/**
 * Builds a validated configuration or throws. There is no partially valid
 * result: a caller cannot accidentally start with a placeholder value.
 *
 * Outside production the fakes are the default, because `INV-018` requires the
 * normal test and development paths to run offline with no real credential. In
 * production every mode must be stated explicitly and none of them may be a
 * fake, so forgetting a variable cannot silently ship a stub that approves
 * requests or pretends to run an agent.
 */
export function loadConfiguration(source: EnvironmentSource): Configuration {
  const reader = new EnvironmentReader(source);
  const profile = reader.enumeration(PROFILE_VARIABLE, PROFILES);
  const isProduction = profile === "production";

  const authentication = reader.enumeration(
    AUTHENTICATION_VARIABLE,
    AUTHENTICATION_MODES,
    isProduction ? {} : { fallback: "fake" },
  );
  if (isProduction && authentication === "fake") {
    reader.addIssue({
      variable: AUTHENTICATION_VARIABLE,
      expectation: "must not be fake in the production profile",
    });
  }

  const adapters = {} as Record<AdapterName, AdapterMode>;
  for (const name of ADAPTER_NAMES) {
    const variable = ADAPTER_VARIABLES[name];
    const mode = reader.enumeration(
      variable,
      ADAPTER_MODES,
      isProduction ? {} : { fallback: "fake" },
    );
    if (isProduction && mode === "fake") {
      reader.addIssue({
        variable,
        expectation: "must not be fake in the production profile",
      });
    }
    adapters[name] = mode;
  }

  reader.rejectUnknown(VARIABLE_PREFIX);

  if (reader.issues.length > 0) {
    throw new ConfigurationError("INVALID_CONFIGURATION", reader.issues);
  }

  return Object.freeze({
    profile,
    authentication,
    adapters: Object.freeze(adapters),
  });
}
