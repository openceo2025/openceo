import { McpAdapterError } from "./errors.ts";
import { isRecord, stableJson } from "./json.ts";

type JsonSchema = Record<string, unknown>;

const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "default",
  "examples",
  "format",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "minProperties",
  "maxProperties",
  "minimum",
  "maximum",
  "enum",
  "const",
  "pattern",
  "anyOf",
  "oneOf",
  "allOf",
]);

const SCHEMA_TYPES = new Set([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);

export interface SchemaLimits {
  readonly maximumSchemaBytes: number;
  readonly maximumDepth: number;
}

export function assertSupportedSchema(
  value: unknown,
  limits: SchemaLimits,
): asserts value is JsonSchema {
  if (!isRecord(value)) {
    throw new McpAdapterError("INVALID_TOOL_SCHEMA");
  }
  if (
    Buffer.byteLength(stableJson(value), "utf8") > limits.maximumSchemaBytes
  ) {
    throw new McpAdapterError("INVALID_TOOL_SCHEMA");
  }

  const visit = (schema: unknown, depth: number): void => {
    if (!isRecord(schema) || depth > limits.maximumDepth) {
      throw new McpAdapterError("UNSUPPORTED_SCHEMA");
    }
    for (const key of Object.keys(schema)) {
      if (!SUPPORTED_SCHEMA_KEYWORDS.has(key)) {
        throw new McpAdapterError("UNSUPPORTED_SCHEMA");
      }
    }

    const type = schema["type"];
    if (
      type !== undefined &&
      (typeof type !== "string" || !SCHEMA_TYPES.has(type))
    ) {
      throw new McpAdapterError("UNSUPPORTED_SCHEMA");
    }
    for (const key of [
      "minItems",
      "maxItems",
      "minLength",
      "maxLength",
      "minProperties",
      "maxProperties",
    ]) {
      const constraint = schema[key];
      if (
        constraint !== undefined &&
        (typeof constraint !== "number" ||
          !Number.isInteger(constraint) ||
          constraint < 0)
      ) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
    }
    for (const key of ["minimum", "maximum"]) {
      const constraint = schema[key];
      if (
        constraint !== undefined &&
        (typeof constraint !== "number" || !Number.isFinite(constraint))
      ) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
    }

    const pattern = schema["pattern"];
    if (pattern !== undefined) {
      if (typeof pattern !== "string" || pattern.length > 512) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
      try {
        new RegExp(pattern);
      } catch {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
    }

    const required = schema["required"];
    if (required !== undefined) {
      if (
        !Array.isArray(required) ||
        required.length > 128 ||
        required.some(
          (name) =>
            typeof name !== "string" || name.length === 0 || name.length > 128,
        )
      ) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
    }

    const properties = schema["properties"];
    if (properties !== undefined) {
      if (!isRecord(properties) || Object.keys(properties).length > 128) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
      for (const property of Object.values(properties)) {
        visit(property, depth + 1);
      }
    }

    const additionalProperties = schema["additionalProperties"];
    if (additionalProperties !== undefined) {
      if (
        typeof additionalProperties !== "boolean" &&
        !isRecord(additionalProperties)
      ) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
      if (isRecord(additionalProperties)) {
        visit(additionalProperties, depth + 1);
      }
    }

    const items = schema["items"];
    if (items !== undefined) visit(items, depth + 1);
    for (const keyword of ["anyOf", "oneOf", "allOf"]) {
      const members = schema[keyword];
      if (members !== undefined) {
        if (
          !Array.isArray(members) ||
          members.length === 0 ||
          members.length > 32
        ) {
          throw new McpAdapterError("INVALID_TOOL_SCHEMA");
        }
        for (const member of members) visit(member, depth + 1);
      }
    }

    const enumValues = schema["enum"];
    if (enumValues !== undefined) {
      if (!Array.isArray(enumValues) || enumValues.length > 128) {
        throw new McpAdapterError("INVALID_TOOL_SCHEMA");
      }
      for (const enumValue of enumValues) stableJson(enumValue);
    }
    const constant = schema["const"];
    if (constant !== undefined) stableJson(constant);
  };

  visit(value, 0);
}

export function matchesSchema(
  schema: JsonSchema,
  value: unknown,
  maximumDepth: number,
): boolean {
  function matches(
    innerSchema: JsonSchema,
    innerValue: unknown,
    depth: number,
  ): boolean {
    if (depth > maximumDepth) return false;
    const constant = innerSchema["const"];
    if (constant !== undefined && !sameJson(constant, innerValue)) return false;
    const enumValues = arrayValue(innerSchema["enum"]);
    if (
      enumValues !== undefined &&
      !enumValues.some((entry) => sameJson(entry, innerValue))
    ) {
      return false;
    }

    for (const keyword of ["anyOf", "oneOf", "allOf"] as const) {
      const members = arrayValue(innerSchema[keyword]);
      if (members === undefined) continue;
      const matchesMember = members.filter(
        (member) => isRecord(member) && matches(member, innerValue, depth + 1),
      ).length;
      if (keyword === "anyOf" && matchesMember === 0) return false;
      if (keyword === "oneOf" && matchesMember !== 1) return false;
      if (keyword === "allOf" && matchesMember !== members.length) return false;
    }

    const type = innerSchema["type"];
    if (
      type !== undefined &&
      (typeof type !== "string" || !matchesType(type, innerValue))
    ) {
      return false;
    }

    if (typeof innerValue === "string") {
      const minLength = optionalNumber(innerSchema["minLength"]);
      const maxLength = optionalNumber(innerSchema["maxLength"]);
      const pattern = innerSchema["pattern"];
      if (
        (minLength !== undefined && innerValue.length < minLength) ||
        (maxLength !== undefined && innerValue.length > maxLength) ||
        (typeof pattern === "string" && !new RegExp(pattern).test(innerValue))
      ) {
        return false;
      }
    }
    if (typeof innerValue === "number") {
      const minimum = optionalNumber(innerSchema["minimum"]);
      const maximum = optionalNumber(innerSchema["maximum"]);
      if (
        (minimum !== undefined && innerValue < minimum) ||
        (maximum !== undefined && innerValue > maximum)
      ) {
        return false;
      }
    }

    if (Array.isArray(innerValue)) {
      const minItems = optionalNumber(innerSchema["minItems"]);
      const maxItems = optionalNumber(innerSchema["maxItems"]);
      if (
        (minItems !== undefined && innerValue.length < minItems) ||
        (maxItems !== undefined && innerValue.length > maxItems)
      ) {
        return false;
      }
      const items = innerSchema["items"];
      if (items !== undefined) {
        if (
          !isRecord(items) ||
          !innerValue.every((item) => matches(items, item, depth + 1))
        ) {
          return false;
        }
      }
    }

    if (isRecord(innerValue)) {
      const properties = objectValue(innerSchema["properties"]);
      const required = arrayValue(innerSchema["required"]);
      if (
        required?.some(
          (property) =>
            typeof property !== "string" ||
            !Object.hasOwn(innerValue, property),
        )
      ) {
        return false;
      }
      const propertyCount = Object.keys(innerValue).length;
      const minProperties = optionalNumber(innerSchema["minProperties"]);
      const maxProperties = optionalNumber(innerSchema["maxProperties"]);
      if (
        (minProperties !== undefined && propertyCount < minProperties) ||
        (maxProperties !== undefined && propertyCount > maxProperties)
      ) {
        return false;
      }
      const additionalProperties = innerSchema["additionalProperties"];
      for (const [key, item] of Object.entries(innerValue)) {
        const propertySchema = properties?.[key];
        if (propertySchema !== undefined) {
          if (
            !isRecord(propertySchema) ||
            !matches(propertySchema, item, depth + 1)
          ) {
            return false;
          }
          continue;
        }
        if (additionalProperties === false) return false;
        if (
          isRecord(additionalProperties) &&
          !matches(additionalProperties, item, depth + 1)
        ) {
          return false;
        }
      }
    }
    return true;
  }

  return matches(schema, value, 0);
}

function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return false;
  }
}

function arrayValue(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function sameJson(left: unknown, right: unknown): boolean {
  try {
    return stableJson(left) === stableJson(right);
  } catch {
    return false;
  }
}
