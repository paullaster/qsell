ALTER TABLE "order_items" ADD COLUMN "lot_id" uuid;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_lot_idx" ON "order_items" USING btree ("lot_id") WHERE "order_items"."lot_id" IS NOT NULL;