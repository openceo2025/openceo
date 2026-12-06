CREATE TABLE "aggregate_streams" (
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "aggregate_streams_pkey" PRIMARY KEY("aggregate_type","aggregate_id"),
	CONSTRAINT "aggregate_streams_last_sequence_nonnegative" CHECK ("aggregate_streams"."last_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "consumer_cursors" (
	"consumer_id" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consumer_cursors_pkey" PRIMARY KEY("consumer_id","aggregate_type","aggregate_id"),
	CONSTRAINT "consumer_cursors_sequence_nonnegative" CHECK ("consumer_cursors"."sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "consumer_event_receipts" (
	"consumer_id" text NOT NULL,
	"event_id" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consumer_event_receipts_pkey" PRIMARY KEY("consumer_id","event_id"),
	CONSTRAINT "consumer_event_receipts_stream_sequence_unique" UNIQUE("consumer_id","aggregate_type","aggregate_id","sequence"),
	CONSTRAINT "consumer_event_receipts_sequence_positive" CHECK ("consumer_event_receipts"."sequence" > 0)
);
--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"company_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"sequence" integer,
	"event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_records_pkey" PRIMARY KEY("company_id","idempotency_key"),
	CONSTRAINT "idempotency_records_sequence_positive" CHECK ("idempotency_records"."sequence" is null or "idempotency_records"."sequence" > 0)
);
--> statement-breakpoint
CREATE TABLE "outbox_messages" (
	"event_id" text PRIMARY KEY NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"claim_token" text,
	"claim_expires_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_messages_attempt_count_nonnegative" CHECK ("outbox_messages"."attempt_count" >= 0),
	CONSTRAINT "outbox_messages_claim_fields_pair" CHECK (("outbox_messages"."claim_token" is null) = ("outbox_messages"."claim_expires_at" is null)),
	CONSTRAINT "outbox_messages_last_error_code_bounded" CHECK ("outbox_messages"."last_error_code" is null or length("outbox_messages"."last_error_code") <= 128)
);
--> statement-breakpoint
CREATE TABLE "runtime_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"schema_version" integer NOT NULL,
	"event_type" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"correlation_id" text NOT NULL,
	"causation_id" text NOT NULL,
	"trace_id" text NOT NULL,
	"source" text NOT NULL,
	"visibility" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runtime_events_aggregate_sequence_unique" UNIQUE("aggregate_type","aggregate_id","sequence"),
	CONSTRAINT "runtime_events_schema_version_positive" CHECK ("runtime_events"."schema_version" > 0),
	CONSTRAINT "runtime_events_sequence_positive" CHECK ("runtime_events"."sequence" > 0)
);
--> statement-breakpoint
ALTER TABLE "consumer_event_receipts" ADD CONSTRAINT "consumer_event_receipts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."runtime_events"("event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."runtime_events"("event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."runtime_events"("event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_messages_ready_idx" ON "outbox_messages" USING btree ("published_at","available_at","claim_expires_at");--> statement-breakpoint
CREATE INDEX "runtime_events_aggregate_sequence_idx" ON "runtime_events" USING btree ("aggregate_type","aggregate_id","sequence");