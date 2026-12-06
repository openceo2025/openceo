import type { CompanyId } from "../values/identifier.ts";
import type { Money } from "../values/money.ts";
import type { AccountRole } from "./accounts.ts";
import type { DraftTransaction, TransactionSource } from "./journal.ts";

/**
 * The movements the ledger knows how to make.
 *
 * A caller does not assemble entries by hand. Every legal movement is one
 * function here, so "what can happen to money in this product" is answerable
 * by reading one file — and so a new movement is a deliberate addition rather
 * than something a caller invents at a call site.
 *
 * Each one is two entries and no more. Anything that needs three is two
 * movements that were being described as one, and separating them is what
 * keeps the reason on each line honest.
 */

interface Movement {
  readonly companyId: CompanyId;
  readonly amount: Money;
  readonly source: TransactionSource;
}

function between(
  movement: Movement,
  kind: DraftTransaction["kind"],
  debit: AccountRole,
  credit: AccountRole,
  reason: string,
): DraftTransaction {
  const currency = movement.amount.currency;
  return {
    companyId: movement.companyId,
    kind,
    currency,
    source: movement.source,
    entries: [
      {
        account: { companyId: movement.companyId, role: debit, currency },
        side: "debit",
        amount: movement.amount,
        reason,
      },
      {
        account: { companyId: movement.companyId, role: credit, currency },
        side: "credit",
        amount: movement.amount,
        reason,
      },
    ],
  };
}

/**
 * A company's starting position.
 *
 * Against equity, not against a top-up, because nobody paid it. A company that
 * opened with credits it was given should not look, later, like a company that
 * bought them.
 */
export const openingBalance = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "opening",
    "credits_available",
    "opening_balance",
    "opening_balance",
  );

/**
 * Money arrives and is not yet usable.
 *
 * The other side is a liability: the platform now owes the company what it
 * took. Recording a top-up straight into available money would mean a payment
 * that is later reversed leaves credits that were never funded.
 */
export const topUpPending = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "top_up_pending",
    "credits_pending",
    "platform_liability",
    "top_up_received",
  );

/** Pending money clears. Nothing enters or leaves; it changes what it is. */
export const topUpCleared = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "top_up_cleared",
    "credits_available",
    "credits_pending",
    "top_up_cleared",
  );

/**
 * An approval promises money to a run.
 *
 * Available becomes reserved. The company has not been charged and the money
 * has not left, but it is no longer available — which is the whole point, and
 * the reason a single "balance" cannot be the thing the office shows.
 */
export const reserve = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "reserve",
    "credits_reserved",
    "credits_available",
    "approval_reserved",
  );

/** A reservation given back unspent: the run ended cheaper, or not at all. */
export const release = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "release",
    "credits_available",
    "credits_reserved",
    "approval_released",
  );

/**
 * A reservation is spent.
 *
 * Reserved money becomes a provider expense. It is charged against the
 * reservation rather than against available money, so a charge can never
 * exceed what was approved — the approval already moved that much aside
 * (INV-010).
 */
export const charge = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "charge",
    "provider_expense",
    "credits_reserved",
    "provider_charged",
  );

/** The company earns. Revenue, and an asset that is not yet withdrawable. */
export const earn = (movement: Movement): DraftTransaction =>
  between(movement, "earn", "credits_available", "platform_revenue", "earned");

/**
 * Earnings become withdrawable.
 *
 * A separate movement because being owed money and being able to take it out
 * are different states, and which earnings have reached the second one is a
 * policy decision this milestone does not make (LED-001 non-goals). The ledger
 * only records that somebody decided.
 */
export const settle = (movement: Movement): DraftTransaction =>
  between(
    movement,
    "settle",
    "credits_withdrawable",
    "credits_available",
    "settled",
  );
