CREATE TABLE "stock_handling_unit_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"unit_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"lot_id" uuid,
	"quantity" numeric(16, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_handling_unit_lines_qty_chk" CHECK ("stock_handling_unit_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_handling_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"code" text NOT NULL,
	"kind" text DEFAULT 'pallet' NOT NULL,
	"bin_id" uuid,
	"state" text DEFAULT 'active' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dissolved_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "stock_handling_units_kind_chk" CHECK ("stock_handling_units"."kind" IN ('pallet','case','cage')),
	CONSTRAINT "stock_handling_units_state_chk" CHECK ("stock_handling_units"."state" IN ('active','dissolved')),
	CONSTRAINT "stock_handling_units_bin_chk" CHECK ("stock_handling_units"."state" <> 'active' OR "stock_handling_units"."bin_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "stock_handling_unit_lines" ADD CONSTRAINT "stock_handling_unit_lines_unit_id_stock_handling_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."stock_handling_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_handling_unit_lines" ADD CONSTRAINT "stock_handling_unit_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_handling_unit_lines" ADD CONSTRAINT "stock_handling_unit_lines_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_handling_units" ADD CONSTRAINT "stock_handling_units_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_handling_units" ADD CONSTRAINT "stock_handling_units_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_handling_units" ADD CONSTRAINT "stock_handling_units_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_handling_unit_lines_key_uidx" ON "stock_handling_unit_lines" USING btree ("unit_id","product_id",coalesce("lot_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE INDEX "stock_handling_unit_lines_product_idx" ON "stock_handling_unit_lines" USING btree ("product_id","lot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_handling_units_code_uidx" ON "stock_handling_units" USING btree ("company_id",lower("code"));--> statement-breakpoint
CREATE INDEX "stock_handling_units_bin_idx" ON "stock_handling_units" USING btree ("bin_id") WHERE "stock_handling_units"."state" = 'active';--> statement-breakpoint
CREATE INDEX "stock_handling_units_place_idx" ON "stock_handling_units" USING btree ("company_id","location_id","state");