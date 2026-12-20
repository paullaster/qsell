CREATE TABLE "advance_amortisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"advance_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"register_id" uuid,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advance_amortisations_status_chk" CHECK ("advance_amortisations"."status" IN ('pending','posted','cancelled')),
	CONSTRAINT "advance_amortisations_amount_chk" CHECK ("advance_amortisations"."amount" > 0),
	CONSTRAINT "advance_amortisations_posted_chk" CHECK (("advance_amortisations"."status" = 'posted') = ("advance_amortisations"."register_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "purpose" text DEFAULT 'goods' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "service_months" integer;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "service_starts_on" date;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "expense_account_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "prepaid_expense_account_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "capital_advance_account_id" uuid;--> statement-breakpoint
ALTER TABLE "advance_amortisations" ADD CONSTRAINT "advance_amortisations_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_amortisations" ADD CONSTRAINT "advance_amortisations_advance_id_vendor_advance_payments_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."vendor_advance_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "advance_amortisations_day_uidx" ON "advance_amortisations" USING btree ("advance_id","due_on");--> statement-breakpoint
CREATE INDEX "advance_amortisations_due_idx" ON "advance_amortisations" USING btree ("status","due_on");--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD CONSTRAINT "vendor_advance_payments_expense_account_id_gl_accounts_id_fk" FOREIGN KEY ("expense_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD CONSTRAINT "vendor_settings_prepaid_expense_account_id_gl_accounts_id_fk" FOREIGN KEY ("prepaid_expense_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD CONSTRAINT "vendor_settings_capital_advance_account_id_gl_accounts_id_fk" FOREIGN KEY ("capital_advance_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD CONSTRAINT "vendor_advance_payments_purpose_chk" CHECK ("vendor_advance_payments"."purpose" IN ('goods','service','capital') AND ("vendor_advance_payments"."purpose" = 'goods' OR "vendor_advance_payments"."kind" = 'supplier') AND (("vendor_advance_payments"."purpose" = 'service' AND "vendor_advance_payments"."service_months" BETWEEN 1 AND 120 AND "vendor_advance_payments"."service_starts_on" IS NOT NULL AND "vendor_advance_payments"."expense_account_id" IS NOT NULL) OR ("vendor_advance_payments"."purpose" <> 'service' AND "vendor_advance_payments"."service_months" IS NULL AND "vendor_advance_payments"."service_starts_on" IS NULL AND "vendor_advance_payments"."expense_account_id" IS NULL)));