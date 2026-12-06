import { createHash } from "node:crypto";

import { McpAdapterError } from "./errors.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stableJson(value: unknown): string {
  const seen = new Set<unknown>();

  function render(inner: unknown, depth: number): string {
    if (depth > 64) {
      throw new McpAdapterError("OUTPUT_INVALID");
    }
    if (inner === null) return "null";
    if (typeof inner === "string") return JSON.stringify(inner);
    if (typeof inner === "boolean") return inner ? "true" : "false";
    if (typeof inner === "number") {
      if (!Number.isFinite(inner)) {
        throw new McpAdapterError("OUTPUT_INVALID");
      }
      return JSON.stringify(inner);
    }
    if (typeof inner !== "object") {
      throw new McpAdapterError("OUTPUT_INVALID");
    }
    if (seen.has(inner)) {
      throw new McpAdapterError("OUTPUT_INVALID");
    }
    seen.add(inner);
    let rendered: string;
    if (Array.isArray(inner)) {
      rendered = `[${inner.map((item) => render(item, depth + 1)).join(",")}]`;
    } else {
      rendered = `{${Object.keys(inner)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${render(
              (inner as Record<string, unknown>)[key],
              depth + 1,
            )}`,
        )
        .join(",")}}`;
    }
    seen.delete(inner);
    return rendered;
  }

  return render(value, 0);
}

export function jsonByteLength(value: unknown): number {
  return Buffer.byteLength(stableJson(value), "utf8");
}

export function digestJson(value: unknown): string {
  return `sha256:${createHash("sha256").update(stableJson(value), "utf8").digest("hex")}`;
}

export function cloneAndFreeze<T>(value: T): T {
  const copy = JSON.parse(stableJson(value)) as T;
  return deepFreeze(copy);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const item of Object.values(value as Record<string, unknown>)) {
      deepFreeze(item);
    }
  }
  return value;
}

export function assertBoundedJson(
  value: unknown,
  maximumBytes: number,
  maximumDepth: number,
  tooLargeCode: "INPUT_TOO_LARGE" | "OUTPUT_TOO_LARGE",
): void {
  if (jsonByteLength(value) > maximumBytes) {
    throw new McpAdapterError(tooLargeCode);
  }

  const visit = (inner: unknown, depth: number): void => {
    if (depth > maximumDepth) {
      throw new McpAdapterError(
        tooLargeCode === "INPUT_TOO_LARGE" ? "INPUT_INVALID" : "OUTPUT_INVALID",
      );
    }
    if (inner === null || typeof inner !== "object") {
      if (typeof inner === "number" && !Number.isFinite(inner)) {
        throw new McpAdapterError(
          tooLargeCode === "INPUT_TOO_LARGE"
            ? "INPUT_INVALID"
            : "OUTPUT_INVALID",
        );
      }
      return;
    }
    if (Array.isArray(inner)) {
      for (const item of inner) visit(item, depth + 1);
      return;
    }
    for (const [key, item] of Object.entries(inner)) {
      if (key.length > 128) {
        throw new McpAdapterError(
          tooLargeCode === "INPUT_TOO_LARGE"
            ? "INPUT_INVALID"
            : "OUTPUT_INVALID",
        );
      }
      visit(item, depth + 1);
    }
  };
  visit(value, 0);
}

export async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMilliseconds: number,
  timeoutCode: "TOOL_TIMEOUT" | "TRANSPORT_FAILURE",
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new McpAdapterError(timeoutCode));
    }, timeoutMilliseconds);
  });
  try {
    return await Promise.race([operation(controller.signal), timeout]);
  } catch (error) {
    if (error instanceof McpAdapterError) throw error;
    throw new McpAdapterError("TRANSPORT_FAILURE");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
