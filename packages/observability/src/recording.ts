import type {
  TelemetryErrorRecord,
  TelemetryExporter,
  TelemetryRecord,
} from "./port.ts";

export interface RecordingTelemetryExporterOptions {
  readonly maximumRecords?: number;
}

/** A bounded, in-memory exporter for local tests and operator diagnostics. */
export class RecordingTelemetryExporter implements TelemetryExporter {
  readonly #maximumRecords: number;
  readonly #records: TelemetryRecord[] = [];
  readonly #errors: TelemetryErrorRecord[] = [];

  constructor(options: RecordingTelemetryExporterOptions = {}) {
    const maximum = options.maximumRecords ?? 1000;
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 100_000) {
      throw new Error("maximumRecords must be between 1 and 100000");
    }
    this.#maximumRecords = maximum;
  }

  export(record: TelemetryRecord): void {
    if (this.#records.length < this.#maximumRecords) {
      this.#records.push(record);
    }
  }

  exportError(record: TelemetryErrorRecord): void {
    if (this.#errors.length < this.#maximumRecords) {
      this.#errors.push(record);
    }
  }

  records(): readonly TelemetryRecord[] {
    return Object.freeze([...this.#records]);
  }

  errors(): readonly TelemetryErrorRecord[] {
    return Object.freeze([...this.#errors]);
  }
}
