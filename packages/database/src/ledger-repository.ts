import { and, asc, eq } from "drizzle-orm";
import {
  actorId,
  companyId as toCompanyId,
  money,
  utcTimestamp,
} from "@openceo/domain";
import type {
  AccountRole,
  EntrySide,
  JournalEntry,
  PostedTransaction,
  TransactionKind,
} from "@openceo/domain";

import type { DatabaseExecutor } from "./connection.ts";
import { ledgerEntries, ledgerTransactions } from "./schema.ts";
import type { LedgerEntryRow, LedgerTransactionRow } from "./schema.ts";

/**
 * The ledger, in PostgreSQL.
 *
 * Two things are deliberately not here. There is no update and no delete,
 * because the ledger is append-only and the database enforces that with a
 * trigger rather than trusting this file. And there is no balance query that
 * reads a stored total: a balance is the sum of entries, computed by the
 * caller from the history, because a stored total is a second source of truth
 * that drifts and then has to be believed over the rows that produced it
 * (INV-011).
 *
 * Duplicate detection is the unique index on (company, reference), read from
 * the error rather than checked beforehand. Two writers racing both see "not
 * there yet"; only the index decides (INV-006).
 */

/** PostgreSQL's code for a unique violation. */
const UNIQUE_VIOLATION = "23505";

export interface LedgerRepository {
  append(
    transaction: PostedTransaction,
  ): Promise<
    { kind: "appended" } | { kind: "duplicate"; existing: PostedTransaction }
  >;
  history(companyId: string, currency: string): Promise<PostedTransaction[]>;
  find(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null>;
  reversalOf(
    companyId: string,
    transactionId: string,
  ): Promise<PostedTransaction | null>;
}

export function createLedgerRepository(db: DatabaseExecutor): LedgerRepository {
  async function read(
    rows: readonly LedgerTransactionRow[],
  ): Promise<PostedTransaction[]> {
    if (rows.length === 0) return [];
    const built: PostedTransaction[] = [];
    for (const row of rows) {
      const lines = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.transactionId, row.id))
        .orderBy(asc(ledgerEntries.position));
      built.push(assemble(row, lines));
    }
    return built;
  }

  async function byReference(
    companyId: string,
    reference: string,
  ): Promise<PostedTransaction | null> {
    const rows = await db
      .select()
      .from(ledgerTransactions)
      .where(
        and(
          eq(ledgerTransactions.companyId, companyId),
          eq(ledgerTransactions.reference, reference),
        ),
      )
      .limit(1);
    const found = await read(rows);
    return found[0] ?? null;
  }

  return {
    async append(transaction) {
      try {
        // One transaction, so the deferred balance trigger sees every entry
        // at commit. Inserting the header and the lines separately without a
        // transaction would fire the check against a half-written movement.
        await db.transaction(async (tx) => {
          await tx.insert(ledgerTransactions).values({
            id: transaction.transactionId,
            companyId: transaction.companyId,
            kind: transaction.kind,
            currency: transaction.currency,
            reference: transaction.source.reference,
            actorId: transaction.source.actorId,
            correlationId: transaction.source.correlationId,
            approvalId: transaction.source.approvalId ?? null,
            runId: transaction.source.runId ?? null,
            reverses: transaction.reverses ?? null,
            postedAt: transaction.postedAt,
          });
          await tx.insert(ledgerEntries).values(
            transaction.entries.map((entry, position) => ({
              transactionId: transaction.transactionId,
              position,
              companyId: entry.account.companyId,
              role: entry.account.role,
              currency: entry.account.currency,
              side: entry.side,
              amountMinorUnits: entry.amount.minorUnits.toString(),
              reason: entry.reason,
            })),
          );
        });
      } catch (thrown) {
        if (!isUniqueViolation(thrown)) throw thrown;
        const existing = await byReference(
          transaction.companyId,
          transaction.source.reference,
        );
        if (existing === null) {
          // The unique violation was on something else. Reporting it as a
          // duplicate would hide a real constraint failure.
          throw thrown;
        }
        return { kind: "duplicate", existing };
      }
      return { kind: "appended" };
    },

    async history(companyId, currency) {
      const rows = await db
        .select()
        .from(ledgerTransactions)
        .where(
          and(
            eq(ledgerTransactions.companyId, companyId),
            eq(ledgerTransactions.currency, currency),
          ),
        )
        .orderBy(asc(ledgerTransactions.postedAt), asc(ledgerTransactions.id));
      return read(rows);
    },

    async find(companyId, transactionId) {
      const rows = await db
        .select()
        .from(ledgerTransactions)
        .where(
          and(
            eq(ledgerTransactions.companyId, companyId),
            eq(ledgerTransactions.id, transactionId),
          ),
        )
        .limit(1);
      const found = await read(rows);
      return found[0] ?? null;
    },

    async reversalOf(companyId, transactionId) {
      const rows = await db
        .select()
        .from(ledgerTransactions)
        .where(
          and(
            eq(ledgerTransactions.companyId, companyId),
            eq(ledgerTransactions.reverses, transactionId),
          ),
        )
        .limit(1);
      const found = await read(rows);
      return found[0] ?? null;
    },
  };
}

function assemble(
  row: LedgerTransactionRow,
  lines: readonly LedgerEntryRow[],
): PostedTransaction {
  const entries: JournalEntry[] = lines.map((line) => ({
    account: {
      companyId: toCompanyId(line.companyId),
      role: line.role as AccountRole,
      currency: line.currency,
    },
    side: line.side as EntrySide,
    // `numeric` comes back as a decimal string, never as a number. Parsing it
    // as one would round a large total silently (INV-011).
    amount: money(BigInt(line.amountMinorUnits), line.currency),
    reason: line.reason,
  }));

  return Object.freeze({
    transactionId: row.id,
    companyId: toCompanyId(row.companyId),
    kind: row.kind as TransactionKind,
    currency: row.currency,
    postedAt: utcTimestamp(new Date(row.postedAt).toISOString()),
    source: Object.freeze({
      reference: row.reference,
      actorId: actorId(row.actorId),
      correlationId: row.correlationId,
      ...(row.approvalId === null ? {} : { approvalId: row.approvalId }),
      ...(row.runId === null ? {} : { runId: row.runId }),
    }),
    entries: Object.freeze(entries.map((entry) => Object.freeze(entry))),
    ...(row.reverses === null ? {} : { reverses: row.reverses }),
  });
}

function isUniqueViolation(thrown: unknown): boolean {
  const error = (thrown ?? {}) as { code?: unknown };
  return error.code === UNIQUE_VIOLATION;
}
