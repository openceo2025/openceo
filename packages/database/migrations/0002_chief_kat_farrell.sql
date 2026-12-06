CREATE TYPE "public"."approval_audit_action" AS ENUM('requested', 'approved', 'rejected', 'expired', 'revoked', 'consumed', 'duplicate', 'fingerprint_mismatch', 'unauthorized');--> statement-breakpoint
CREATE TYPE "public"."approval_state" AS ENUM('requested', 'approved', 'consumed', 'rejected', 'expired', 'revoked');--> statement-breakpoint
CREATE TABLE "approval_audits" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"approval_id" text NOT NULL,
	"action" "approval_audit_action" NOT NULL,
	"actor_id" text,
	"plan_fingerprint" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"project_id" text NOT NULL,
	"run_id" text NOT NULL,
	"operation" text NOT NULL,
	"target" text NOT NULL,
	"arguments_fingerprint" text NOT NULL,
	"artifact_digest" text,
	"maximum_cost_minor_units" text,
	"maximum_cost_currency" text,
	"expires_at" timestamp with time zone NOT NULL,
	"plan_fingerprint" text NOT NULL,
	"requester_id" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"state" "approval_state" DEFAULT 'requested' NOT NULL,
	"approver_id" text,
	"resolved_at" timestamp with time zone,
	"consumed_by" text,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "approval_requests_cost_fields_pair" CHECK (("approval_requests"."maximum_cost_minor_units" is null) = ("approval_requests"."maximum_cost_currency" is null)),
	CONSTRAINT "approval_requests_cost_nonnegative" CHECK ("approval_requests"."maximum_cost_minor_units" is null or "approval_requests"."maximum_cost_minor_units" ~ '^(0|[1-9][0-9]*)$'),
	CONSTRAINT "approval_requests_operation_nonempty" CHECK (length(trim("approval_requests"."operation")) > 0),
	CONSTRAINT "approval_requests_target_nonempty" CHECK (length(trim("approval_requests"."target")) > 0)
);
--> statement-breakpoint
ALTER TABLE "approval_audits" ADD CONSTRAINT "approval_audits_approval_fkey" FOREIGN KEY ("company_id","approval_id") REFERENCES "public"."approval_requests"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_company_project_fkey" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_audits_scope_idx" ON "approval_audits" USING btree ("company_id","approval_id","occurred_at");