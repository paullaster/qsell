CREATE TABLE "excise_stamp_ranges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"rgn_line_id" uuid NOT NULL,
	"prefix" text DEFAULT '' NOT NULL,
	"from_serial" bigint NOT NULL,
	"to_serial" bigint NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"destroyed_count" integer DEFAULT 0 NOT NULL,
	"last_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "excise_stamp_ranges_order_chk" CHECK ("excise_stamp_ranges"."from_serial" >= 0 AND "excise_stamp_ranges"."to_serial" >= "excise_stamp_ranges"."from_serial"),
	CONSTRAINT "excise_stamp_ranges_counts_chk" CHECK ("excise_stamp_ranges"."used_count" >= 0 AND "excise_stamp_ranges"."destroyed_count" >= 0 AND "excise_stamp_ranges"."used_count" + "excise_stamp_ranges"."destroyed_count" <= "excise_stamp_ranges"."to_serial" - "excise_stamp_ranges"."from_serial" + 1)
);
--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "notify_vendor" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "container_category_id" text;--> statement-breakpoint
ALTER TABLE "excise_stamp_ranges" ADD CONSTRAINT "excise_stamp_ranges_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "excise_stamp_ranges" ADD CONSTRAINT "excise_stamp_ranges_rgn_line_id_rgn_lines_id_fk" FOREIGN KEY ("rgn_line_id") REFERENCES "public"."rgn_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "excise_stamp_ranges_serial_idx" ON "excise_stamp_ranges" USING btree ("company_id","prefix","from_serial");--> statement-breakpoint
CREATE INDEX "excise_stamp_ranges_line_idx" ON "excise_stamp_ranges" USING btree ("rgn_line_id");--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_container_category_id_categories_id_fk" FOREIGN KEY ("container_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;