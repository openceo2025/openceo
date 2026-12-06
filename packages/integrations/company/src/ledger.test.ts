import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  availableOf,
  budgetSetting,
  budgetsFrom,
  fromWire,
  ledgerViews,
  runSpend,
  toWire,
} from "./ledger.ts";
import { MemoryRecords } from "./records.ts";
import { CompanyStore } from "./store.ts";

const at = (minute: number) =>
  `2026-10-10T00:${String(minute).padStart(2, "0")}:00.000Z`;

test("the first setting opens the ledger; later ones top up or record a spend outside", async () => {
  const clock = {
    minute: 0,
    turn(to: number): string {
      this.minute = to;
      return at(to);
    },
  };
  const records = new MemoryRecords(() => new Date(at(clock.minute)));
  await records.post(
    budgetSetting(await records.ledger(), "anthropic", 10_000_000, at(0)),
  );
  assert.equal(availableOf(await records.ledger(), "anthropic"), 10_000_000);

  clock.turn(1);
  await records.post(runSpend("anthropic", 250_000, "run-1"));
  assert.equal(availableOf(await records.ledger(), "anthropic"), 9_750_000);

  const at2 = clock.turn(2);
  await records.post(
    budgetSetting(await records.ledger(), "anthropic", 15_000_000, at2),
  );
  assert.equal(availableOf(await records.ledger(), "anthropic"), 15_000_000);

  const at3 = clock.turn(3);
  await records.post(
    budgetSetting(await records.ledger(), "anthropic", 4_000_000, at3),
  );
  assert.equal(availableOf(await records.ledger(), "anthropic"), 4_000_000);
  const kinds = (await records.ledger()).map((one) => one.kind);
  assert.deepEqual(kinds, [
    "opening",
    "reserve",
    "charge",
    "top_up_pending",
    "top_up_cleared",
    "reserve",
    "charge",
  ]);
  // The strip counts what runs spent after the last setting only.
  const [budget] = budgetsFrom(await records.ledger());
  assert.equal(budget?.budgetMicroUsd, 4_000_000);
  assert.equal(budget?.spentMicroUsd, 0);
  const [view] = ledgerViews(await records.ledger());
  assert.equal(view?.vendor, "anthropic");
  assert.equal(view?.spentMicroUsd, 250_000 + 11_000_000);
});

test("a run's cost is posted once, however often the run is followed", async () => {
  const records = new MemoryRecords(() => new Date(at(0)));
  await records.post(budgetSetting([], "anthropic", 1_000_000, at(0)));
  await records.post(runSpend("anthropic", 100_000, "run-1"));
  await records.post(runSpend("anthropic", 100_000, "run-1"));
  assert.equal(availableOf(await records.ledger(), "anthropic"), 900_000);
  assert.equal((await records.ledger()).length, 3);
});

test("the ledger survives a restart, and a line that does not balance is refused", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-ledger-"));
  try {
    const store = new CompanyStore(root, "default", () => new Date(at(0)));
    await store.post(budgetSetting([], "openai", 2_000_000, at(0)));
    await store.post(runSpend("openai", 500_000, "run-9"));
    const again = new CompanyStore(root, "default", () => new Date(at(5)));
    assert.equal(availableOf(await again.ledger(), "openai"), 1_500_000);
    await again.post(runSpend("openai", 500_000, "run-9"));
    assert.equal((await again.ledger()).length, 3);

    const text = await readFile(join(again.root, "ledger.jsonl"), "utf8");
    const first = JSON.parse(text.split("\n")[0] ?? "{}") as {
      entries: { amount: unknown }[];
    };
    // Tampered: one side no longer matches the other.
    const tampered = toWire((await again.ledger())[0]!);
    const entries = tampered["entries"] as { amount: { minorUnits: string } }[];
    entries[0]!.amount = { ...entries[0]!.amount, minorUnits: "1" };
    assert.equal(fromWire(tampered), null);
    assert.ok(first.entries.length >= 2);
    await writeFile(
      join(again.root, "ledger.jsonl"),
      `${text}${JSON.stringify(tampered)}\n{torn`,
      "utf8",
    );
    assert.equal((await again.ledger()).length, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
