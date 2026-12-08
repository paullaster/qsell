CREATE TABLE "pricing_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"unit_price_breaks" text DEFAULT 'none' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_settings_breaks_chk" CHECK ("pricing_settings"."unit_price_breaks" IN ('none', 'piece_breaks'))
);
--> statement-breakpoint
ALTER TABLE "product_units" ADD COLUMN "price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_price_chk" CHECK ("product_units"."price" IS NULL OR "product_units"."price" >= 0);