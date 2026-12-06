import assert from "node:assert/strict";
import { test } from "node:test";

import {
  charge,
  companyId as toCompanyId,
  money,
  openingBalance,
  release,
  reserve,
  topUpCleared,
  topUpPending,
} from "@openceo/domain";
import type { DraftTransaction } from "@openceo/domain";

import {
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
} from "./authorization.ts";
import type { Principal } from "./authorization.ts";
import { InMemoryLedgerStore } from "./ledger-memory.ts";
import { LEDGER_CAPABILITY, LedgerService } from "./ledger-service.ts";

/**
 * Posting, with everything the domain cannot decide alone.
 *
 * Authorization, idempotency, and whether the company can afford it. The
 * arithmetic is proved in `packages/domain/src/ledger/ledger-properties.test.ts`
 * and is not re-proved here; what these fix is that the service refuses the
 * right things and never writes when it refuses.
 */

const COMPANY = "company_demo_01";
const CURRENCY = "JPY";
const OWNER: Principal = { actorId: "user_demo_0001", actorKind: "human" };
const OUTSIDER: Principal = { actorId: "user_other_01", actorKind: "human" };

function service(options: { capabilities?: readonly string[] } = {}) {
  const store = new InMemoryLedgerStore();
  const authorization = createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: COMPANY,
      actorId: OWNER.actorId,
      role: "owner",
      capabilities: (options.capabilities ?? CAPABILITIES) as never,
    }),
  ]);
  let counter = 0;
  const ledger = new LedgerService({
    store,
    authorization,
    clock: { nowUtc: () => "2026-08-25T00:00:00.000Z" },
    identifiers: {
      next: () => {
        counter += 1;
        return `txn_${String(counter).padStart(6, "0")}`;
      },
    },
  });
  return { ledger, store };
}

const yen = (amount: number) => money(BigInt(amount), CURRENCY);

function source(reference: string) {
  return {
    reference,
    actorId: OWNER.actorId as never,
    correlationId: "corr_demo_0001",
  };
}

const opening = (amount: number, reference = "open"): DraftTransaction =>
  openingBalance({
    companyId: toCompanyId(COMPANY),
    amount: yen(amount),
    source: source(reference),
  });

test("a member with the capability may post", async () => {
  const { ledger, store } = service();
  const result = await ledger.post(OWNER, opening(1_000));
  assert.equal(result.kind, "posted");
  assert.equal(store.all.length, 1);
});

test("a member without the capability may not, and nothing is written", async () => {
  // Refusing after writing would leave rows a reader has to filter before
  // they can add anything up.
  const { ledger, store } = service({
    capabilities: CAPABILITIES.filter((one) => one !== LEDGER_CAPABILITY),
  });
  const result = await ledger.post(OWNER, opening(1_000));
  assert.deepEqual(result, { kind: "refused", reason: "NOT_AUTHORIZED" });
  assert.equal(store.all.length, 0);
});

test("somebody from another company may not post to this one", async () => {
  const { ledger, store } = service();
  const result = await ledger.post(OUTSIDER, opening(1_000));
  assert.deepEqual(result, { kind: "refused", reason: "NOT_AUTHORIZED" });
  assert.equal(store.all.length, 0);
});

test("a refusal does not say which check failed", async () => {
  // A caller who can tell "no such company" from "not your company" can map
  // the tenant list by asking (INV-019).
  const { ledger } = service();
  const missingCapability = service({ capabilities: [] });
  const first = await ledger.post(OUTSIDER, opening(1));
  const second = await missingCapability.ledger.post(OWNER, opening(1));
  assert.deepEqual(first, second);
});

test("the same reference posts at most once", async () => {
  const { ledger, store } = service();
  const first = await ledger.post(OWNER, opening(1_000, "top-up-abc"));
  const second = await ledger.post(OWNER, opening(1_000, "top-up-abc"));

  assert.equal(first.kind, "posted");
  assert.equal(second.kind, "duplicate");
  assert.equal(store.all.length, 1, "the money did not arrive twice");
  if (first.kind !== "posted" || second.kind !== "duplicate") return;
  assert.equal(
    second.transaction.transactionId,
    first.transaction.transactionId,
  );
});

test("concurrent duplicates post at most once", async () => {
  // Two requests racing both see "not there yet". Only the store decides.
  const { ledger, store } = service();
  const results = await Promise.all([
    ledger.post(OWNER, opening(1_000, "race")),
    ledger.post(OWNER, opening(1_000, "race")),
    ledger.post(OWNER, opening(1_000, "race")),
  ]);

  assert.equal(store.all.length, 1);
  assert.equal(results.filter((one) => one.kind === "posted").length, 1);
  assert.equal(results.filter((one) => one.kind === "duplicate").length, 2);
});

test("a company cannot spend what it does not have", async () => {
  const { ledger, store } = service();
  await ledger.post(OWNER, opening(100));
  const refused = await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(101),
      source: source("too-much"),
    }),
  );

  assert.deepEqual(refused, { kind: "refused", reason: "INSUFFICIENT_FUNDS" });
  assert.equal(store.all.length, 1, "the refusal wrote nothing");
});

test("a charge cannot exceed what was reserved", async () => {
  // The approval already moved that much aside; charging past it would spend
  // under a permission nobody gave (INV-010).
  const { ledger } = service();
  await ledger.post(OWNER, opening(1_000));
  await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(300),
      source: source("reserve"),
    }),
  );
  const refused = await ledger.post(
    OWNER,
    charge({
      companyId: toCompanyId(COMPANY),
      amount: yen(301),
      source: source("charge"),
    }),
  );
  assert.deepEqual(refused, { kind: "refused", reason: "INSUFFICIENT_FUNDS" });
});

test("pending money is not spendable until it clears", async () => {
  const { ledger } = service();
  await ledger.post(
    OWNER,
    topUpPending({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("top-up"),
    }),
  );

  const tooEarly = await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("early"),
    }),
  );
  assert.deepEqual(tooEarly, { kind: "refused", reason: "INSUFFICIENT_FUNDS" });

  await ledger.post(
    OWNER,
    topUpCleared({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("clear"),
    }),
  );
  const now = await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("now"),
    }),
  );
  assert.equal(now.kind, "posted");
});

test("the four balances are reported apart", async () => {
  const { ledger } = service();
  await ledger.post(OWNER, opening(1_000));
  await ledger.post(
    OWNER,
    topUpPending({
      companyId: toCompanyId(COMPANY),
      amount: yen(200),
      source: source("pending"),
    }),
  );
  await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(300),
      source: source("reserve"),
    }),
  );

  const shown = await ledger.balances(OWNER, COMPANY, CURRENCY);
  assert.ok(shown);
  assert.equal(shown.available.minorUnits, 700n);
  assert.equal(shown.reserved.minorUnits, 300n);
  assert.equal(shown.pending.minorUnits, 200n);
  assert.equal(shown.withdrawable.minorUnits, 0n);
});

test("balances are refused to somebody who may not see them", async () => {
  const { ledger } = service();
  await ledger.post(OWNER, opening(1_000));
  assert.equal(await ledger.balances(OUTSIDER, COMPANY, CURRENCY), null);
});

test("a correction is a linked reversal, and the original stays", async () => {
  const { ledger, store } = service();
  await ledger.post(OWNER, opening(1_000));
  const wrong = await ledger.post(
    OWNER,
    charge({
      companyId: toCompanyId(COMPANY),
      amount: yen(50),
      source: source("oops"),
    }),
  );
  // The charge above overdraws reserved, so it is refused — which is itself
  // the point. Reserve first, then charge, then correct.
  assert.deepEqual(wrong, { kind: "refused", reason: "INSUFFICIENT_FUNDS" });

  await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(50),
      source: source("reserve"),
    }),
  );
  const charged = await ledger.post(
    OWNER,
    charge({
      companyId: toCompanyId(COMPANY),
      amount: yen(50),
      source: source("charge"),
    }),
  );
  assert.equal(charged.kind, "posted");
  if (charged.kind !== "posted") return;

  const before = await ledger.balances(OWNER, COMPANY, CURRENCY);
  const undone = await ledger.reverse(
    OWNER,
    COMPANY,
    charged.transaction.transactionId,
    "undo-charge",
    "corr_demo_0002",
  );
  assert.equal(undone.kind, "posted");
  if (undone.kind !== "posted") return;

  assert.equal(undone.transaction.kind, "reversal");
  assert.equal(
    undone.transaction.reverses,
    charged.transaction.transactionId,
    "the correction names what it corrects",
  );
  assert.ok(
    store.all.some(
      (one) => one.transactionId === charged.transaction.transactionId,
    ),
    "the original is still on the record",
  );

  const after = await ledger.balances(OWNER, COMPANY, CURRENCY);
  assert.ok(before && after);
  assert.equal(after.reserved.minorUnits, before.reserved.minorUnits + 50n);
});

test("a transaction is reversed once", async () => {
  const { ledger } = service();
  await ledger.post(OWNER, opening(1_000));
  const posted = await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(100),
      source: source("reserve"),
    }),
  );
  assert.equal(posted.kind, "posted");
  if (posted.kind !== "posted") return;

  const first = await ledger.reverse(
    OWNER,
    COMPANY,
    posted.transaction.transactionId,
    "undo-1",
    "corr_a",
  );
  assert.equal(first.kind, "posted");

  const second = await ledger.reverse(
    OWNER,
    COMPANY,
    posted.transaction.transactionId,
    "undo-2",
    "corr_b",
  );
  assert.deepEqual(second, { kind: "refused", reason: "ALREADY_REVERSED" });
});

test("reversing something that is not there is refused, not invented", async () => {
  const { ledger } = service();
  const result = await ledger.reverse(
    OWNER,
    COMPANY,
    "txn_999999",
    "undo",
    "corr_a",
  );
  assert.deepEqual(result, { kind: "refused", reason: "TRANSACTION_UNKNOWN" });
});

test("a reversal may pass through a position the company could not reach forwards", async () => {
  // Undoing a top-up leaves less money than the company started with, which
  // going forwards would be an overdraw. Refusing the correction would leave
  // the mistake in place, which is worse.
  const { ledger } = service();
  const topUp = await ledger.post(
    OWNER,
    topUpPending({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("top-up"),
    }),
  );
  assert.equal(topUp.kind, "posted");
  if (topUp.kind !== "posted") return;

  await ledger.post(
    OWNER,
    topUpCleared({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("clear"),
    }),
  );
  await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(500),
      source: source("reserve"),
    }),
  );

  const undone = await ledger.reverse(
    OWNER,
    COMPANY,
    topUp.transaction.transactionId,
    "undo-top-up",
    "corr_a",
  );
  assert.equal(undone.kind, "posted", "a chargeback can always be recorded");

  const shown = await ledger.balances(OWNER, COMPANY, CURRENCY);
  assert.ok(shown);
  assert.equal(
    shown.pending.minorUnits,
    -500n,
    "the hole is visible rather than hidden",
  );
});

test("an invalid draft is refused before anything is read", async () => {
  const { ledger, store } = service();
  const lopsided: DraftTransaction = {
    ...opening(100),
    entries: [
      {
        account: {
          companyId: toCompanyId(COMPANY),
          role: "credits_available",
          currency: CURRENCY,
        },
        side: "debit",
        amount: yen(100),
        reason: "opening_balance",
      },
    ],
  };
  assert.deepEqual(await ledger.post(OWNER, lopsided), {
    kind: "refused",
    reason: "TRANSACTION_INVALID",
  });
  assert.equal(store.all.length, 0);
});

test("releasing a reservation makes the money available again", async () => {
  const { ledger } = service();
  await ledger.post(OWNER, opening(1_000));
  await ledger.post(
    OWNER,
    reserve({
      companyId: toCompanyId(COMPANY),
      amount: yen(400),
      source: source("reserve"),
    }),
  );
  await ledger.post(
    OWNER,
    release({
      companyId: toCompanyId(COMPANY),
      amount: yen(400),
      source: source("release"),
    }),
  );

  const shown = await ledger.balances(OWNER, COMPANY, CURRENCY);
  assert.ok(shown);
  assert.equal(shown.available.minorUnits, 1_000n);
  assert.equal(shown.reserved.minorUnits, 0n);
});
