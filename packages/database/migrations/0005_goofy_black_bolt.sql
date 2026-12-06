CREATE TYPE "public"."agency_billing" AS ENUM('monthly', 'metered');--> statement-breakpoint
CREATE TYPE "public"."agency_state" AS ENUM('active', 'suspended', 'ended');--> statement-breakpoint
CREATE TABLE "agencies" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"provider" text NOT NULL,
	"plan" text NOT NULL,
	"label" text NOT NULL,
	"billing" "agency_billing" NOT NULL,
	"state" "agency_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agencies_company_id_id_unique" UNIQUE("company_id","id")
);
--> statement-breakpoint
ALTER TABLE "employments" DROP CONSTRAINT "employments_company_id_employee_id_unique";--> statement-breakpoint
ALTER TABLE "employments" ADD COLUMN "agency_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employments" ADD CONSTRAINT "employments_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "public"."agencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employments" ADD CONSTRAINT "employments_company_employee_agency_unique" UNIQUE("company_id","employee_id","agency_id");