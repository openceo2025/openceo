import { DomainError } from "../errors.ts";
import type { CompanyId } from "../values/identifier.ts";

/**
 * The chart of accounts.
 *
 * Small on purpose. Every role here answers a question somebody actually asks
 * — how much can I spend, how much is already promised, how much has this cost
 * me — and nothing here answers a question about prices, tax, or revenue
 * recognition, which are decisions this milestone does not make (LED-001
 * non-goals).
 *
 * A role is not an account. An account is a role held by one company in one
 * currency, and it is the pair that a balance is derived for: adding two
 * amounts in different currencies is the mistake this design exists to make
 * impossible (INV-011).
 */

/**
 * Which side of a transaction increases a role.
 *
 * The vocabulary is deliberately the accounting one rather than an invented
 * one. "Debit increases an asset" is a fact anybody auditing this will already
 * know, and a private word for it would only mean they have to learn ours
 * before they can check the arithmetic.
 */
export const ACCOUNT_KINDS = [
  "asset",
  "liability",
  "equity",
  "revenue",
  "expense",
] as const;

export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/**
 * The roles a company's money can be in.
 *
 * `credits_available` is what may be spent right now. `credits_reserved` is
 * what an approval has already promised to a run that has not finished — the
 * player granted it, so it is no longer available, but nobody has been charged
 * either. `credits_pending` is money that has arrived and is not yet usable, a
 * top-up that has not cleared. Keeping the three apart is the point: a single
 * "balance" that quietly includes reserved money is how a company approves the
 * same thousand credits twice.
 */
export const ACCOUNT_ROLES = [
  /** Spendable now. */
  "credits_available",
  /** Promised to an approval that has not been consumed or released. */
  "credits_reserved",
  /** Arrived, not yet usable. */
  "credits_pending",
  /** What the company may withdraw, which is never all of its assets. */
  "credits_withdrawable",
  /** Owed to the company by the platform. The other side of a top-up. */
  "platform_liability",
  /** Paid to providers: model usage, sandboxes, storage. */
  "provider_expense",
  /** Earned by the company from the platform. */
  "platform_revenue",
  /** Where a company's opening position comes from, and nothing else. */
  "opening_balance",
] as const;

export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/** Which kind each role is, and therefore which side increases it. */
export const ROLE_KINDS: Readonly<Record<AccountRole, AccountKind>> =
  Object.freeze({
    credits_available: "asset",
    credits_reserved: "asset",
    credits_pending: "asset",
    credits_withdrawable: "asset",
    platform_liability: "liability",
    provider_expense: "expense",
    platform_revenue: "revenue",
    opening_balance: "equity",
  });

export type EntrySide = "debit" | "credit";

/**
 * Which side increases a kind.
 *
 * Assets and expenses grow on the debit side; liabilities, equity, and revenue
 * grow on the credit side. This is the whole of the sign convention, written
 * once, so nothing else in the ledger has to remember it.
 */
export function increasingSide(kind: AccountKind): EntrySide {
  return kind === "asset" || kind === "expense" ? "debit" : "credit";
}

/**
 * One account: a role, held by one company, in one currency.
 *
 * The identity is the triple. There is no account identifier to mistype and no
 * account table to get out of step with this list — an account exists because
 * a company, a role, and a currency exist together.
 */
export interface AccountRef {
  readonly companyId: CompanyId;
  readonly role: AccountRole;
  readonly currency: string;
}

const ROLES: ReadonlySet<string> = new Set(ACCOUNT_ROLES);

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === "string" && ROLES.has(value);
}

export function accountRole(value: unknown): AccountRole {
  if (!isAccountRole(value)) {
    // The value is not repeated. An unknown role is a programming mistake,
    // and echoing input into an error is how untrusted text reaches a log.
    throw new DomainError(
      "LEDGER_ACCOUNT_ROLE_UNKNOWN",
      "That is not a role in the chart of accounts.",
    );
  }
  return value;
}

/** A stable key for an account, for grouping and for storage. */
export function accountKey(account: AccountRef): string {
  return `${account.companyId}/${account.role}/${account.currency}`;
}
