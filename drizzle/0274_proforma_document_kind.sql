ALTER TABLE "sales_quotes" ADD COLUMN "document_kind" text DEFAULT 'quote' NOT NULL;--> statement-breakpoint
CREATE INDEX "sales_quotes_company_kind_idx" ON "sales_quotes" USING btree ("company_id","document_kind","updated_at");--> statement-breakpoint
ALTER TABLE "sales_quotes" ADD CONSTRAINT "sales_quotes_kind_chk" CHECK ("sales_quotes"."document_kind" IN ('quote', 'proforma'));