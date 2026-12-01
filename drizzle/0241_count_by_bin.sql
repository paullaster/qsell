ALTER TABLE "stock_documents" DROP CONSTRAINT "stock_documents_count_place_chk";--> statement-breakpoint
DROP INDEX "stock_document_lines_product_uidx";--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "lot_code" text;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "lot_expires_on" date;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "snapshot_bin_movement_id" bigint;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "scope_bin_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_scope_bin_id_stock_bins_id_fk" FOREIGN KEY ("scope_bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_document_lines_product_uidx" ON "stock_document_lines" USING btree ("document_id","product_id",coalesce("bin_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce(lower("lot_code"), ''));--> statement-breakpoint
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_count_place_chk" CHECK ("stock_documents"."kind" <> 'count' OR ("stock_documents"."from_location_id" IS NOT NULL AND "stock_documents"."count_mode" IN ('cycle','full','bin')));