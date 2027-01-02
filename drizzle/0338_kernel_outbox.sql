CREATE TABLE "kernel_outbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kernel_outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "kernel_outbox_status_chk" CHECK ("kernel_outbox"."status" IN ('pending', 'done', 'dead'))
);
--> statement-breakpoint
CREATE TABLE "kernel_outbox_deliveries" (
	"outbox_id" bigint NOT NULL,
	"handler" text NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kernel_outbox_deliveries_outbox_id_handler_pk" PRIMARY KEY("outbox_id","handler")
);
--> statement-breakpoint
ALTER TABLE "kernel_outbox" ADD CONSTRAINT "kernel_outbox_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_outbox_deliveries" ADD CONSTRAINT "kernel_outbox_deliveries_outbox_id_kernel_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."kernel_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kernel_outbox_due_idx" ON "kernel_outbox" USING btree ("next_attempt_at","id") WHERE "kernel_outbox"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "kernel_outbox_company_due_idx" ON "kernel_outbox" USING btree ("company_id","id") WHERE "kernel_outbox"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "kernel_outbox_dead_idx" ON "kernel_outbox" USING btree ("company_id","id" DESC NULLS LAST) WHERE "kernel_outbox"."status" = 'dead';--> statement-breakpoint
CREATE UNIQUE INDEX "kernel_outbox_key_uidx" ON "kernel_outbox" USING btree ("company_id","idempotency_key") WHERE "kernel_outbox"."idempotency_key" IS NOT NULL;