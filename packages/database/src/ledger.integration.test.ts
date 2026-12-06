import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import {
  actorId,
  companyBalances,
  companyId,
  money,
  postTransaction,
  reverseTransaction,
  utcTimestamp,
} from "@openceo/domain";
import type { DraftTransaction, PostedTransaction } from "@openceo/domain";
import { charge, openingBalance, reserve } from "@openceo/domain";

import {
  LOCAL_DATABASE_OPTIONS,
  companies,
  createLedgerRepository,
  ledgerEntries,
  ledgerTransactions,
  openDatabase,
} from "./index.ts";

/**
 * The ledger, against a real PostgreSQL.
 *
 * What is proved here cannot be proved anywhere else: that the constraints are
 * real. The domain refuses an unbalanced transaction, and so does this
 * database — separately, so a future writer that bypasses the service still
 * cannot leave the books wrong (INV-011). The immutability and the duplicate
 * reference are the same kind of claim: they are properties of the schema, not
 * habits of a caller.
 *
 * Off by default. The normal test path runs with no network and no database
 * (INV-018); this one is opted into.
 */

const enabled = process.env["OPENCEO_DATABASE_INTEGRATION"] === "1";
const COMPANY = companyId("company_led_db01");
const ACTOR = actorId("actor_led_db0001");
const JPY = "JPY";

const yen = (amount: number) => money(BigInt(amount), JPY);

function source(reference: string) {
  return { reference, actorId: ACTOR, correlationId: "corr_led_db01" };
}

let counter = 0;
function post(draft: DraftTransaction): PostedTransaction {
  counter += 1;
  return postTransaction(
    draft,
    `txn_led_${String(counter).padStart(6, "0")}`,
    utcTimestamp(
      new Date(
        Date.parse("2026-08-25T00:00:00.000Z") + counter * 1000,
      ).toISOString(),
    ),
  );
}

test(
  "LED-001 PostgreSQL keeps the ledger balanced, append-only, and posted once",
  {
    skip: enabled
      ? false
      : "set OPENCEO_DATABASE_INTEGRATION=1 to run PostgreSQL tests",
    concurrency: false,
  },
  async () => {
    const handle = openDatabase(
      process.env["DATABASE_URL"] ?? LOCAL_DATABASE_OPTIONS,
    );
    const migrationsFolder = fileURLToPath(
      new URL("../migrations", import.meta.url),
    );
    try {
      await migrate(handle.db, { migrationsFolder });
      const ledger = createLedgerRepository(handle.db);

      // A fresh company, so a rerun starts from a known position. The entries
      // are removed first because the foreign key points that way.
      await handle.db
        .delete(ledgerEntries)
        .where(eq(ledgerEntries.companyId, COMPANY));
      await handle.db
        .delete(ledgerTransactions)
        .where(eq(ledgerTransactions.companyId, COMPANY));
      await handle.db
        .insert(companies)
        .values({ id: COMPANY })
        .onConflictDoNothing();

      // ---------------------------------------------------------- appending
      const opened = post(
        openingBalance({
          companyId: COMPANY,
          amount: yen(1_000),
          source: source("led-open"),
        }),
      );
      assert.deepEqual(await ledger.append(opened), { kind: "appended" });

      const reserved = post(
        reserve({
          companyId: COMPANY,
          amount: yen(300),
          source: source("led-reserve"),
        }),
      );
      assert.deepEqual(await ledger.append(reserved), { kind: "appended" });

      // ------------------------------------------------ read back, exactly
      const history = await ledger.history(COMPANY, JPY);
      assert.equal(history.length, 2);
      const shown = companyBalances(history, COMPANY, JPY);
      assert.equal(shown.available.minorUnits, 700n);
      assert.equal(shown.reserved.minorUnits, 300n);

      // ---------------------------------------------- one reference, once
      const again = post(
        openingBalance({
          companyId: COMPANY,
          amount: yen(1_000),
          source: source("led-open"),
        }),
      );
      const duplicate = await ledger.append(again);
      assert.equal(duplicate.kind, "duplicate");
      if (duplicate.kind !== "duplicate") return;
      assert.equal(duplicate.existing.transactionId, opened.transactionId);
      assert.equal((await ledger.history(COMPANY, JPY)).length, 2);

      // --------------------------------- concurrent duplicates post once
      const racers = [1, 2, 3].map(() =>
        post(
          charge({
            companyId: COMPANY,
            amount: yen(50),
            source: source("led-race"),
          }),
        ),
      );
      const raced = await Promise.all(
        racers.map((one) =>
          ledger.append(one).catch((thrown: unknown) => ({
            kind: "threw" as const,
            thrown,
          })),
        ),
      );
      assert.equal(
        raced.filter((one) => one.kind === "appended").length,
        1,
        "exactly one writer wins the reference",
      );
      assert.equal(
        raced.filter((one) => one.kind === "threw").length,
        0,
        "the losers are told it is a duplicate, not handed an error",
      );

      // ---------------------------------- the database checks the balance
      const lopsided = post(
        reserve({
          companyId: COMPANY,
          amount: yen(10),
          source: source("led-lopsided"),
        }),
      );
      await assert.rejects(
        handle.db.transaction(async (tx) => {
          await tx.insert(ledgerTransactions).values({
            id: lopsided.transactionId,
            companyId: COMPANY,
            kind: "reserve",
            currency: JPY,
            reference: "led-lopsided",
            actorId: ACTOR,
            correlationId: "corr_led_db01",
            postedAt: lopsided.postedAt,
          });
          await tx.insert(ledgerEntries).values({
            transactionId: lopsided.transactionId,
            position: 0,
            companyId: COMPANY,
            role: "credits_reserved",
            currency: JPY,
            side: "debit",
            amountMinorUnits: "10",
            reason: "approval_reserved",
          });
        }),
        "one side alone must not commit",
      );

      // ------------------------------------ and refuses a mixed currency
      const mixed = post(
        reserve({
          companyId: COMPANY,
          amount: yen(10),
          source: source("led-mixed"),
        }),
      );
      await assert.rejects(
        handle.db.transaction(async (tx) => {
          await tx.insert(ledgerTransactions).values({
            id: mixed.transactionId,
            companyId: COMPANY,
            kind: "reserve",
            currency: JPY,
            reference: "led-mixed",
            actorId: ACTOR,
            correlationId: "corr_led_db01",
            postedAt: mixed.postedAt,
          });
          await tx.insert(ledgerEntries).values([
            {
              transactionId: mixed.transactionId,
              position: 0,
              companyId: COMPANY,
              role: "credits_reserved",
              currency: JPY,
              side: "debit",
              amountMinorUnits: "10",
              reason: "approval_reserved",
            },
            {
              transactionId: mixed.transactionId,
              position: 1,
              companyId: COMPANY,
              role: "credits_available",
              currency: "USD",
              side: "credit",
              amountMinorUnits: "10",
              reason: "approval_reserved",
            },
          ]);
        }),
        "a transaction may not mix currencies",
      );

      // ---------------------------------------------------- append-only
      await assert.rejects(
        handle.db
          .update(ledgerTransactions)
          .set({ reference: "rewritten" })
          .where(eq(ledgerTransactions.id, opened.transactionId)),
        "a posted transaction cannot be edited",
      );
      await assert.rejects(
        handle.db
          .delete(ledgerTransactions)
          .where(eq(ledgerTransactions.id, opened.transactionId)),
        "a posted transaction cannot be deleted",
      );
      await assert.rejects(
        handle.db
          .update(ledgerEntries)
          .set({ amountMinorUnits: "999999" })
          .where(eq(ledgerEntries.transactionId, opened.transactionId)),
        "an entry cannot be edited",
      );

      // ------------------------------------------- correction is a link
      const undone = post(reverseTransaction(reserved, source("led-undo")));
      assert.deepEqual(await ledger.append(undone), { kind: "appended" });

      const linked = await ledger.reversalOf(COMPANY, reserved.transactionId);
      assert.ok(linked);
      assert.equal(linked.transactionId, undone.transactionId);
      assert.equal(linked.kind, "reversal");

      const after = companyBalances(
        await ledger.history(COMPANY, JPY),
        COMPANY,
        JPY,
      );
      assert.equal(
        after.reserved.minorUnits,
        -50n,
        "the reservation is undone; the raced charge against it remains",
      );

      // A large amount survives the round trip. `numeric` read as a JavaScript
      // number would round this and the books would silently disagree.
      const large = post(
        openingBalance({
          companyId: COMPANY,
          amount: money(9_007_199_254_740_993n, JPY),
          source: source("led-large"),
        }),
      );
      await ledger.append(large);
      const readBack = await ledger.find(COMPANY, large.transactionId);
      assert.equal(
        readBack?.entries[0]?.amount.minorUnits,
        9_007_199_254_740_993n,
      );
    } finally {
      await handle.close();
    }
  },
);
