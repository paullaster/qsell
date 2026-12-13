ALTER TABLE "pricing_settings" ADD COLUMN "carton_weight" text DEFAULT 'own' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_units" ADD COLUMN "sold_on_web_shop" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_weight_chk" CHECK ("pricing_settings"."carton_weight" IN ('own', 'pieces'));