ALTER TABLE "supplier_invoices" ADD COLUMN "entered_by" text;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "entered_at" timestamp with time zone;