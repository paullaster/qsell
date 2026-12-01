CREATE TABLE "return_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"order_id" text NOT NULL,
	"requested_by" text NOT NULL,
	"lines" jsonb NOT NULL,
	"reason_code" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'requested' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"credit_note_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "return_requests_status_chk" CHECK ("return_requests"."status" IN ('requested','approved','declined','cancelled')),
	CONSTRAINT "return_requests_decided_chk" CHECK ("return_requests"."status" NOT IN ('approved','declined') OR ("return_requests"."decided_by" IS NOT NULL AND "return_requests"."decided_at" IS NOT NULL)),
	CONSTRAINT "return_requests_declined_chk" CHECK ("return_requests"."status" <> 'declined' OR ("return_requests"."decision_note" IS NOT NULL AND "return_requests"."decision_note" <> ''))
);
--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_credit_note_id_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_one_waiting_uidx" ON "return_requests" USING btree ("order_id") WHERE "return_requests"."status" = 'requested';--> statement-breakpoint
CREATE INDEX "return_requests_company_status_idx" ON "return_requests" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE INDEX "return_requests_order_idx" ON "return_requests" USING btree ("order_id");