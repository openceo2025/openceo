/**
 * The models this adapter is allowed to run, and what they cost.
 *
 * Verified against the official price list on the date below and written down
 * as exact numbers, because `INV-017` forbids treating "whatever the provider
 * charges today" as a contract. A model that is not in this table cannot be
 * selected: an unpriced model is a run whose ceiling nobody can enforce.
 *
 * Prices are US dollars per million tokens, held as minor units — cents — so
 * nothing here is a float (INV-011). Turning a token count into money is the
 * ledger's job; this table is the rate card it will read (LED-001).
 */

export interface ModelRates {
  /** The exact model identifier sent on the wire. Never `latest`. */
  readonly model: string;
  readonly label: string;
  /** US cents per million input tokens. */
  readonly inputCentsPerMillion: number;
  /** US cents per million output tokens. */
  readonly outputCentsPerMillion: number;
  /** Cache reads, which are cheaper input. */
  readonly cacheReadCentsPerMillion: number;
  /** A five-minute cache write, which is dearer input. */
  readonly cacheWriteCentsPerMillion: number;
  /** Maximum input tokens the model accepts. */
  readonly contextTokens: number;
}

/** When this table was checked against the source below. */
export const RATES_CHECKED = "2026-08-25";

/** Where it was checked. */
export const RATES_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/pricing";

export const MODEL_RATES: Readonly<Record<string, ModelRates>> = Object.freeze({
  "claude-opus-5": Object.freeze({
    model: "claude-opus-5",
    label: "Claude Opus 5",
    inputCentsPerMillion: 500,
    outputCentsPerMillion: 2500,
    cacheReadCentsPerMillion: 50,
    cacheWriteCentsPerMillion: 625,
    contextTokens: 1_000_000,
  }),
  "claude-sonnet-5": Object.freeze({
    model: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    // $2/$10 was announced as introductory and is now the standard price; the
    // increase scheduled for 2026-09-01 was cancelled. Checked at the source.
    inputCentsPerMillion: 200,
    outputCentsPerMillion: 1000,
    cacheReadCentsPerMillion: 20,
    cacheWriteCentsPerMillion: 250,
    contextTokens: 1_000_000,
  }),
  "claude-haiku-4-5": Object.freeze({
    model: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    inputCentsPerMillion: 100,
    outputCentsPerMillion: 500,
    cacheReadCentsPerMillion: 10,
    cacheWriteCentsPerMillion: 125,
    contextTokens: 200_000,
  }),
});

export const SUPPORTED_MODELS: readonly string[] = Object.freeze(
  Object.keys(MODEL_RATES),
);

export function ratesFor(model: string): ModelRates | null {
  return MODEL_RATES[model] ?? null;
}

/**
 * What a turn cost, in whole minor units, rounded up.
 *
 * Rounded up because a ceiling that rounds down lets a long run drift past it
 * one fraction of a cent at a time. Integer arithmetic throughout: a price in
 * floating point is a price that eventually disagrees with itself (INV-011).
 */
export function costInCents(
  rates: ModelRates,
  usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
  },
): number {
  const total =
    usage.inputTokens * rates.inputCentsPerMillion +
    usage.outputTokens * rates.outputCentsPerMillion +
    usage.cacheReadTokens * rates.cacheReadCentsPerMillion +
    usage.cacheWriteTokens * rates.cacheWriteCentsPerMillion;
  return Math.ceil(total / 1_000_000);
}
