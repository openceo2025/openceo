CREATE TABLE "activity_executions" (
	"activity_key" text PRIMARY KEY NOT NULL,
	"request_fingerprint" text NOT NULL,
	"company_id" text NOT NULL,
	"project_id" text NOT NULL,
	"run_id" text NOT NULL,
	"activity" text NOT NULL,
	"attempt" integer NOT NULL,
	"outcome" jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_executions_attempt_positive" CHECK ("activity_executions"."attempt" > 0),
	CONSTRAINT "activity_executions_key_nonempty" CHECK (length(trim("activity_executions"."activity_key")) > 0)
);
