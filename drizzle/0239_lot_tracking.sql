ALTER TABLE "products" ADD COLUMN "tracking" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "shelf_life_days" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "near_expiry_days" integer;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tracking_chk" CHECK ("products"."tracking" IN ('none','lot','lot_expiry'));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_shelf_life_chk" CHECK ("products"."shelf_life_days" IS NULL OR ("products"."shelf_life_days" > 0 AND "products"."shelf_life_days" <= 36500));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_near_expiry_chk" CHECK ("products"."near_expiry_days" IS NULL OR ("products"."near_expiry_days" >= 0 AND "products"."near_expiry_days" <= 3650));