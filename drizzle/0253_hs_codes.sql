ALTER TABLE "categories" ADD COLUMN "hs_code" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "hs_code" text;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_hs_code_chk" CHECK ("categories"."hs_code" IS NULL OR "categories"."hs_code" ~ '^[0-9]{4,10}$');--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_hs_code_chk" CHECK ("products"."hs_code" IS NULL OR "products"."hs_code" ~ '^[0-9]{4,10}$');