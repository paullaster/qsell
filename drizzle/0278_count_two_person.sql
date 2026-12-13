ALTER TABLE "stock_document_lines" ADD COLUMN "second_quantity" numeric(16, 3);--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "second_by" text;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "second_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "two_person" boolean DEFAULT false NOT NULL;