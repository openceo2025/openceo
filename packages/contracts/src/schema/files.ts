import type { TSchema } from "@sinclair/typebox";
import { AGENT_TOOL_SCHEMAS } from "../agent/tools.ts";
import { CommandEnvelopeSchema } from "../commands/envelope.ts";
import {
  COMMAND_EXAMPLES,
  COMMAND_RESULT_EXAMPLES,
} from "../commands/examples.ts";
import { COMMAND_PAYLOAD_SCHEMAS } from "../commands/payloads.ts";
import { CommandResultEnvelopeSchema } from "../commands/results.ts";
import { RuntimeEventEnvelopeSchema } from "../events/envelope.ts";
import { RUNTIME_EVENT_EXAMPLES } from "../events/examples.ts";
import { RUNTIME_EVENT_PAYLOAD_SCHEMAS } from "../events/payloads.ts";

/**
 * The committed artifacts generated from the TypeBox sources in this package.
 *
 * `contracts/` is the published, language-neutral form of these schemas: other
 * runtimes, review tools, and future services read the JSON, not this
 * TypeScript. Generating it rather than maintaining it by hand is what keeps
 * the two from disagreeing, and `pnpm run fixtures:check` fails if a committed
 * file differs by a single byte from what the source produces.
 */

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const SCHEMA_BASE_URL = "https://schemas.openceo.local";

export interface GeneratedFile {
  /** Repository-relative POSIX path. */
  readonly path: string;
  readonly value: unknown;
}

/**
 * The order keywords are written in. JSON object order carries no meaning to a
 * validator, but these files are read and reviewed by people, and TypeBox emits
 * its own construction order, which puts the options a schema was built with
 * ahead of what it actually is. A fixed order keeps a diff to the field that
 * really changed.
 */
const KEYWORD_ORDER = [
  "$schema",
  "$id",
  "$ref",
  "title",
  "description",
  "type",
  "const",
  "enum",
  "format",
  "pattern",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "multipleOf",
  "items",
  "prefixItems",
  "required",
  "properties",
  "additionalProperties",
  "anyOf",
  "oneOf",
  "allOf",
  "not",
  "$defs",
];

function keywordRank(key: string): number {
  const index = KEYWORD_ORDER.indexOf(key);
  return index === -1 ? KEYWORD_ORDER.length : index;
}

/**
 * Reorders schema keywords without changing the schema.
 *
 * Only keys are moved: no value is added, dropped, or rewritten, and arrays
 * such as `required` keep their order because a reader compares them against
 * the property list. Unknown keywords sort after the known ones, alphabetically,
 * so a keyword added later still lands in a stable place.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  entries.sort(([left], [right]) => {
    const difference = keywordRank(left) - keywordRank(right);
    // `properties` and `$defs` hold names, not keywords, so their members keep
    // the order they were declared in; only sibling keywords are reordered.
    return difference === 0 ? left.localeCompare(right) : difference;
  });
  const result: Record<string, unknown> = {};
  for (const [key, member] of entries) {
    result[key] =
      key === "properties" || key === "$defs"
        ? Object.fromEntries(
            Object.entries(member as Record<string, unknown>).map(
              ([name, schema]) => [name, canonicalize(schema)],
            ),
          )
        : canonicalize(member);
  }
  return result;
}

/**
 * Wraps a schema as a standalone JSON Schema document.
 *
 * `$schema` and `$id` belong to the published document, not to the in-memory
 * schema: a validator inside this process already knows the dialect, whereas a
 * file on disk has to say which dialect and identity it claims.
 */
function schemaDocument(id: string, title: string, schema: TSchema): unknown {
  return canonicalize({
    $schema: SCHEMA_DIALECT,
    $id: `${SCHEMA_BASE_URL}/${id}`,
    title,
    ...schema,
  });
}

const eventPayloadFiles: GeneratedFile[] = Object.entries(
  RUNTIME_EVENT_PAYLOAD_SCHEMAS,
).map(([eventType, schema]) => {
  const name = eventType.replaceAll(".", "-");
  return {
    path: `contracts/events/v1/payloads/${name}.schema.json`,
    value: schemaDocument(
      `events/v1/payloads/${name}.schema.json`,
      `OpenCEO Runtime Event Payload v1: ${eventType}`,
      schema,
    ),
  };
});

const eventExampleFiles: GeneratedFile[] = RUNTIME_EVENT_EXAMPLES.map(
  (entry) => ({
    path: `contracts/events/v1/examples/${entry.name}.json`,
    value: entry.event,
  }),
);

const commandPayloadFiles: GeneratedFile[] = Object.entries(
  COMMAND_PAYLOAD_SCHEMAS,
).map(([commandType, schema]) => {
  const name = commandType.replaceAll(".", "-");
  return {
    path: `contracts/commands/v1/payloads/${name}.schema.json`,
    value: schemaDocument(
      `commands/v1/payloads/${name}.schema.json`,
      `OpenCEO Command Payload v1: ${commandType}`,
      schema,
    ),
  };
});

const commandExampleFiles: GeneratedFile[] = [
  ...COMMAND_EXAMPLES.map((entry) => ({
    path: `contracts/commands/v1/examples/${entry.name}.json`,
    value: entry.command,
  })),
  ...COMMAND_RESULT_EXAMPLES.map((entry) => ({
    path: `contracts/commands/v1/examples/result-${entry.name}.json`,
    value: entry.result,
  })),
];

/**
 * Tool argument schemas are published for the same reason event payloads are:
 * they are what an untrusted producer has to satisfy, and a reviewer should be
 * able to read the rule without reading TypeScript.
 */
const agentToolFiles: GeneratedFile[] = Object.entries(AGENT_TOOL_SCHEMAS).map(
  ([toolName, schema]) => ({
    path: `contracts/agent/v1/tools/${toolName.replaceAll("_", "-")}.schema.json`,
    value: schemaDocument(
      `agent/v1/tools/${toolName.replaceAll("_", "-")}.schema.json`,
      `OpenCEO Agent Tool Arguments v1: ${toolName}`,
      schema,
    ),
  }),
);

export const GENERATED_CONTRACT_FILES: readonly GeneratedFile[] = Object.freeze(
  [
    {
      path: "contracts/events/v1/runtime-event.schema.json",
      value: schemaDocument(
        "events/v1/runtime-event.schema.json",
        "OpenCEO Runtime Event v1",
        RuntimeEventEnvelopeSchema,
      ),
    },
    ...eventPayloadFiles,
    ...eventExampleFiles,
    {
      path: "contracts/commands/v1/command-envelope.schema.json",
      value: schemaDocument(
        "commands/v1/command-envelope.schema.json",
        "OpenCEO Command Envelope v1",
        CommandEnvelopeSchema,
      ),
    },
    {
      path: "contracts/commands/v1/command-result.schema.json",
      value: schemaDocument(
        "commands/v1/command-result.schema.json",
        "OpenCEO Command Result v1",
        CommandResultEnvelopeSchema,
      ),
    },
    ...commandPayloadFiles,
    ...commandExampleFiles,
    ...agentToolFiles,
  ],
);
