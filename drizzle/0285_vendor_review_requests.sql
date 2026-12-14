CREATE TABLE "vendor_review_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"message" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "vendor_review_requests_text_chk" CHECK (char_length("vendor_review_requests"."message") BETWEEN 10 AND 2000 AND ("vendor_review_requests"."decision_note" IS NULL OR char_length("vendor_review_requests"."decision_note") <= 1000)),
	CONSTRAINT "vendor_review_requests_decision_chk" CHECK (("vendor_review_requests"."status" = 'open') = ("vendor_review_requests"."decided_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "vendor_review_requests" ADD CONSTRAINT "vendor_review_requests_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_review_requests_vendor_idx" ON "vendor_review_requests" USING btree ("vendor_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_review_requests_one_open_uidx" ON "vendor_review_requests" USING btree ("vendor_id") WHERE "vendor_review_requests"."status" = 'open';