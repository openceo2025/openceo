/**
 * What a Claude model costs through Anthropic's API: the one rate card.
 *
 * Verified against the official price list on the date below and written down
 * as exact numbers, because `INV-017` forbids treating "whatever the provider
 * charges today" as a contract. The Control Plane's agent adapter refuses a
 * model that is not here, and the office's 図鑑 says 「料金未登録」 for it
 * rather than borrowing an older model's price (ADR 0158). A model is matched
 * by its exact identifier and nothing else.
 *
 * A price that is not a whole number of cents per million tokens, or that
 * depends on how long the prompt is, is left out instead of rounded: Claude
 * Haiku 5.5 ($0.125 cache writes, a higher price above 100,000 tokens) is not
 * here for that reason.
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
export const RATES_CHECKED = "2026-12-14";

/** Where it was checked. */
export const RATES_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/pricing";

export const MODEL_RATES: Readonly<Record<string, ModelRates>> = Object.freeze({
  "claude-fable-5-2": Object.freeze({
    model: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    inputCentsPerMillion: 800,
    outputCentsPerMillion: 4000,
    // Cache hits on Fable 5.2 are 0.025x input, not the usual 0.1x.
    cacheReadCentsPerMillion: 20,
    cacheWriteCentsPerMillion: 1000,
    contextTokens: 1_000_000,
  }),
  "claude-opus-5-5": Object.freeze({
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    inputCentsPerMillion: 400,
    outputCentsPerMillion: 2000,
    // Cache hits on Opus 5.5 are 0.05x input.
    cacheReadCentsPerMillion: 20,
    cacheWriteCentsPerMillion: 500,
    contextTokens: 1_000_000,
  }),
  "claude-sonnet-5-5": Object.freeze({
    model: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    inputCentsPerMillion: 200,
    outputCentsPerMillion: 1000,
    // Cache hits on Sonnet 5.5 are 0.05x input.
    cacheReadCentsPerMillion: 10,
    cacheWriteCentsPerMillion: 250,
    contextTokens: 1_000_000,
  }),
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
