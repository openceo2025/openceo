import { DomainError } from "../errors.ts";
import type { ActorId, CompanyId } from "../values/identifier.ts";
import {
  addMoney,
  isNegativeMoney,
  isZeroMoney,
  money,
} from "../values/money.ts";
import type { Money } from "../values/money.ts";
import type { UtcTimestamp } from "../values/timestamp.ts";
import { ROLE_KINDS, accountKey, increasingSide } from "./accounts.ts";
import type { AccountRef, AccountRole, EntrySide } from "./accounts.ts";

/**
 * The journal: what a posted transaction is, and what makes one legal.
 *
 * Everything here is a pure function over values. There is no storage, no
 * clock, and no identifier generator, because the rule that a transaction
 * balances is not a database rule — the database enforces it a second time
 * (INV-011), and a rule enforced only there is a rule that cannot be tested
 * without one.
 *
 * Two things are deliberately absent. There is no way to change a posted
 * transaction: correction is a second, linked transaction with the sides
 * swapped, so the history of a mistake survives it. And there is no balance
 * field anywhere: a balance is derived by summing entries, because a stored
 * balance is a second source of truth that drifts and then has to be believed
 * over the entries that produced it.
 */

/** One line of a transaction: an amount, on one side of one account. */
export interface JournalEntry {
  readonly account: AccountRef;
  readonly side: EntrySide;
  /** Always positive. Direction is `side`, never a negative amount. */
  readonly amount: Money;
  /** What this line is for, as a stable code. Never free text from a user. */
  readonly reason: string;
}

/**
 * Why a transaction was posted, and what it can be traced back to.
 *
 * `reference` is the idempotency key of the whole transaction: post twice with
 * the same reference and the second one is the first one (INV-006). It is
 * chosen by the caller from something already unique — an approval, a run, a
 * provider's own charge identifier — and never generated here, because a
 * generated one is unique every time and therefore idempotent never.
 */
export interface TransactionSource {
  readonly reference: string;
  /** Who caused it. A person, or the system acting on a person's approval. */
  readonly actorId: ActorId;
  readonly correlationId: string;
  /** The approval this spend was bound to, when there was one (INV-010). */
  readonly approvalId?: string | undefined;
  readonly runId?: string | undefined;
}

export const TRANSACTION_KINDS = [
  /** A company's starting position. Exactly one per company and currency. */
  "opening",
  /** Money arrives and is not yet usable. */
  "top_up_pending",
  /** Pending money clears and becomes spendable. */
  "top_up_cleared",
  /** An approval promises money to a run: available becomes reserved. */
  "reserve",
  /** A reservation is given back unspent. */
  "release",
  /** A reservation is spent: reserved becomes a provider expense. */
  "charge",
  /** The company earns. */
  "earn",
  /** Earnings become withdrawable. */
  "settle",
  /** The reversing half of a correction. */
  "reversal",
] as const;

export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export interface PostedTransaction {
  readonly transactionId: string;
  readonly companyId: CompanyId;
  readonly kind: TransactionKind;
  readonly currency: string;
  readonly postedAt: UtcTimestamp;
  readonly source: TransactionSource;
  readonly entries: readonly JournalEntry[];
  /**
   * The transaction this one reverses, when it is a correction.
   *
   * A link rather than a flag, so "what did we get wrong and what did we do
   * about it" is answerable by following an edge instead of by guessing from
   * amounts that happen to cancel.
   */
  readonly reverses?: string | undefined;
}

/** A transaction before it has an identifier or a time. */
export interface DraftTransaction {
  readonly companyId: CompanyId;
  readonly kind: TransactionKind;
  readonly currency: string;
  readonly source: TransactionSource;
  readonly entries: readonly JournalEntry[];
  readonly reverses?: string | undefined;
}

export const LEDGER_ERROR_CODES = [
  "LEDGER_TRANSACTION_EMPTY",
  "LEDGER_TRANSACTION_UNBALANCED",
  "LEDGER_TRANSACTION_SINGLE_SIDED",
  "LEDGER_CURRENCY_MIXED",
  "LEDGER_AMOUNT_NOT_POSITIVE",
  "LEDGER_REFERENCE_EMPTY",
  "LEDGER_REVERSAL_NOT_LINKED",
  "LEDGER_REVERSAL_LINKED_IN_ERROR",
] as const;

export type LedgerErrorCode = (typeof LEDGER_ERROR_CODES)[number];

export class LedgerError extends DomainError {
  constructor(code: LedgerErrorCode, message: string) {
    super(code, message);
  }
}

/**
 * Checks a draft, or refuses it with a code.
 *
 * The checks are ordered from structural to arithmetic, so the message a
 * caller gets names the first thing actually wrong rather than a consequence
 * of it. Nothing here is a warning: a transaction that fails any of these is
 * not posted at all, because a ledger that accepts one unbalanced row can no
 * longer be trusted about any row.
 */
export function validateTransaction(draft: DraftTransaction): void {
  if (draft.entries.length === 0) {
    throw new LedgerError(
      "LEDGER_TRANSACTION_EMPTY",
      "A transaction with no entries records nothing.",
    );
  }
  if (draft.source.reference.trim() === "") {
    throw new LedgerError(
      "LEDGER_REFERENCE_EMPTY",
      "A transaction needs a reference, or it cannot be posted twice safely.",
    );
  }
  if (draft.kind === "reversal" && draft.reverses === undefined) {
    throw new LedgerError(
      "LEDGER_REVERSAL_NOT_LINKED",
      "A reversal must name the transaction it reverses.",
    );
  }
  if (draft.kind !== "reversal" && draft.reverses !== undefined) {
    // A link on a transaction that is not a correction would make the history
    // of a mistake ambiguous: two transactions would each claim to be the fix.
    throw new LedgerError(
      "LEDGER_REVERSAL_LINKED_IN_ERROR",
      "Only a reversal may name a transaction it reverses.",
    );
  }

  let debits = money(0n, draft.currency);
  let credits = money(0n, draft.currency);
  for (const entry of draft.entries) {
    if (entry.account.currency !== draft.currency) {
      throw new LedgerError(
        "LEDGER_CURRENCY_MIXED",
        "Every entry of a transaction is in the transaction's currency.",
      );
    }
    if (entry.amount.currency !== draft.currency) {
      throw new LedgerError(
        "LEDGER_CURRENCY_MIXED",
        "Every entry of a transaction is in the transaction's currency.",
      );
    }
    if (isNegativeMoney(entry.amount) || isZeroMoney(entry.amount)) {
      // Direction is carried by `side`. A negative amount would give every
      // movement two spellings, and two spellings is how a sum goes wrong.
      throw new LedgerError(
        "LEDGER_AMOUNT_NOT_POSITIVE",
        "An entry amount is positive; the side says which way it moves.",
      );
    }
    if (entry.side === "debit") debits = addMoney(debits, entry.amount);
    else credits = addMoney(credits, entry.amount);
  }

  if (isZeroMoney(debits) || isZeroMoney(credits)) {
    throw new LedgerError(
      "LEDGER_TRANSACTION_SINGLE_SIDED",
      "A transaction moves money between accounts; one side alone is a claim, not a movement.",
    );
  }
  if (debits.minorUnits !== credits.minorUnits) {
    throw new LedgerError(
      "LEDGER_TRANSACTION_UNBALANCED",
      "Debits and credits must be equal.",
    );
  }
}

/**
 * Turns a validated draft into a posted transaction.
 *
 * The identifier and the time come from the caller because this package may
 * not read a clock or invent identity: a domain function that did could not be
 * replayed, and two runs of the same scenario would produce different bytes.
 */
export function postTransaction(
  draft: DraftTransaction,
  transactionId: string,
  postedAt: UtcTimestamp,
): PostedTransaction {
  validateTransaction(draft);
  return Object.freeze({
    transactionId,
    companyId: draft.companyId,
    kind: draft.kind,
    currency: draft.currency,
    postedAt,
    source: Object.freeze({ ...draft.source }),
    entries: Object.freeze(
      draft.entries.map((entry) => Object.freeze({ ...entry })),
    ),
    ...(draft.reverses === undefined ? {} : { reverses: draft.reverses }),
  });
}

/**
 * The correction of a posted transaction.
 *
 * Every entry, with its side swapped and its amount unchanged. Nothing is
 * edited and nothing is deleted, so the ledger says both what was recorded and
 * what was done about it. A correction with different amounts is not a
 * correction — it is a new opinion about what happened, and it needs its own
 * transaction as well as this one.
 */
export function reverseTransaction(
  posted: PostedTransaction,
  source: TransactionSource,
): DraftTransaction {
  return {
    companyId: posted.companyId,
    kind: "reversal",
    currency: posted.currency,
    source,
    reverses: posted.transactionId,
    entries: posted.entries.map((entry) => ({
      account: entry.account,
      side: entry.side === "debit" ? ("credit" as const) : ("debit" as const),
      amount: entry.amount,
      reason: entry.reason,
    })),
  };
}

/**
 * What each account is worth, from the entries alone.
 *
 * Derived every time rather than stored. A balance column is a second source
 * of truth: it drifts under concurrency, and once it has drifted somebody has
 * to decide whether to believe it or the rows that produced it — which is the
 * decision this whole design exists to avoid having to make (INV-011).
 */
export function balances(
  transactions: readonly PostedTransaction[],
): ReadonlyMap<string, Money> {
  const totals = new Map<string, Money>();
  for (const transaction of transactions) {
    for (const entry of transaction.entries) {
      const key = accountKey(entry.account);
      const held = totals.get(key) ?? money(0n, entry.account.currency);
      const grows =
        increasingSide(ROLE_KINDS[entry.account.role]) === entry.side;
      totals.set(
        key,
        addMoney(
          held,
          grows
            ? entry.amount
            : money(-entry.amount.minorUnits, entry.amount.currency),
        ),
      );
    }
  }
  return totals;
}

/** One account's balance, in its own sign convention. */
export function balanceOf(
  transactions: readonly PostedTransaction[],
  account: AccountRef,
): Money {
  return (
    balances(transactions).get(accountKey(account)) ??
    money(0n, account.currency)
  );
}

/**
 * The four balances a company is shown, kept apart.
 *
 * They are separate answers to separate questions, and collapsing them is the
 * failure this ledger is built to prevent: a company that treats reserved
 * money as available approves the same credits twice, and one that treats
 * pending money as available spends what has not arrived.
 */
export interface CompanyBalances {
  readonly available: Money;
  readonly reserved: Money;
  readonly pending: Money;
  readonly withdrawable: Money;
}

const BALANCE_ROLES: Readonly<Record<keyof CompanyBalances, AccountRole>> =
  Object.freeze({
    available: "credits_available",
    reserved: "credits_reserved",
    pending: "credits_pending",
    withdrawable: "credits_withdrawable",
  });

export function companyBalances(
  transactions: readonly PostedTransaction[],
  companyId: CompanyId,
  currency: string,
): CompanyBalances {
  const totals = balances(transactions);
  const read = (which: keyof CompanyBalances): Money =>
    totals.get(
      accountKey({ companyId, role: BALANCE_ROLES[which], currency }),
    ) ?? money(0n, currency);

  return Object.freeze({
    available: read("available"),
    reserved: read("reserved"),
    pending: read("pending"),
    withdrawable: read("withdrawable"),
  });
}
