CREATE TABLE "po_asn_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asn_id" uuid NOT NULL,
	"po_line_id" uuid NOT NULL,
	"quantity" numeric(16, 3) NOT NULL,
	"lot_code" text,
	"expires_on" date,
	CONSTRAINT "po_asn_lines_qty_chk" CHECK ("po_asn_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "po_asns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"delivery_note_no" text NOT NULL,
	"ships_on" date,
	"expected_on" date,
	"vehicle" text,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "po_asns_status_chk" CHECK ("po_asns"."status" IN ('open','received','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "rgn_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"rgn_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rgn_attachments_kind_chk" CHECK ("rgn_attachments"."kind" IN ('delivery_note','damage','temperature','other'))
);
--> statement-breakpoint
ALTER TABLE "landed_costs" DROP CONSTRAINT "landed_costs_method_chk";--> statement-breakpoint
ALTER TABLE "rgn_charges" DROP CONSTRAINT "rgn_charges_method_chk";--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "photo_for_refusals" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "temperature_limit_c" numeric(5, 1);--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "temperature_c" numeric(5, 1);--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "seal_no" text;--> statement-breakpoint
ALTER TABLE "po_asn_lines" ADD CONSTRAINT "po_asn_lines_asn_id_po_asns_id_fk" FOREIGN KEY ("asn_id") REFERENCES "public"."po_asns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_asn_lines" ADD CONSTRAINT "po_asn_lines_po_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_asns" ADD CONSTRAINT "po_asns_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_asns" ADD CONSTRAINT "po_asns_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_asns" ADD CONSTRAINT "po_asns_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_attachments" ADD CONSTRAINT "rgn_attachments_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_attachments" ADD CONSTRAINT "rgn_attachments_rgn_id_rgns_id_fk" FOREIGN KEY ("rgn_id") REFERENCES "public"."rgns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_attachments" ADD CONSTRAINT "rgn_attachments_file_id_vendor_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."vendor_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "po_asn_lines_asn_idx" ON "po_asn_lines" USING btree ("asn_id");--> statement-breakpoint
CREATE UNIQUE INDEX "po_asn_lines_uidx" ON "po_asn_lines" USING btree ("asn_id","po_line_id");--> statement-breakpoint
CREATE INDEX "po_asns_po_idx" ON "po_asns" USING btree ("po_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "po_asns_open_uidx" ON "po_asns" USING btree ("vendor_id",lower("delivery_note_no"),"po_id") WHERE "po_asns"."status" = 'open';--> statement-breakpoint
CREATE INDEX "rgn_attachments_rgn_idx" ON "rgn_attachments" USING btree ("rgn_id");--> statement-breakpoint
ALTER TABLE "landed_costs" ADD CONSTRAINT "landed_costs_method_chk" CHECK ("landed_costs"."method" IN ('value','quantity','weight','volume'));--> statement-breakpoint
ALTER TABLE "rgn_charges" ADD CONSTRAINT "rgn_charges_method_chk" CHECK ("rgn_charges"."method" IN ('value','quantity','weight','volume'));