import {
  actorId,
  companyBalances,
  companyId as toCompanyId,
  isNegativeMoney,
  postTransaction,
  reverseTransaction,
  utcTimestamp,
  validateTransaction,
} from "@openceo/domain";
import type {
  AccountRole,
  CompanyBalances,
  DraftTransaction,
  Money,
  PostedTransaction,
} from "@openceo/domain";

import type {
  AuthorizationPolicy,
  Capability,
  Principal,
} from "./authorization.ts";
import type { Clock } from "./ports/clock.ts";
import type { IdentifierFactory } from "./ports/identifiers.ts";

/**
 * Posting to the ledger.
 *
 * Three things happen here that cannot happen in the domain, and nothing else
 * does. Authorization, because a capability check needs a directory. The
 * reference check, because "has this been posted before" needs storage. And
 * the overdraw check, because whether a company can afford something depends
 * on every transaction already posted.
 *
 * The arithmetic is not here. Whether a transaction balances is decided by
 * `validateTransaction`, which is pure and tested on its own, and by the
 * database, which checks it a second time at commit (INV-011). A rule enforced
 * in one place is a rule that stops being enforced the first time somebody
 * writes a second path to the table.
 */

export const LEDGER_REFUSALS = [
  "NOT_AUTHORIZED",
  "INSUFFICIENT_FUNDS",
  "TRANSACTION_INVALID",
  "TRANSACTION_UNKNOWN",
  "ALREADY_REVERSED",
] as const;

export type LedgerRefusal = (typeof LEDGER_REFUSALS)[number];

export type PostResult =
  | { readonly kind: "posted"; readonly transaction: PostedTransaction }
  /**
   * The reference had already been posted. The transaction that exists is
   * returned rather than an error, because a caller that resent a request
   * wants the answer to the request, not a report that it tried twice
   * (INV-006).
   */
  | { readonly kind: "duplicate"; readonly transaction: PostedTransaction }
  | { readonly kind: "refused"; readonly reason: LedgerRefusal };

/**
 * Storage, as this service needs it.
 *
 * `append` is the whole of the write surface: there is no update and no
 * delete, because the ledger is append-only and a port that offered them would
 * invite somebody to use them.
 */
export interface LedgerStore {
  /**
   * Appends one transaction, or reports that its reference already exists.
   *
   * The uniqueness must be enforced by storage, not checked beforehand. Two
   * requests racing both see "not there yet", and only a unique index decides
   * which one wins (INV-006).
   */
  append(
    transaction: PostedTransaction,
  ): Promise<
    { kind: "appended" } | { kind: "duplicate"; existing: PostedTransaction }
  >;
  /** Every transaction for a company in one currency, oldest first. */
  history(companyId: string, currency: string): Promise<PostedTransaction[]>;
  find(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null>;
  /** Whether anything already reverses this transaction. */
  reversalOf(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null>;
}

/** The capability required to move a company's money. */
export const LEDGER_CAPABILITY = "ledger.post" as const satisfies Capability;

export interface LedgerServiceOptions {
  readonly store: LedgerStore;
  readonly authorization: AuthorizationPolicy;
  readonly clock: Clock;
  readonly identifiers: IdentifierFactory;
}

/**
 * Which roles may not end a transaction below zero.
 *
 * Only the company's own asset accounts. An expense account grows without
 * limit by design, and a liability is the platform's position rather than the
 * company's, so neither is an overdraw.
 */
const MUST_NOT_GO_NEGATIVE: readonly AccountRole[] = [
  "credits_available",
  "credits_reserved",
  "credits_pending",
  "credits_withdrawable",
];

export class LedgerService {
  readonly #options: LedgerServiceOptions;

  constructor(options: LedgerServiceOptions) {
    this.#options = options;
  }

  /**
   * Posts a drafted movement.
   *
   * The order is: authorize, validate, check the money, then write. Writing
   * last is what makes a refusal leave no trace — a rejected transaction is
   * not a transaction, and a ledger with rejected rows in it is a ledger
   * somebody has to filter before they can add anything up.
   */
  async post(
    principal: Principal,
    draft: DraftTransaction,
  ): Promise<PostResult> {
    const decision = await this.#options.authorization.authorize({
      principal,
      capability: LEDGER_CAPABILITY,
      resource: { kind: "company", companyId: draft.companyId },
    });
    if (!decision.allowed) {
      // The reason is not passed on. Which check failed tells a caller what
      // exists and what they nearly have (INV-019).
      return { kind: "refused", reason: "NOT_AUTHORIZED" };
    }

    try {
      validateTransaction(draft);
    } catch {
      return { kind: "refused", reason: "TRANSACTION_INVALID" };
    }

    const history = await this.#options.store.history(
      draft.companyId,
      draft.currency,
    );
    const proposed = postTransaction(
      draft,
      this.#options.identifiers.next("ledger_transaction"),
      utcTimestamp(this.#options.clock.nowUtc()),
    );

    if (this.#wouldOverdraw(history, proposed)) {
      return { kind: "refused", reason: "INSUFFICIENT_FUNDS" };
    }

    const written = await this.#options.store.append(proposed);
    if (written.kind === "duplicate") {
      return { kind: "duplicate", transaction: written.existing };
    }
    return { kind: "posted", transaction: proposed };
  }

  /**
   * Corrects a posted transaction with a linked reversal.
   *
   * Nothing is edited. A transaction may be reversed once: a second reversal
   * would double the correction, and the caller who wants that is describing
   * a different movement and should post one.
   */
  async reverse(
    principal: Principal,
    companyId: string,
    transactionId: string,
    reference: string,
    correlationId: string,
  ): Promise<PostResult> {
    const decision = await this.#options.authorization.authorize({
      principal,
      capability: LEDGER_CAPABILITY,
      resource: { kind: "company", companyId },
    });
    if (!decision.allowed) {
      return { kind: "refused", reason: "NOT_AUTHORIZED" };
    }

    const original = await this.#options.store.find(companyId, transactionId);
    if (original === null) {
      return { kind: "refused", reason: "TRANSACTION_UNKNOWN" };
    }
    const already = await this.#options.store.reversalOf(
      companyId,
      transactionId,
    );
    if (already !== null) {
      return { kind: "refused", reason: "ALREADY_REVERSED" };
    }

    return this.post(
      principal,
      reverseTransaction(original, {
        reference,
        actorId: actorId(principal.actorId),
        correlationId,
      }),
    );
  }

  /** What a company is worth, derived from its entries. */
  async balances(
    principal: Principal,
    companyId: string,
    currency: string,
  ): Promise<CompanyBalances | null> {
    const decision = await this.#options.authorization.authorize({
      principal,
      capability: LEDGER_CAPABILITY,
      resource: { kind: "company", companyId },
    });
    if (!decision.allowed) return null;

    const history = await this.#options.store.history(companyId, currency);
    return companyBalances(history, toCompanyId(companyId), currency);
  }

  /**
   * Whether posting this would leave an asset account below zero.
   *
   * A reversal is exempt. Undoing a mistake sometimes has to pass through a
   * position the company could not have reached forwards, and refusing the
   * correction would leave the mistake in place — which is worse than the
   * momentary shape of the books.
   */
  #wouldOverdraw(
    history: readonly PostedTransaction[],
    proposed: PostedTransaction,
  ): boolean {
    if (proposed.kind === "reversal") return false;
    const after = companyBalances(
      [...history, proposed],
      proposed.companyId,
      proposed.currency,
    );
    const shown: Readonly<Record<AccountRole, Money | undefined>> = {
      credits_available: after.available,
      credits_reserved: after.reserved,
      credits_pending: after.pending,
      credits_withdrawable: after.withdrawable,
      platform_liability: undefined,
      provider_expense: undefined,
      platform_revenue: undefined,
      opening_balance: undefined,
    };
    return MUST_NOT_GO_NEGATIVE.some((role) => {
      const amount = shown[role];
      return amount !== undefined && isNegativeMoney(amount);
    });
  }
}
