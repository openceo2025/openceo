import type { PostedTransaction } from "@openceo/domain";

import type { LedgerStore } from "./ledger-service.ts";

/**
 * A ledger store that lives in this process.
 *
 * It exists so the posting service can be tested without a database, and it is
 * written to fail the way the database fails rather than the way an in-memory
 * map naturally would: the reference index is checked and claimed in the same
 * step, so two callers racing on one reference produce one transaction and one
 * duplicate — which is what a unique index does, and what a check-then-write
 * would not (INV-006).
 *
 * It is not durable and it is not a substitute for `DB-001`. What it is, is
 * the same contract.
 */
export class InMemoryLedgerStore implements LedgerStore {
  readonly #transactions: PostedTransaction[] = [];
  /** company + reference → the transaction that claimed it. */
  readonly #references = new Map<string, PostedTransaction>();

  async append(
    transaction: PostedTransaction,
  ): Promise<
    { kind: "appended" } | { kind: "duplicate"; existing: PostedTransaction }
  > {
    const key = `${transaction.companyId}/${transaction.source.reference}`;
    const held = this.#references.get(key);
    if (held !== undefined) {
      return { kind: "duplicate", existing: held };
    }
    // Claimed and written together. There is no await between the two, so no
    // other caller can interleave — which is the point being modelled.
    this.#references.set(key, transaction);
    this.#transactions.push(transaction);
    return { kind: "appended" };
  }

  async history(
    companyId: string,
    currency: string,
  ): Promise<PostedTransaction[]> {
    return this.#transactions.filter(
      (one) => one.companyId === companyId && one.currency === currency,
    );
  }

  async find(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null> {
    return (
      this.#transactions.find(
        (one) =>
          one.companyId === companyId && one.transactionId === transactionId,
      ) ?? null
    );
  }

  async reversalOf(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null> {
    return (
      this.#transactions.find(
        (one) => one.companyId === companyId && one.reverses === transactionId,
      ) ?? null
    );
  }

  /** Everything posted, for a test that wants to check the whole book. */
  get all(): readonly PostedTransaction[] {
    return this.#transactions;
  }
}
