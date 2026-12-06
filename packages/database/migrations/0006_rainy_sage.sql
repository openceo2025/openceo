CREATE TYPE "public"."ledger_account_role" AS ENUM('credits_available', 'credits_reserved', 'credits_pending', 'credits_withdrawable', 'platform_liability', 'provider_expense', 'platform_revenue', 'opening_balance');--> statement-breakpoint
CREATE TYPE "public"."ledger_entry_side" AS ENUM('debit', 'credit');--> statement-breakpoint
CREATE TYPE "public"."ledger_transaction_kind" AS ENUM('opening', 'top_up_pending', 'top_up_cleared', 'reserve', 'release', 'charge', 'earn', 'settle', 'reversal');--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"transaction_id" text NOT NULL,
	"position" integer NOT NULL,
	"company_id" text NOT NULL,
	"role" "ledger_account_role" NOT NULL,
	"currency" text NOT NULL,
	"side" "ledger_entry_side" NOT NULL,
	"amount_minor_units" numeric(38, 0) NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_pkey" PRIMARY KEY("transaction_id","position"),
	CONSTRAINT "ledger_entries_amount_positive" CHECK ("ledger_entries"."amount_minor_units" > 0),
	CONSTRAINT "ledger_entries_currency_iso" CHECK ("ledger_entries"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "ledger_entries_position_non_negative" CHECK ("ledger_entries"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"kind" "ledger_transaction_kind" NOT NULL,
	"currency" text NOT NULL,
	"reference" text NOT NULL,
	"actor_id" text NOT NULL,
	"correlation_id" text NOT NULL,
	"approval_id" text,
	"run_id" text,
	"reverses" text,
	"posted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_transactions_company_reference_unique" UNIQUE("company_id","reference"),
	CONSTRAINT "ledger_transactions_currency_iso" CHECK ("ledger_transactions"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "ledger_transactions_reversal_linked" CHECK (("ledger_transactions"."kind" = 'reversal') = ("ledger_transactions"."reverses" IS NOT NULL)),
	CONSTRAINT "ledger_transactions_reverses_other" CHECK ("ledger_transactions"."reverses" IS NULL OR "ledger_transactions"."reverses" <> "ledger_transactions"."id")
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_fkey" FOREIGN KEY ("reverses") REFERENCES "public"."ledger_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("company_id","role","currency");--> statement-breakpoint
CREATE INDEX "ledger_transactions_company_posted_at_idx" ON "ledger_transactions" USING btree ("company_id","posted_at");
--> statement-breakpoint
-- The rules above are the shape of the ledger. These are its arithmetic.
--
-- A transaction that does not balance is not a slightly wrong transaction; it
-- is value appearing from nowhere, and once one row is wrong no row can be
-- trusted. The check is deferred to commit because the rows of one transaction
-- necessarily arrive one at a time, and it is a CONSTRAINT TRIGGER so that it
-- cannot be skipped by any writer, including a future one nobody has written
-- yet (INV-011).
CREATE OR REPLACE FUNCTION ledger_transaction_balances() RETURNS TRIGGER AS $$
DECLARE
  debits numeric(38, 0);
  credits numeric(38, 0);
  currencies integer;
  txn_currency text;
BEGIN
  SELECT
    COALESCE(SUM(amount_minor_units) FILTER (WHERE side = 'debit'), 0),
    COALESCE(SUM(amount_minor_units) FILTER (WHERE side = 'credit'), 0),
    COUNT(DISTINCT currency)
  INTO debits, credits, currencies
  FROM ledger_entries
  WHERE transaction_id = NEW.transaction_id;

  IF debits <> credits THEN
    RAISE EXCEPTION 'ledger transaction % does not balance: debits %, credits %',
      NEW.transaction_id, debits, credits
      USING ERRCODE = 'check_violation';
  END IF;

  IF debits = 0 THEN
    RAISE EXCEPTION 'ledger transaction % has no entries', NEW.transaction_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF currencies <> 1 THEN
    RAISE EXCEPTION 'ledger transaction % mixes currencies', NEW.transaction_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT currency INTO txn_currency
  FROM ledger_transactions
  WHERE id = NEW.transaction_id;

  IF EXISTS (
    SELECT 1 FROM ledger_entries
    WHERE transaction_id = NEW.transaction_id AND currency <> txn_currency
  ) THEN
    RAISE EXCEPTION 'ledger transaction % has an entry in another currency',
      NEW.transaction_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balance_check
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_transaction_balances();
--> statement-breakpoint
-- Append-only, enforced rather than agreed.
--
-- A ledger you can edit records the last opinion about what happened, not what
-- happened. Correction is a second, linked transaction; there is no path here
-- that changes or removes a posted row.
CREATE OR REPLACE FUNCTION ledger_is_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'the ledger is append-only: correct % with a reversing transaction', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ledger_transactions_append_only
  BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_is_append_only();
