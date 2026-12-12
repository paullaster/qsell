CREATE TABLE "proforma_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"proforma_number" text NOT NULL,
	"customer_name" text NOT NULL,
	"customer_email" text,
	"currency" text NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"tax" numeric(14, 2) NOT NULL,
	"shipping_fee" numeric(14, 2) NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"valid_until" timestamp with time zone,
	"snapshot" jsonb NOT NULL,
	"issued_by" text,
	"emailed_at" timestamp with time zone,
	"emailed_by" text,
	"emailed_to" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "proforma_invoices" ADD CONSTRAINT "proforma_invoices_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proforma_invoices" ADD CONSTRAINT "proforma_invoices_quote_id_sales_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."sales_quotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "proforma_invoices_quote_uq" ON "proforma_invoices" USING btree ("quote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proforma_invoices_number_uq" ON "proforma_invoices" USING btree ("company_id","proforma_number");--> statement-breakpoint
CREATE INDEX "proforma_invoices_company_created_idx" ON "proforma_invoices" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "invoice_documents_order_idx" ON "invoice_documents" USING btree ("order_id","document_type");--> statement-breakpoint
CREATE OR REPLACE FUNCTION proforma_invoices_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.proforma_number IS DISTINCT FROM OLD.proforma_number
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
     OR NEW.tax IS DISTINCT FROM OLD.tax
     OR NEW.shipping_fee IS DISTINCT FROM OLD.shipping_fee
     OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.snapshot IS DISTINCT FROM OLD.snapshot THEN
    RAISE EXCEPTION 'A proforma invoice is a document that has been given out: its number, amounts and lines never change.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER proforma_invoices_guard BEFORE UPDATE ON "proforma_invoices" FOR EACH ROW EXECUTE FUNCTION proforma_invoices_guard();
