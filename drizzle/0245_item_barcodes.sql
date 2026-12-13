CREATE TABLE "item_barcodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"unit_id" uuid,
	"code" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_barcodes_code_chk" CHECK ("item_barcodes"."code" ~ '^[A-Z0-9._/-]{1,48}$'),
	CONSTRAINT "item_barcodes_kind_chk" CHECK ("item_barcodes"."kind" IN ('ean13', 'ean8', 'upca', 'gtin14', 'other')),
	CONSTRAINT "item_barcodes_note_chk" CHECK (char_length("item_barcodes"."note") <= 200)
);
--> statement-breakpoint
ALTER TABLE "item_barcodes" ADD CONSTRAINT "item_barcodes_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_barcodes" ADD CONSTRAINT "item_barcodes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_barcodes" ADD CONSTRAINT "item_barcodes_unit_id_units_of_measure_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units_of_measure"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_barcodes_company_code_uidx" ON "item_barcodes" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "item_barcodes_primary_uidx" ON "item_barcodes" USING btree ("product_id") WHERE "item_barcodes"."is_primary";--> statement-breakpoint
CREATE INDEX "item_barcodes_product_idx" ON "item_barcodes" USING btree ("product_id");
--> statement-breakpoint
-- Roles that already exist do not know a permission added later: whoever may change products may manage their barcodes.
-- (A later choice to remove it is not undone: this runs once.)
INSERT INTO "permissions" ("key", "resource", "action", "category", "description") VALUES
  ('item_barcodes:manage', 'item_barcodes', 'manage', 'Products & Inventory', 'Add, change and remove the barcodes of an item')
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id", "effect")
SELECT rp."role_id", np."id", 'allow'
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" = 'products:update' AND rp."effect" = 'allow'
JOIN "permissions" np ON np."key" = 'item_barcodes:manage'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
