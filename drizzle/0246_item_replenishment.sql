CREATE TABLE "item_replenishment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"location_id" uuid,
	"reorder_point" numeric(16, 3),
	"reorder_max" numeric(16, 3),
	"safety_stock" numeric(16, 3),
	"lead_time_days" integer,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_replenishment_numbers_chk" CHECK (("item_replenishment"."reorder_point" IS NULL OR "item_replenishment"."reorder_point" >= 0) AND ("item_replenishment"."reorder_max" IS NULL OR "item_replenishment"."reorder_max" >= 0) AND ("item_replenishment"."safety_stock" IS NULL OR "item_replenishment"."safety_stock" >= 0)),
	CONSTRAINT "item_replenishment_max_chk" CHECK ("item_replenishment"."reorder_max" IS NULL OR "item_replenishment"."reorder_max" = 0 OR "item_replenishment"."reorder_point" IS NULL OR "item_replenishment"."reorder_max" >= "item_replenishment"."reorder_point"),
	CONSTRAINT "item_replenishment_lead_chk" CHECK ("item_replenishment"."lead_time_days" IS NULL OR ("item_replenishment"."lead_time_days" >= 0 AND "item_replenishment"."lead_time_days" <= 365))
);
--> statement-breakpoint
CREATE TABLE "item_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"vendor_item_code" text DEFAULT '' NOT NULL,
	"vendor_barcode" text DEFAULT '' NOT NULL,
	"last_cost" numeric(18, 4),
	"lead_time_days" integer,
	"min_order_quantity" numeric(16, 3),
	"is_preferred" boolean DEFAULT false NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_vendors_cost_chk" CHECK ("item_vendors"."last_cost" IS NULL OR "item_vendors"."last_cost" >= 0),
	CONSTRAINT "item_vendors_lead_chk" CHECK ("item_vendors"."lead_time_days" IS NULL OR ("item_vendors"."lead_time_days" >= 0 AND "item_vendors"."lead_time_days" <= 365)),
	CONSTRAINT "item_vendors_min_chk" CHECK ("item_vendors"."min_order_quantity" IS NULL OR "item_vendors"."min_order_quantity" >= 0),
	CONSTRAINT "item_vendors_text_chk" CHECK (char_length("item_vendors"."vendor_item_code") <= 60 AND char_length("item_vendors"."vendor_barcode") <= 48 AND char_length("item_vendors"."note") <= 200)
);
--> statement-breakpoint
ALTER TABLE "item_replenishment" ADD CONSTRAINT "item_replenishment_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_replenishment" ADD CONSTRAINT "item_replenishment_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_replenishment" ADD CONSTRAINT "item_replenishment_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_vendors" ADD CONSTRAINT "item_vendors_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_vendors" ADD CONSTRAINT "item_vendors_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_vendors" ADD CONSTRAINT "item_vendors_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_replenishment_item_uidx" ON "item_replenishment" USING btree ("product_id") WHERE "item_replenishment"."location_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "item_replenishment_place_uidx" ON "item_replenishment" USING btree ("product_id","location_id") WHERE "item_replenishment"."location_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "item_replenishment_company_idx" ON "item_replenishment" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_vendors_item_vendor_uidx" ON "item_vendors" USING btree ("product_id","vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_vendors_preferred_uidx" ON "item_vendors" USING btree ("product_id") WHERE "item_vendors"."is_preferred";--> statement-breakpoint
CREATE UNIQUE INDEX "item_vendors_code_uidx" ON "item_vendors" USING btree ("vendor_id","vendor_item_code") WHERE "item_vendors"."vendor_item_code" <> '';--> statement-breakpoint
CREATE INDEX "item_vendors_company_idx" ON "item_vendors" USING btree ("company_id","vendor_id");--> statement-breakpoint
-- Whoever may change products may set when they are ordered and from whom (this runs once; a later removal is not undone).
INSERT INTO "permissions" ("key", "resource", "action", "category", "description") VALUES
  ('item_replenishment:manage', 'item_replenishment', 'manage', 'Products & Inventory', 'Set when an item is reordered and which vendors it is bought from')
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id", "effect")
SELECT rp."role_id", np."id", 'allow'
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" = 'products:update' AND rp."effect" = 'allow'
JOIN "permissions" np ON np."key" = 'item_replenishment:manage'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
