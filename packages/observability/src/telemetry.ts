import { attributesForContext, sanitizeAttributes } from "./redaction.ts";
import type {
  TelemetryClock,
  TelemetryContext,
  TelemetryErrorRecord,
  TelemetryExporter,
  TelemetryPort,
  TelemetryRecord,
  TelemetrySpan,
  TelemetrySpanStatus,
  TelemetryOptions,
} from "./port.ts";

const DEFAULT_CLOCK: TelemetryClock = Object.freeze({
  nowUtc: () => new Date().toISOString(),
});

function stableName(value: string): string {
  return /^[a-z][a-z0-9_.-]{0,63}$/.test(value) ? value : "invalid.name";
}

function safeIdentity(value: string): string {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
    ? value
    : "[REDACTED]";
}

function safeErrorCode(value: string): string {
  return /^[A-Z][A-Z0-9_]{0,127}$/.test(value) ? value : "TELEMETRY_ERROR";
}

function asPromise(value: void | Promise<void>): Promise<void> {
  return value instanceof Promise ? value : Promise.resolve();
}

/**
 * The provider-neutral telemetry runtime.
 *
 * It has no network capability and no dependency on an exporter SDK. The
 * exporter is absent by default, and every exporter failure is swallowed into
 * a counter so observability cannot authorize, reject, or mutate business
 * state.
 */
export class Telemetry implements TelemetryPort {
  readonly #exporter: TelemetryExporter | undefined;
  readonly #enabled: boolean;
  readonly #sampling: NonNullable<TelemetryOptions["sampling"]>;
  readonly #clock: TelemetryClock;
  readonly #spanIds: () => string;
  readonly #pending = new Set<Promise<void>>();
  #failures = 0;
  letSpan = 0;

  constructor(options: TelemetryOptions = {}) {
    this.#exporter = options.exporter;
    this.#enabled = options.enabled ?? options.exporter !== undefined;
    this.#sampling = options.sampling ?? "always_on";
    this.#clock = options.clock ?? DEFAULT_CLOCK;
    this.#spanIds =
      options.spanIds ??
      (() => {
        this.letSpan += 1;
        return `span_${String(this.letSpan).padStart(8, "0")}`;
      });
  }

  get failureCount(): number {
    return this.#failures;
  }

  startSpan(
    name: string,
    context: TelemetryContext,
    attributes: Readonly<Record<string, unknown>> = {},
  ): TelemetrySpan {
    const startedAt = this.#clock.nowUtc();
    const spanId = this.#spanIds();
    let ended = false;
    return Object.freeze({
      end: (
        status: TelemetrySpanStatus = "ok",
        endAttributes: Readonly<Record<string, unknown>> = {},
      ) => {
        if (ended) {
          return;
        }
        ended = true;
        if (!this.#enabled || this.#sampling === "always_off") {
          return;
        }
        const contextAttributes = attributesForContext(context);
        const sanitized = sanitizeAttributes({
          ...contextAttributes,
          ...attributes,
          ...endAttributes,
        });
        const record: TelemetryRecord = Object.freeze({
          kind: "span",
          name: stableName(name),
          traceId: safeIdentity(context.traceId),
          spanId: safeIdentity(spanId),
          parentSpanId: null,
          correlationId: safeIdentity(context.correlationId),
          startedAt,
          endedAt: this.#clock.nowUtc(),
          status,
          attributes: sanitized.attributes,
          redactionCount: sanitized.redactionCount,
        });
        this.#export(record);
      },
    });
  }

  record(
    name: string,
    context: TelemetryContext,
    attributes: Readonly<Record<string, unknown>> = {},
  ): void {
    const span = this.startSpan(name, context, attributes);
    span.end();
  }

  captureError(
    errorCode: string,
    context: TelemetryContext,
    attributes: Readonly<Record<string, unknown>> = {},
  ): void {
    if (!this.#enabled || this.#sampling === "always_off") {
      return;
    }
    const sanitized = sanitizeAttributes({
      ...attributesForContext(context),
      ...attributes,
    });
    const record: TelemetryErrorRecord = Object.freeze({
      kind: "error",
      traceId: safeIdentity(context.traceId),
      correlationId: safeIdentity(context.correlationId),
      errorCode: safeErrorCode(errorCode),
      attributes: sanitized.attributes,
      redactionCount: sanitized.redactionCount,
    });
    this.#exportError(record);
  }

  async flush(): Promise<void> {
    while (this.#pending.size > 0) {
      await Promise.all([...this.#pending]);
    }
  }

  #export(record: TelemetryRecord): void {
    if (this.#exporter === undefined) {
      return;
    }
    try {
      const pending = asPromise(this.#exporter.export(record));
      this.#track(pending);
    } catch {
      this.#failures += 1;
    }
  }

  #exportError(record: TelemetryErrorRecord): void {
    if (this.#exporter === undefined) {
      return;
    }
    try {
      const pending = asPromise(this.#exporter.exportError(record));
      this.#track(pending);
    } catch {
      this.#failures += 1;
    }
  }

  #track(pending: Promise<void>): void {
    this.#pending.add(pending);
    void pending.then(
      () => {
        this.#pending.delete(pending);
      },
      () => {
        this.#pending.delete(pending);
        this.#failures += 1;
      },
    );
  }
}
