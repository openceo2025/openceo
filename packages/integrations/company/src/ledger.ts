import {
  accountKey,
  accountRole,
  actorId,
  balances,
  charge,
  companyId,
  fromMoneyWire,
  money,
  openingBalance,
  postTransaction,
  reserve,
  toMoneyWire,
  topUpCleared,
  topUpPending,
  TRANSACTION_KINDS,
  utcTimestamp,
  type CompanyId,
  type DraftTransaction,
  type PostedTransaction,
} from "@openceo/domain";

import type { ApiBudget, ApiVendor } from "./usage.ts";

/**
 * The company's money, in the domain's double-entry ledger (CO-020, ADR 0065).
 *
 * Each API the employees are paid through is its own ledger entity
 * (`company-anthropic`, `company-openai`), because each is a separate prepaid
 * balance the owner tops up with that provider. Amounts are whole
 * micro-dollars: currency `USD`, scale one millionth (MICRO), because one
 * conversation can cost less than a cent and cents would round it away.
 *
 * - The owner says what is left now: the first time, an opening balance; later,
 *   a top-up for more than the ledger shows, or, for less, a spend outside
 *   OpenCEO (reserved and charged), so the ledger never silently disagrees.
 * - A run reports what it cost: reserved and then charged, keyed by the run,
 *   so following the run again posts nothing new (INV-006).
 *
 * Transactions are appended, never edited (INV-011). Pure.
 */

export const LEDGER_CURRENCY = "USD";
/** Minor units per dollar in this ledger: micro-dollars. */
export const MICRO = 1_000_000;

const OWNER_ACTOR = actorId("owner:local");

export function ledgerCompany(vendor: ApiVendor): CompanyId {
  return companyId(`company-${vendor}`);
}

function movement(
  vendor: ApiVendor,
  micro: number,
  reference: string,
  runId?: string,
) {
  return {
    companyId: ledgerCompany(vendor),
    amount: money(BigInt(micro), LEDGER_CURRENCY),
    source: {
      reference,
      actorId: OWNER_ACTOR,
      correlationId: reference,
      ...(runId ? { runId } : {}),
    },
  };
}

/** What the ledger says is spendable for one API, in micro-dollars. */
export function availableOf(
  transactions: readonly PostedTransaction[],
  vendor: ApiVendor,
): number {
  const key = accountKey({
    companyId: ledgerCompany(vendor),
    role: "credits_available",
    currency: LEDGER_CURRENCY,
  });
  const found = balances(transactions).get(key);
  return found ? Number(found.minorUnits) : 0;
}

/**
 * The owner says how much is left at `vendor` now. The transactions that
 * make the ledger agree, each with a reference unique to this setting.
 */
export function budgetSetting(
  transactions: readonly PostedTransaction[],
  vendor: ApiVendor,
  micro: number,
  at: string,
): DraftTransaction[] {
  const reference = `budget:${vendor}:${at}`;
  const company = ledgerCompany(vendor);
  const opened = transactions.some(
    (one) => one.companyId === company && one.kind === "opening",
  );
  if (!opened) return [openingBalance(movement(vendor, micro, reference))];
  const difference = micro - availableOf(transactions, vendor);
  if (difference > 0) {
    return [
      topUpPending(movement(vendor, difference, `${reference}:pending`)),
      topUpCleared(movement(vendor, difference, `${reference}:cleared`)),
    ];
  }
  if (difference < 0) {
    // Spent somewhere OpenCEO did not see: still a spend, and still two sides.
    return [
      reserve(movement(vendor, -difference, `${reference}:outside:reserve`)),
      charge(movement(vendor, -difference, `${reference}:outside:charge`)),
    ];
  }
  // Nothing to correct; the setting is still worth recording as a mark.
  return [];
}

/** What one run cost, reserved and charged, keyed by the run. */
export function runSpend(
  vendor: ApiVendor,
  micro: number,
  runId: string,
): DraftTransaction[] {
  return [
    reserve(movement(vendor, micro, `run:${runId}:reserve`, runId)),
    charge(movement(vendor, micro, `run:${runId}:charge`, runId)),
  ];
}

/**
 * The owner's budgets as the strip shows them: the last amount the owner set
 * for each API, and what runs spent after it.
 */
export function budgetsFrom(
  transactions: readonly PostedTransaction[],
): ApiBudget[] {
  const out: ApiBudget[] = [];
  for (const vendor of ["anthropic", "openai"] as const) {
    const company = ledgerCompany(vendor);
    const mine = transactions.filter((one) => one.companyId === company);
    const settings = mine.filter((one) =>
      one.source.reference.startsWith(`budget:${vendor}:`),
    );
    const last = settings.at(-1);
    if (!last) continue;
    const setAt = last.source.reference
      .slice(`budget:${vendor}:`.length)
      .replace(/:(?:pending|cleared|outside:(?:reserve|charge))$/u, "");
    const spent = mine
      .filter(
        (one) =>
          one.kind === "charge" &&
          one.source.reference.startsWith("run:") &&
          one.postedAt >= setAt,
      )
      .reduce(
        (total, one) => total + Number(one.entries[0]?.amount.minorUnits ?? 0n),
        0,
      );
    const available = availableOf(mine, vendor);
    out.push({
      vendor,
      budgetMicroUsd: available + spent,
      spentMicroUsd: spent,
      setAt,
    });
  }
  return out;
}

/** A posted transaction as a line of JSON. */
export function toWire(posted: PostedTransaction): Record<string, unknown> {
  return {
    ...posted,
    entries: posted.entries.map((entry) => ({
      ...entry,
      amount: toMoneyWire(entry.amount),
    })),
  };
}

/**
 * A line of JSON back into a posted transaction, or null. Every field is
 * parsed by the domain, and the transaction is posted again, so a line that
 * does not balance is refused rather than believed.
 */
export function fromWire(value: unknown): PostedTransaction | null {
  try {
    if (typeof value !== "object" || value === null) return null;
    const one = value as Record<string, unknown>;
    const source = one["source"] as Record<string, unknown> | undefined;
    const kind = TRANSACTION_KINDS.find((known) => known === one["kind"]);
    if (
      !kind ||
      !source ||
      !Array.isArray(one["entries"]) ||
      typeof one["transactionId"] !== "string" ||
      typeof one["currency"] !== "string" ||
      typeof source["reference"] !== "string" ||
      typeof source["correlationId"] !== "string"
    ) {
      return null;
    }
    const entries = (one["entries"] as unknown[]).map((raw) => {
      const entry = raw as Record<string, unknown>;
      const account = entry["account"] as Record<string, unknown>;
      const side = entry["side"];
      if (
        (side !== "debit" && side !== "credit") ||
        typeof entry["reason"] !== "string"
      ) {
        throw new Error("entry");
      }
      if (typeof account["currency"] !== "string") throw new Error("account");
      return {
        account: {
          companyId: companyId(account["companyId"]),
          role: accountRole(account["role"]),
          currency: account["currency"],
        },
        side,
        amount: fromMoneyWire(entry["amount"]),
        reason: entry["reason"],
      } as const;
    });
    const runId = source["runId"];
    const reverses = one["reverses"];
    return postTransaction(
      {
        companyId: companyId(one["companyId"]),
        kind,
        currency: one["currency"],
        source: {
          reference: source["reference"],
          actorId: actorId(source["actorId"]),
          correlationId: source["correlationId"],
          ...(typeof runId === "string" ? { runId } : {}),
        },
        entries,
        ...(typeof reverses === "string" ? { reverses } : {}),
      },
      one["transactionId"],
      utcTimestamp(one["postedAt"]),
    );
  } catch {
    return null;
  }
}

/** One ledger as the menu shows it. */
export interface LedgerView {
  readonly vendor: ApiVendor;
  readonly availableMicroUsd: number;
  readonly spentMicroUsd: number;
  readonly recent: readonly {
    readonly at: string;
    readonly kind: string;
    readonly amountMicroUsd: number;
    readonly reference: string;
  }[];
}

export function ledgerViews(
  transactions: readonly PostedTransaction[],
): LedgerView[] {
  return (["anthropic", "openai"] as const)
    .map((vendor) => {
      const company = ledgerCompany(vendor);
      const mine = transactions.filter((one) => one.companyId === company);
      const spent = balances(mine).get(
        accountKey({
          companyId: company,
          role: "provider_expense",
          currency: LEDGER_CURRENCY,
        }),
      );
      return {
        vendor,
        availableMicroUsd: availableOf(mine, vendor),
        spentMicroUsd: spent ? Number(spent.minorUnits) : 0,
        recent: mine.slice(-10).map((one) => ({
          at: one.postedAt,
          kind: one.kind,
          amountMicroUsd: Number(one.entries[0]?.amount.minorUnits ?? 0n),
          reference: one.source.reference,
        })),
      };
    })
    .filter((one) => one.recent.length > 0);
}
