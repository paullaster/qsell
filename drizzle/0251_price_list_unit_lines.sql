CREATE TABLE "price_list_unit_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"price_list_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"unit_id" uuid NOT NULL,
	"price" numeric(14, 4) NOT NULL,
	"tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"floor_price" numeric(14, 4),
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	"reason_code" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_unit_lines_price_chk" CHECK ("price_list_unit_lines"."price" >= 0 AND ("price_list_unit_lines"."floor_price" IS NULL OR "price_list_unit_lines"."floor_price" >= 0))
);
--> statement-breakpoint
ALTER TABLE "price_list_unit_lines" ADD CONSTRAINT "price_list_unit_lines_price_list_id_price_lists_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_unit_lines" ADD CONSTRAINT "price_list_unit_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_unit_lines" ADD CONSTRAINT "price_list_unit_lines_unit_id_units_of_measure_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units_of_measure"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_list_unit_lines_product_idx" ON "price_list_unit_lines" USING btree ("product_id","unit_id","price_list_id");--> statement-breakpoint
CREATE INDEX "price_list_unit_lines_list_idx" ON "price_list_unit_lines" USING btree ("price_list_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_unit_lines_open_uidx" ON "price_list_unit_lines" USING btree ("price_list_id","product_id","unit_id") WHERE "price_list_unit_lines"."valid_to" is null;