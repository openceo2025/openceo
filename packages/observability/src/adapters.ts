import type {
  TelemetryErrorRecord,
  TelemetryExporter,
  TelemetryRecord,
} from "./port.ts";

/** External SDK-independent boundary for a future Sentry error adapter. */
export interface SentryTelemetryPort {
  captureError(record: TelemetryErrorRecord): void | Promise<void>;
}

/** External SDK-independent boundary for a future Langfuse trace adapter. */
export interface LangfuseTelemetryPort {
  exportTrace(record: TelemetryRecord): void | Promise<void>;
  exportError(record: TelemetryErrorRecord): void | Promise<void>;
}

/** Sentry receives only safe error records; trace spans are not sent there. */
export class SentryTelemetryAdapter implements TelemetryExporter {
  readonly #port: SentryTelemetryPort;

  constructor(port: SentryTelemetryPort) {
    this.#port = port;
  }

  export(record: TelemetryRecord): void {
    // Sentry is an error boundary in this port; ordinary spans remain local.
    void record;
  }

  captureError(record: TelemetryErrorRecord): void | Promise<void> {
    return this.#port.captureError(record);
  }

  exportError(record: TelemetryErrorRecord): void | Promise<void> {
    return this.captureError(record);
  }
}

/** Langfuse is injectable later without importing its SDK into this package. */
export class LangfuseTelemetryAdapter implements TelemetryExporter {
  readonly #port: LangfuseTelemetryPort;

  constructor(port: LangfuseTelemetryPort) {
    this.#port = port;
  }

  export(record: TelemetryRecord): void | Promise<void> {
    return this.#port.exportTrace(record);
  }

  exportError(record: TelemetryErrorRecord): void | Promise<void> {
    return this.#port.exportError(record);
  }
}
