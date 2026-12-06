import { ContractError } from "./errors.ts";

/**
 * The wire version of every contract that crosses a process boundary. These
 * numbers are duplicated in the JSON Schema files under `contracts/`; a
 * repository test fails if the two ever disagree.
 *
 * A breaking change adds a new version here and keeps the old one supported
 * until every consumer has migrated. Nothing may quietly reinterpret an
 * existing version number.
 */
export const CONTRACT_SCHEMA_VERSIONS = {
  runtimeEvent: [1],
  commandEnvelope: [1],
  commandResult: [1],
} as const satisfies Record<string, readonly number[]>;

export type ContractName = keyof typeof CONTRACT_SCHEMA_VERSIONS;

export const CONTRACT_NAMES = Object.keys(
  CONTRACT_SCHEMA_VERSIONS,
) as ContractName[];

export function supportedSchemaVersions(
  contract: ContractName,
): readonly number[] {
  return CONTRACT_SCHEMA_VERSIONS[contract];
}

export function isSupportedSchemaVersion(
  contract: ContractName,
  schemaVersion: unknown,
): schemaVersion is number {
  return (
    typeof schemaVersion === "number" &&
    supportedSchemaVersions(contract).includes(schemaVersion)
  );
}

/**
 * Fails closed on an unknown version instead of guessing a shape. The thrown
 * details carry the contract name and the versions this build understands, and
 * never the payload itself, which may contain user or secret data.
 */
export function assertSupportedSchemaVersion(
  contract: ContractName,
  schemaVersion: unknown,
): asserts schemaVersion is number {
  if (isSupportedSchemaVersion(contract, schemaVersion)) {
    return;
  }
  throw new ContractError(
    "UNSUPPORTED_SCHEMA_VERSION",
    `Unsupported ${contract} schema version.`,
    {
      contract,
      received:
        typeof schemaVersion === "number"
          ? String(schemaVersion)
          : typeof schemaVersion,
      supported: supportedSchemaVersions(contract).join(","),
    },
  );
}
