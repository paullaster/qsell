DROP INDEX "stock_bins_path_idx";--> statement-breakpoint
CREATE INDEX "stock_bins_path_idx" ON "stock_bins" USING btree ("location_id","path" COLLATE "C");