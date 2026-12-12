ALTER TABLE "purchase_order_lines" ALTER COLUMN "discount_percent" SET DATA TYPE numeric(8, 4);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ALTER COLUMN "discount_percent" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "discount_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "tax_category_id" text;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_tax_category_id_tax_categories_id_fk" FOREIGN KEY ("tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_discount_amount_chk" CHECK ("purchase_order_lines"."discount_amount" IS NULL OR "purchase_order_lines"."discount_amount" >= 0);