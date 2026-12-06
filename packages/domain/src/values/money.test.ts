import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import {
  addMoney,
  compareMoney,
  currencyCode,
  fromMoneyWire,
  isMoney,
  isNegativeMoney,
  isZeroMoney,
  money,
  multiplyMoney,
  negateMoney,
  subtractMoney,
  sumMoney,
  toMoneyWire,
  zeroMoney,
} from "./money.ts";

test("an ISO 4217 alphabetic code is accepted", () => {
  for (const code of ["JPY", "USD", "EUR", "XXX"]) {
    assert.equal(currencyCode(code), code);
  }
});

test("a malformed currency code is rejected rather than upper-cased", () => {
  for (const value of ["jpy", "Jpy", "JP", "JPYY", "JP1", "", " JPY"]) {
    assert.throws(
      () => currencyCode(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.code, "INVALID_CURRENCY_CODE");
        assert.equal(error.details["reason"], "not_three_uppercase_letters");
        return true;
      },
    );
  }
  for (const value of [undefined, null, 392, {}]) {
    assert.throws(
      () => currencyCode(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_string");
        return true;
      },
    );
  }
});

test("an amount keeps its minor units and currency together and is frozen", () => {
  const amount = money(150n, "JPY");

  assert.equal(amount.minorUnits, 150n);
  assert.equal(amount.currency, "JPY");
  assert.ok(Object.isFrozen(amount));
});

test("the minor unit is currency defined, so the pair is never split", () => {
  // 150 JPY and 1.50 USD are both 150 minor units. Dropping the currency would
  // make them indistinguishable, which is exactly what the pair prevents.
  assert.equal(money(150n, "JPY").minorUnits, money(150n, "USD").minorUnits);
  assert.throws(() => addMoney(money(150n, "JPY"), money(150n, "USD")));
});

test("a number amount is rejected so float arithmetic cannot enter the ledger", () => {
  for (const value of [150, 1.5, Number.NaN, "150"]) {
    assert.throws(
      () => money(value as unknown as bigint, "JPY"),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.code, "INVALID_MONEY_AMOUNT");
        assert.equal(error.details["reason"], "not_a_bigint");
        return true;
      },
    );
  }
});

test("addition and subtraction are exact", () => {
  const total = addMoney(money(1n, "JPY"), money(2n, "JPY"));
  assert.equal(total.minorUnits, 3n);

  const difference = subtractMoney(money(2n, "JPY"), money(5n, "JPY"));
  assert.equal(difference.minorUnits, -3n);
});

test("amounts stay exact far beyond the safe integer range", () => {
  const huge = BigInt(Number.MAX_SAFE_INTEGER) * 1000n;
  const sum = addMoney(money(huge, "JPY"), money(1n, "JPY"));

  assert.equal(sum.minorUnits, huge + 1n);
  assert.equal(sum.minorUnits - huge, 1n);
});

test("combining different currencies is rejected, never converted", () => {
  const left = money(100n, "JPY");
  const right = money(100n, "USD");

  for (const operation of [
    () => addMoney(left, right),
    () => subtractMoney(left, right),
    () => compareMoney(left, right),
  ]) {
    assert.throws(operation, (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "CURRENCY_MISMATCH");
      assert.deepEqual({ ...error.details }, { left: "JPY", right: "USD" });
      return true;
    });
  }
});

test("negation and whole-number scaling preserve the currency", () => {
  assert.deepEqual(negateMoney(money(150n, "JPY")), money(-150n, "JPY"));
  assert.deepEqual(multiplyMoney(money(150n, "JPY"), 3n), money(450n, "JPY"));
  assert.deepEqual(multiplyMoney(money(150n, "JPY"), 0n), zeroMoney("JPY"));
});

test("a fractional scale factor is rejected because rounding is not a value rule", () => {
  assert.throws(
    () => multiplyMoney(money(150n, "JPY"), 0.1 as unknown as bigint),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "INVALID_MONEY_FACTOR");
      return true;
    },
  );
});

test("comparison and predicates report sign and order", () => {
  assert.equal(compareMoney(money(1n, "JPY"), money(2n, "JPY")), -1);
  assert.equal(compareMoney(money(2n, "JPY"), money(1n, "JPY")), 1);
  assert.equal(compareMoney(money(2n, "JPY"), money(2n, "JPY")), 0);
  assert.equal(isZeroMoney(zeroMoney("JPY")), true);
  assert.equal(isZeroMoney(money(1n, "JPY")), false);
  assert.equal(isNegativeMoney(money(-1n, "JPY")), true);
  assert.equal(isNegativeMoney(zeroMoney("JPY")), false);
});

test("an empty sum still carries a currency", () => {
  const total = sumMoney([], "JPY");

  assert.equal(total.minorUnits, 0n);
  assert.equal(total.currency, "JPY");
});

test("a sum of mixed currencies fails instead of producing a plausible number", () => {
  assert.throws(
    () => sumMoney([money(1n, "JPY"), money(1n, "USD")], "JPY"),
    DomainError,
  );
});

test("the wire form carries the amount as a string, not a JSON number", () => {
  const huge = money(90071992547409910n, "JPY");
  const wire = toMoneyWire(huge);

  assert.deepEqual(
    { ...wire },
    {
      minorUnits: "90071992547409910",
      currency: "JPY",
    },
  );
  // A JSON number would have lost the low digits here.
  assert.deepEqual(fromMoneyWire(JSON.parse(JSON.stringify(wire))), huge);
});

test("negative and zero amounts round-trip through the wire form", () => {
  for (const amount of [money(-1n, "USD"), zeroMoney("USD")]) {
    assert.deepEqual(fromMoneyWire(toMoneyWire(amount)), amount);
  }
});

test("a non-canonical amount string is rejected", () => {
  for (const minorUnits of ["007", "+5", "1.5", "1e3", "", " 5", "5 ", "-0"]) {
    assert.throws(
      () => fromMoneyWire({ minorUnits, currency: "JPY" }),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.code, "INVALID_MONEY_AMOUNT");
        assert.equal(error.details["reason"], "not_a_canonical_integer_string");
        return true;
      },
      `expected ${JSON.stringify(minorUnits)} to be rejected`,
    );
  }
});

test("a malformed wire object is rejected", () => {
  for (const wire of [null, undefined, "150", 150, []]) {
    assert.throws(() => fromMoneyWire(wire), DomainError);
  }
  assert.throws(
    () => fromMoneyWire({ minorUnits: 150, currency: "JPY" }),
    DomainError,
  );
  assert.throws(() => fromMoneyWire({ minorUnits: "150" }), DomainError);
  assert.throws(
    () => fromMoneyWire({ minorUnits: "150", currency: "jpy" }),
    DomainError,
  );
});

test("only a well-formed pair is recognised as an amount", () => {
  assert.equal(isMoney(money(1n, "JPY")), true);
  for (const value of [
    null,
    undefined,
    "JPY",
    { minorUnits: 1, currency: "JPY" },
    { minorUnits: 1n },
    { currency: "JPY" },
  ]) {
    assert.equal(isMoney(value), false);
  }
});
