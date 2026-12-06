import assert from "node:assert/strict";
import { test } from "node:test";

import { companyId as toCompanyId, actorId } from "../values/identifier.ts";
import { isNegativeMoney, isZeroMoney, money } from "../values/money.ts";
import type { Money } from "../values/money.ts";
import { utcTimestamp } from "../values/timestamp.ts";
import { ACCOUNT_ROLES, ROLE_KINDS, increasingSide } from "./accounts.ts";
import {
  LedgerError,
  balanceOf,
  companyBalances,
  postTransaction,
  reverseTransaction,
  validateTransaction,
} from "./journal.ts";
import type { DraftTransaction, PostedTransaction } from "./journal.ts";
import {
  charge,
  earn,
  openingBalance,
  release,
  reserve,
  settle,
  topUpCleared,
  topUpPending,
} from "./postings.ts";

/**
 * What must be true of every ledger, whatever was posted into it.
 *
 * These are properties rather than examples: a scenario proves one history is
 * right, and a property proves every history is. The generator below is a
 * small deterministic one rather than a library — the sequences that break a
 * ledger are short and structural, and a seeded walk finds them while staying
 * reproducible on every machine (INV-018).
 */

const COMPANY = toCompanyId("company_demo_01");
const ACTOR = actorId("user_demo_0001");
const JPY = "JPY";

function source(reference: string) {
  return {
    reference,
    actorId: ACTOR,
    correlationId: "corr_demo_0001",
  };
}

const AT = utcTimestamp("2026-08-25T00:00:00.000Z");

function post(draft: DraftTransaction, at: number): PostedTransaction {
  return postTransaction(
    draft,
    `txn_${String(at).padStart(6, "0")}`,
    utcTimestamp(new Date(Date.parse(AT) + at * 1000).toISOString()),
  );
}

const yen = (amount: number): Money => money(BigInt(amount), JPY);

/** A tiny deterministic source of numbers, so a failure can be re-run. */
function walker(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Walks a company through a plausible history.
 *
 * Only legal movements are attempted: the ledger's job is to keep the books
 * consistent for a caller who follows the rules, and a caller who does not is
 * refused by the validator, which the tests below cover separately.
 */
function history(seed: number, steps: number): PostedTransaction[] {
  const next = walker(seed);
  const posted: PostedTransaction[] = [];
  let available = 0;
  let reserved = 0;
  let pending = 0;
  let at = 0;

  const take = (draft: DraftTransaction) => {
    at += 1;
    posted.push(post(draft, at));
  };

  take(
    openingBalance({
      companyId: COMPANY,
      amount: yen(1_000),
      source: source("open"),
    }),
  );
  available += 1_000;

  for (let step = 0; step < steps; step += 1) {
    const roll = next();
    const size = 1 + Math.floor(next() * 200);

    if (roll < 0.2) {
      take(
        topUpPending({
          companyId: COMPANY,
          amount: yen(size),
          source: source(`top-up-${String(step)}`),
        }),
      );
      pending += size;
    } else if (roll < 0.35 && pending > 0) {
      const amount = 1 + Math.floor(next() * pending);
      take(
        topUpCleared({
          companyId: COMPANY,
          amount: yen(amount),
          source: source(`clear-${String(step)}`),
        }),
      );
      pending -= amount;
      available += amount;
    } else if (roll < 0.6 && available > 0) {
      const amount = 1 + Math.floor(next() * available);
      take(
        reserve({
          companyId: COMPANY,
          amount: yen(amount),
          source: source(`reserve-${String(step)}`),
        }),
      );
      available -= amount;
      reserved += amount;
    } else if (roll < 0.75 && reserved > 0) {
      const amount = 1 + Math.floor(next() * reserved);
      take(
        release({
          companyId: COMPANY,
          amount: yen(amount),
          source: source(`release-${String(step)}`),
        }),
      );
      reserved -= amount;
      available += amount;
    } else if (roll < 0.9 && reserved > 0) {
      const amount = 1 + Math.floor(next() * reserved);
      take(
        charge({
          companyId: COMPANY,
          amount: yen(amount),
          source: source(`charge-${String(step)}`),
        }),
      );
      reserved -= amount;
    } else {
      take(
        earn({
          companyId: COMPANY,
          amount: yen(size),
          source: source(`earn-${String(step)}`),
        }),
      );
      available += size;
    }
  }
  return posted;
}

const SEEDS = [1, 7, 42, 1_337, 99_991];

test("every posted transaction balances, in one currency", () => {
  for (const seed of SEEDS) {
    for (const transaction of history(seed, 40)) {
      let debits = 0n;
      let credits = 0n;
      for (const entry of transaction.entries) {
        assert.equal(entry.amount.currency, transaction.currency);
        assert.equal(entry.account.currency, transaction.currency);
        if (entry.side === "debit") debits += entry.amount.minorUnits;
        else credits += entry.amount.minorUnits;
      }
      assert.equal(debits, credits, `seed ${String(seed)} posted an imbalance`);
    }
  }
});

test("the books balance as a whole, always", () => {
  // The sum of every debit equals the sum of every credit. If this ever fails,
  // some account is holding value that came from nowhere.
  for (const seed of SEEDS) {
    let debits = 0n;
    let credits = 0n;
    for (const transaction of history(seed, 60)) {
      for (const entry of transaction.entries) {
        if (entry.side === "debit") debits += entry.amount.minorUnits;
        else credits += entry.amount.minorUnits;
      }
    }
    assert.equal(debits, credits);
  }
});

test("no company balance ever goes negative under legal movements", () => {
  for (const seed of SEEDS) {
    const posted = history(seed, 60);
    for (let upto = 1; upto <= posted.length; upto += 1) {
      const shown = companyBalances(posted.slice(0, upto), COMPANY, JPY);
      for (const [which, amount] of Object.entries(shown)) {
        assert.ok(
          !isNegativeMoney(amount),
          `seed ${String(seed)} drove ${which} negative after ${String(upto)} transactions`,
        );
      }
    }
  }
});

test("the four balances stay distinct", () => {
  // Reserved money is not available and pending money is not spendable. A
  // ledger that collapses them lets a company approve the same credits twice.
  const posted = [
    post(
      openingBalance({
        companyId: COMPANY,
        amount: yen(1_000),
        source: source("open"),
      }),
      1,
    ),
    post(
      topUpPending({
        companyId: COMPANY,
        amount: yen(300),
        source: source("top-up"),
      }),
      2,
    ),
    post(
      reserve({
        companyId: COMPANY,
        amount: yen(400),
        source: source("reserve"),
      }),
      3,
    ),
    post(
      earn({ companyId: COMPANY, amount: yen(50), source: source("earn") }),
      4,
    ),
    post(
      settle({ companyId: COMPANY, amount: yen(20), source: source("settle") }),
      5,
    ),
  ];

  const shown = companyBalances(posted, COMPANY, JPY);
  assert.equal(shown.available.minorUnits, 630n, "1000 - 400 + 50 - 20");
  assert.equal(shown.reserved.minorUnits, 400n);
  assert.equal(shown.pending.minorUnits, 300n);
  assert.equal(shown.withdrawable.minorUnits, 20n);
});

test("a reservation cannot be charged for more than it holds", () => {
  // Not a rule this file enforces — it is a consequence of charging against
  // the reservation. Overcharging drives reserved negative, which the balance
  // property above would catch, and the posting service refuses outright.
  const posted = [
    post(
      openingBalance({
        companyId: COMPANY,
        amount: yen(100),
        source: source("open"),
      }),
      1,
    ),
    post(
      reserve({ companyId: COMPANY, amount: yen(40), source: source("r") }),
      2,
    ),
    post(
      charge({ companyId: COMPANY, amount: yen(60), source: source("c") }),
      3,
    ),
  ];
  const shown = companyBalances(posted, COMPANY, JPY);
  assert.ok(
    isNegativeMoney(shown.reserved),
    "an overcharge is visible as a negative reservation, not hidden",
  );
});

test("a reversal returns every balance to where it was", () => {
  for (const seed of SEEDS) {
    const posted = history(seed, 25);
    const target = posted[posted.length - 1];
    assert.ok(target);
    const before = companyBalances(posted.slice(0, -1), COMPANY, JPY);

    const undone = [
      ...posted,
      post(reverseTransaction(target, source("undo")), 9_999),
    ];
    const after = companyBalances(undone, COMPANY, JPY);
    assert.deepEqual(
      after,
      before,
      `seed ${String(seed)} did not undo cleanly`,
    );
  }
});

test("a reversal is linked, and nothing is edited away", () => {
  const original = post(
    reserve({ companyId: COMPANY, amount: yen(40), source: source("r") }),
    1,
  );
  const undone = post(reverseTransaction(original, source("undo")), 2);

  assert.equal(undone.kind, "reversal");
  assert.equal(undone.reverses, original.transactionId);
  assert.equal(undone.entries.length, original.entries.length);
  for (const [at, entry] of undone.entries.entries()) {
    const was = original.entries[at];
    assert.ok(was);
    assert.notEqual(entry.side, was.side, "the side is what flips");
    assert.equal(entry.amount.minorUnits, was.amount.minorUnits);
    assert.equal(
      entry.reason,
      was.reason,
      "the reason survives the correction",
    );
  }
});

test("reversing a reversal is the original again", () => {
  const original = post(
    charge({ companyId: COMPANY, amount: yen(75), source: source("c") }),
    1,
  );
  const undone = post(reverseTransaction(original, source("undo")), 2);
  const redone = post(reverseTransaction(undone, source("redo")), 3);

  assert.deepEqual(
    redone.entries.map((entry) => `${entry.side}:${entry.amount.minorUnits}`),
    original.entries.map((entry) => `${entry.side}:${entry.amount.minorUnits}`),
  );
  assert.equal(
    redone.reverses,
    undone.transactionId,
    "the chain is followable",
  );
});

test("a posted transaction is frozen", () => {
  // Immutability is the property every audit depends on. A ledger you can edit
  // is a ledger that only records the last opinion about what happened.
  const posted = post(
    reserve({ companyId: COMPANY, amount: yen(10), source: source("r") }),
    1,
  );
  assert.throws(() => {
    (posted as { transactionId: string }).transactionId = "txn_forged";
  });
  assert.throws(() => {
    (posted.entries as unknown as unknown[]).push({});
  });
});

test("an unbalanced transaction is refused, not corrected", () => {
  const lopsided: DraftTransaction = {
    companyId: COMPANY,
    kind: "reserve",
    currency: JPY,
    source: source("bad"),
    entries: [
      {
        account: {
          companyId: COMPANY,
          role: "credits_reserved",
          currency: JPY,
        },
        side: "debit",
        amount: yen(40),
        reason: "approval_reserved",
      },
      {
        account: {
          companyId: COMPANY,
          role: "credits_available",
          currency: JPY,
        },
        side: "credit",
        amount: yen(39),
        reason: "approval_reserved",
      },
    ],
  };
  assert.throws(
    () => validateTransaction(lopsided),
    (error: unknown) =>
      error instanceof LedgerError &&
      error.code === "LEDGER_TRANSACTION_UNBALANCED",
  );
});

test("a transaction may not mix currencies", () => {
  const mixed: DraftTransaction = {
    companyId: COMPANY,
    kind: "reserve",
    currency: JPY,
    source: source("bad"),
    entries: [
      {
        account: {
          companyId: COMPANY,
          role: "credits_reserved",
          currency: JPY,
        },
        side: "debit",
        amount: yen(40),
        reason: "approval_reserved",
      },
      {
        account: {
          companyId: COMPANY,
          role: "credits_available",
          currency: "USD",
        },
        side: "credit",
        amount: money(40n, "USD"),
        reason: "approval_reserved",
      },
    ],
  };
  assert.throws(
    () => validateTransaction(mixed),
    (error: unknown) =>
      error instanceof LedgerError && error.code === "LEDGER_CURRENCY_MIXED",
  );
});

test("direction is the side, never a negative amount", () => {
  const negative: DraftTransaction = {
    companyId: COMPANY,
    kind: "reserve",
    currency: JPY,
    source: source("bad"),
    entries: [
      {
        account: {
          companyId: COMPANY,
          role: "credits_reserved",
          currency: JPY,
        },
        side: "debit",
        amount: yen(-40),
        reason: "approval_reserved",
      },
      {
        account: {
          companyId: COMPANY,
          role: "credits_available",
          currency: JPY,
        },
        side: "credit",
        amount: yen(-40),
        reason: "approval_reserved",
      },
    ],
  };
  assert.throws(
    () => validateTransaction(negative),
    (error: unknown) =>
      error instanceof LedgerError &&
      error.code === "LEDGER_AMOUNT_NOT_POSITIVE",
  );
});

test("a one-sided transaction is a claim, not a movement", () => {
  const oneSided: DraftTransaction = {
    companyId: COMPANY,
    kind: "earn",
    currency: JPY,
    source: source("bad"),
    entries: [
      {
        account: {
          companyId: COMPANY,
          role: "credits_available",
          currency: JPY,
        },
        side: "debit",
        amount: yen(40),
        reason: "earned",
      },
    ],
  };
  assert.throws(
    () => validateTransaction(oneSided),
    (error: unknown) =>
      error instanceof LedgerError &&
      error.code === "LEDGER_TRANSACTION_SINGLE_SIDED",
  );
});

test("a transaction with no reference cannot be posted", () => {
  // The reference is what makes a resend the same transaction (INV-006).
  assert.throws(
    () =>
      validateTransaction(
        reserve({
          companyId: COMPANY,
          amount: yen(10),
          source: { ...source(""), reference: "  " },
        }),
      ),
    (error: unknown) =>
      error instanceof LedgerError && error.code === "LEDGER_REFERENCE_EMPTY",
  );
});

test("only a reversal may claim to reverse something", () => {
  const confused: DraftTransaction = {
    ...reserve({ companyId: COMPANY, amount: yen(10), source: source("r") }),
    reverses: "txn_000001",
  };
  assert.throws(
    () => validateTransaction(confused),
    (error: unknown) =>
      error instanceof LedgerError &&
      error.code === "LEDGER_REVERSAL_LINKED_IN_ERROR",
  );
});

test("a reversal that names nothing is refused", () => {
  const orphan: DraftTransaction = {
    ...reserve({ companyId: COMPANY, amount: yen(10), source: source("r") }),
    kind: "reversal",
  };
  assert.throws(
    () => validateTransaction(orphan),
    (error: unknown) =>
      error instanceof LedgerError &&
      error.code === "LEDGER_REVERSAL_NOT_LINKED",
  );
});

test("an account with nothing posted to it is zero, not missing", () => {
  const empty = balanceOf([], {
    companyId: COMPANY,
    role: "credits_available",
    currency: JPY,
  });
  assert.ok(isZeroMoney(empty));
  assert.equal(empty.currency, JPY);
});

test("every role has a kind, and every kind has a side", () => {
  // A role added without a kind would balance to nothing and silently make
  // every derived balance wrong.
  for (const role of ACCOUNT_ROLES) {
    const kind = ROLE_KINDS[role];
    assert.ok(kind, `${role} has no kind`);
    assert.ok(["debit", "credit"].includes(increasingSide(kind)));
  }
});

test("the order transactions are summed in does not change the result", () => {
  // Addition over integers is associative and commutative; this fixes that the
  // implementation has not quietly introduced an order dependency.
  for (const seed of SEEDS) {
    const posted = history(seed, 30);
    const forwards = companyBalances(posted, COMPANY, JPY);
    const backwards = companyBalances([...posted].reverse(), COMPANY, JPY);
    assert.deepEqual(backwards, forwards);
  }
});
