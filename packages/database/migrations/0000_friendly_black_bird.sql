CREATE TYPE "public"."company_state" AS ENUM('active', 'suspended', 'closed');--> statement-breakpoint
CREATE TYPE "public"."employee_profile_state" AS ENUM('draft', 'available', 'retired');--> statement-breakpoint
CREATE TYPE "public"."employment_state" AS ENUM('offered', 'active', 'suspended', 'ended');--> statement-breakpoint
CREATE TYPE "public"."project_state" AS ENUM('draft', 'active', 'paused', 'archived');--> statement-breakpoint
CREATE TYPE "public"."run_state" AS ENUM('queued', 'provisioning', 'active', 'awaiting_approval', 'verifying', 'completed', 'failed', 'cancelled', 'timed_out');--> statement-breakpoint
CREATE TYPE "public"."work_item_state" AS ENUM('draft', 'ready', 'running', 'waiting_approval', 'verifying', 'blocked', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "companies" (
	"id" text PRIMARY KEY NOT NULL,
	"state" "company_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"state" "employee_profile_state" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employments" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"employee_id" text NOT NULL,
	"state" "employment_state" DEFAULT 'offered' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employments_company_id_employee_id_unique" UNIQUE("company_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "membership_capabilities" (
	"company_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"capability" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_capabilities_pkey" PRIMARY KEY("company_id","actor_id","capability"),
	CONSTRAINT "membership_capabilities_nonempty" CHECK (length(trim("membership_capabilities"."capability")) > 0)
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"company_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_pkey" PRIMARY KEY("company_id","actor_id")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"state" "project_state" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_company_id_id_unique" UNIQUE("company_id","id")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"project_id" text NOT NULL,
	"work_item_id" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"state" "run_state" DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runs_work_item_attempt_unique" UNIQUE("work_item_id","attempt"),
	CONSTRAINT "runs_attempt_positive" CHECK ("runs"."attempt" > 0)
);
--> statement-breakpoint
CREATE TABLE "work_items" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"project_id" text NOT NULL,
	"state" "work_item_state" DEFAULT 'draft' NOT NULL,
	"current_run_id" text,
	"start_idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_items_company_project_id_unique" UNIQUE("company_id","project_id","id"),
	CONSTRAINT "work_items_run_fields_pair" CHECK (("work_items"."current_run_id" is null) = ("work_items"."start_idempotency_key" is null))
);
--> statement-breakpoint
ALTER TABLE "employments" ADD CONSTRAINT "employments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employments" ADD CONSTRAINT "employments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employee_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_capabilities" ADD CONSTRAINT "membership_capabilities_membership_fkey" FOREIGN KEY ("company_id","actor_id") REFERENCES "public"."memberships"("company_id","actor_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_company_project_work_item_fkey" FOREIGN KEY ("company_id","project_id","work_item_id") REFERENCES "public"."work_items"("company_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_items" ADD CONSTRAINT "work_items_company_project_fkey" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;