import { DomainError } from "../errors.ts";

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

declare const currencyBrand: unique symbol;

/**
 * An ISO 4217 alphabetic currency code.
 *
 * Only the shape is enforced. Which currencies the product actually accepts is
 * a business and legal decision that belongs to the ledger and payment tasks,
 * not to a value constructor.
 */
export type CurrencyCode = string & {
  readonly [currencyBrand]: "currency_code";
};

/**
 * An exact amount in the minor unit of one currency.
 *
 * `minorUnits` is a `bigint` because binary floating point cannot represent
 * decimal money exactly and because a ledger must survive amounts larger than
 * `Number.MAX_SAFE_INTEGER` without silently losing the low digits. The minor
 * unit is currency defined: 150 JPY is `150n`, 1.50 USD is `150n`, which is why
 * the currency can never be dropped from the pair.
 */
export interface Money {
  readonly minorUnits: bigint;
  readonly currency: CurrencyCode;
}

/**
 * The wire and storage form. `bigint` has no JSON representation, so the amount
 * travels as a decimal string rather than as a number that a JSON parser could
 * round.
 */
export interface MoneyWire {
  readonly minorUnits: string;
  readonly currency: string;
}

/**
 * Canonical decimal integers only: no leading zeros, no explicit `+`, and no
 * `-0`. Zero has exactly one spelling because amounts appear inside approval
 * fingerprints and content digests, which are compared byte for byte.
 */
const MINOR_UNITS_PATTERN = /^(?:0|-?[1-9][0-9]*)$/;

export function currencyCode(value: unknown): CurrencyCode {
  if (typeof value !== "string" || !CURRENCY_PATTERN.test(value)) {
    throw new DomainError(
      "INVALID_CURRENCY_CODE",
      "A currency code is invalid.",
      {
        details: {
          reason:
            typeof value === "string"
              ? "not_three_uppercase_letters"
              : "not_a_string",
        },
      },
    );
  }
  return value as CurrencyCode;
}

/**
 * Builds an amount. Only `bigint` is accepted: taking a `number` would let
 * `0.1 + 0.2` and values above the safe integer range enter the ledger through
 * an implicit conversion that no test would notice.
 */
export function money(minorUnits: bigint, currency: string): Money {
  if (typeof minorUnits !== "bigint") {
    throw new DomainError(
      "INVALID_MONEY_AMOUNT",
      "A money amount must be an integer number of minor units.",
      { details: { reason: "not_a_bigint", received: typeof minorUnits } },
    );
  }
  return Object.freeze({
    minorUnits,
    currency: currencyCode(currency),
  });
}

export function zeroMoney(currency: string): Money {
  return money(0n, currency);
}

export function isMoney(value: unknown): value is Money {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Money).minorUnits === "bigint" &&
    typeof (value as Money).currency === "string"
  );
}

/**
 * Currency mismatch is a rejection, never a conversion. Conversion needs a
 * rate, a rate source, a timestamp, and a rounding policy, none of which a
 * value object may invent.
 */
function assertSameCurrency(left: Money, right: Money): void {
  if (left.currency !== right.currency) {
    throw new DomainError(
      "CURRENCY_MISMATCH",
      "Amounts in different currencies cannot be combined.",
      { details: { left: left.currency, right: right.currency } },
    );
  }
}

export function addMoney(left: Money, right: Money): Money {
  assertSameCurrency(left, right);
  return money(left.minorUnits + right.minorUnits, left.currency);
}

export function subtractMoney(left: Money, right: Money): Money {
  assertSameCurrency(left, right);
  return money(left.minorUnits - right.minorUnits, left.currency);
}

export function negateMoney(amount: Money): Money {
  return money(-amount.minorUnits, amount.currency);
}

/**
 * Scales an amount by a whole number, which is exact. Percentages, fees, and
 * splits need an explicit rounding policy and belong to the ledger task.
 */
export function multiplyMoney(amount: Money, factor: bigint): Money {
  if (typeof factor !== "bigint") {
    throw new DomainError(
      "INVALID_MONEY_FACTOR",
      "A money factor must be a whole number.",
      { details: { reason: "not_a_bigint", received: typeof factor } },
    );
  }
  return money(amount.minorUnits * factor, amount.currency);
}

export function compareMoney(left: Money, right: Money): number {
  assertSameCurrency(left, right);
  if (left.minorUnits < right.minorUnits) {
    return -1;
  }
  return left.minorUnits > right.minorUnits ? 1 : 0;
}

export function isZeroMoney(amount: Money): boolean {
  return amount.minorUnits === 0n;
}

export function isNegativeMoney(amount: Money): boolean {
  return amount.minorUnits < 0n;
}

/**
 * Sums amounts that are already known to share a currency. The currency is
 * passed explicitly so that an empty list still produces a typed zero instead
 * of a currency-less amount.
 */
export function sumMoney(amounts: readonly Money[], currency: string): Money {
  return amounts.reduce<Money>(
    (total, amount) => addMoney(total, amount),
    zeroMoney(currency),
  );
}

export function toMoneyWire(amount: Money): MoneyWire {
  return Object.freeze({
    minorUnits: amount.minorUnits.toString(10),
    currency: amount.currency,
  });
}

export function fromMoneyWire(wire: unknown): Money {
  if (typeof wire !== "object" || wire === null) {
    throw new DomainError("INVALID_MONEY_AMOUNT", "A money value is invalid.", {
      details: { reason: "not_an_object" },
    });
  }
  const candidate = wire as Partial<MoneyWire>;
  if (
    typeof candidate.minorUnits !== "string" ||
    !MINOR_UNITS_PATTERN.test(candidate.minorUnits)
  ) {
    throw new DomainError(
      "INVALID_MONEY_AMOUNT",
      "A money amount must be a canonical decimal integer string.",
      { details: { reason: "not_a_canonical_integer_string" } },
    );
  }
  return money(BigInt(candidate.minorUnits), candidate.currency as string);
}
