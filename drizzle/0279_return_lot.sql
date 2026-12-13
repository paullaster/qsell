DROP INDEX "vendor_stock_return_lines_uidx";--> statement-breakpoint
ALTER TABLE "vendor_stock_return_lines" ADD COLUMN "lot_code" text;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_stock_return_lines_uidx" ON "vendor_stock_return_lines" USING btree ("return_id","product_id",coalesce(lower("lot_code"), ''));