/** Scalar values that are safe to place in an exported telemetry record. */
export type TelemetryScalar = string | number | boolean | null;

export type TelemetryAttributes = Readonly<Record<string, TelemetryScalar>>;

export type TelemetrySampling = "always_on" | "always_off";
export type TelemetrySpanStatus = "ok" | "error";

/** The correlation fields shared by command, workflow, and artifact paths. */
export interface TelemetryContext {
  readonly traceId: string;
  readonly correlationId: string;
  readonly workflowId?: string;
  readonly runId?: string;
  readonly activity?: string;
}

export interface TelemetryRecord {
  readonly kind: "span" | "event";
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | null;
  readonly correlationId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly status: TelemetrySpanStatus;
  readonly attributes: TelemetryAttributes;
  /** Number of values omitted or replaced before export. */
  readonly redactionCount: number;
}

export interface TelemetryErrorRecord {
  readonly kind: "error";
  readonly traceId: string;
  readonly correlationId: string;
  readonly errorCode: string;
  readonly attributes: TelemetryAttributes;
  readonly redactionCount: number;
}

export interface TelemetryExporter {
  export(record: TelemetryRecord): void | Promise<void>;
  exportError(record: TelemetryErrorRecord): void | Promise<void>;
}

export interface TelemetryClock {
  nowUtc(): string;
}

export interface TelemetrySpan {
  end(
    status?: TelemetrySpanStatus,
    attributes?: Readonly<Record<string, unknown>>,
  ): void;
}

export interface TelemetryPort {
  startSpan(
    name: string,
    context: TelemetryContext,
    attributes?: Readonly<Record<string, unknown>>,
  ): TelemetrySpan;
  record(
    name: string,
    context: TelemetryContext,
    attributes?: Readonly<Record<string, unknown>>,
  ): void;
  captureError(
    errorCode: string,
    context: TelemetryContext,
    attributes?: Readonly<Record<string, unknown>>,
  ): void;
}

export interface TelemetryOptions {
  readonly exporter?: TelemetryExporter;
  readonly enabled?: boolean;
  readonly sampling?: TelemetrySampling;
  readonly clock?: TelemetryClock;
  readonly spanIds?: () => string;
}
