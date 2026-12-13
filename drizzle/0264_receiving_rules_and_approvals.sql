CREATE TABLE "receiving_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"disposition" text DEFAULT 'return' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receiving_reasons_disposition_chk" CHECK ("receiving_reasons"."disposition" IN ('return','dispose'))
);
--> statement-breakpoint
CREATE TABLE "receiving_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"vendor_id" uuid,
	"category_id" text,
	"over_percent" numeric(5, 2),
	"min_shelf_life_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receiving_rules_scope_chk" CHECK ("receiving_rules"."vendor_id" IS NOT NULL OR "receiving_rules"."category_id" IS NOT NULL),
	CONSTRAINT "receiving_rules_figures_chk" CHECK (("receiving_rules"."over_percent" IS NULL OR ("receiving_rules"."over_percent" >= 0 AND "receiving_rules"."over_percent" <= 100)) AND ("receiving_rules"."min_shelf_life_days" IS NULL OR "receiving_rules"."min_shelf_life_days" >= 0))
);
--> statement-breakpoint
ALTER TABLE "rgns" DROP CONSTRAINT "rgns_status_chk";--> statement-breakpoint
DROP INDEX "rgns_delivery_note_uidx";--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "quarantine_location_id" uuid;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "min_shelf_life_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "over_delivery_action" text DEFAULT 'refuse' NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "approval_value" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "approver_must_differ" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "allow_no_order" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "no_order_max_value" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "disposition" text;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "held_quantity" numeric(16, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "held_location_id" uuid;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "source" text DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "submitted_by" text;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "approval_reasons" text;--> statement-breakpoint
ALTER TABLE "receiving_reasons" ADD CONSTRAINT "receiving_reasons_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_rules" ADD CONSTRAINT "receiving_rules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_rules" ADD CONSTRAINT "receiving_rules_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_rules" ADD CONSTRAINT "receiving_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receiving_reasons_code_uidx" ON "receiving_reasons" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "receiving_rules_scope_uidx" ON "receiving_rules" USING btree ("company_id",coalesce("vendor_id"::text, ''),coalesce("category_id", ''));--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_quarantine_location_id_stock_locations_id_fk" FOREIGN KEY ("quarantine_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_held_location_id_stock_locations_id_fk" FOREIGN KEY ("held_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rgns_group_idx" ON "rgns" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rgns_delivery_note_uidx" ON "rgns" USING btree ("vendor_id",lower("delivery_note_no"),"po_id") WHERE "rgns"."status" = 'posted';--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_action_chk" CHECK ("receiving_settings"."over_delivery_action" IN ('refuse','approval'));--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_limits_chk" CHECK ("receiving_settings"."min_shelf_life_days" >= 0 AND "receiving_settings"."approval_value" >= 0 AND "receiving_settings"."no_order_max_value" >= 0);--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_held_chk" CHECK ("rgn_lines"."held_quantity" >= 0 AND "rgn_lines"."held_quantity" <= "rgn_lines"."accepted");--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_disposition_chk" CHECK ("rgn_lines"."disposition" IS NULL OR "rgn_lines"."disposition" IN ('return','dispose'));--> statement-breakpoint
ALTER TABLE "rgns" ADD CONSTRAINT "rgns_source_chk" CHECK ("rgns"."source" IN ('order','walk_in'));--> statement-breakpoint
ALTER TABLE "rgns" ADD CONSTRAINT "rgns_status_chk" CHECK ("rgns"."status" IN ('draft','awaiting_approval','posted','reversed','cancelled'));--> statement-breakpoint
-- A note waiting for a second person is still not a record: its lines are set when the second person posts it.
CREATE OR REPLACE FUNCTION rgn_guard_lines() RETURNS trigger AS $$
DECLARE
  st text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.rgn_id = OLD.rgn_id AND NEW.po_line_id = OLD.po_line_id AND NEW.delivered = OLD.delivered AND NEW.accepted = OLD.accepted
     AND NEW.rejected = OLD.rejected AND NEW.reject_reason IS NOT DISTINCT FROM OLD.reject_reason AND NEW.unit_cost IS NOT DISTINCT FROM OLD.unit_cost
     AND NEW.held_quantity = OLD.held_quantity AND NEW.disposition IS NOT DISTINCT FROM OLD.disposition THEN
    RETURN NEW;
  END IF;
  SELECT status INTO st FROM rgns WHERE id = COALESCE(NEW.rgn_id, OLD.rgn_id);
  IF st IS NOT NULL AND st NOT IN ('draft', 'awaiting_approval') AND NOT (TG_OP = 'UPDATE' AND st = 'posted' AND OLD.unit_cost IS NULL AND NEW.unit_cost IS NOT NULL
     AND NEW.delivered = OLD.delivered AND NEW.accepted = OLD.accepted AND NEW.rejected = OLD.rejected) THEN
    RAISE EXCEPTION 'the lines of a posted received goods note cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
