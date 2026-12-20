CREATE TABLE "advance_recoveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"advance_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"posting_date" date NOT NULL,
	"description" text NOT NULL,
	"gl_account_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"reference" text,
	"register_id" uuid NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advance_recoveries_amount_chk" CHECK ("advance_recoveries"."amount" > 0),
	CONSTRAINT "advance_recoveries_kind_chk" CHECK ("advance_recoveries"."kind" IN ('instalment','receipt','cash','write_off'))
);
--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" DROP CONSTRAINT "vendor_payment_vouchers_paid_chk";--> statement-breakpoint
DROP INDEX "vendor_advance_payments_live_uidx";--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ALTER COLUMN "po_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ALTER COLUMN "vendor_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "number" text;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "kind" text DEFAULT 'supplier' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "payee_type" text DEFAULT 'vendor' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "payee_ref" text;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "payee_name" text;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "source_type" text;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "source_id" text;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "recovered" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "instalments" integer;--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD COLUMN "deadline" date;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "staff_advance_account_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "advance_salary_limit" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "advance_expense_limit" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "advance_retire_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "advance_recoveries" ADD CONSTRAINT "advance_recoveries_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_recoveries" ADD CONSTRAINT "advance_recoveries_advance_id_vendor_advance_payments_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."vendor_advance_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_recoveries" ADD CONSTRAINT "advance_recoveries_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_recoveries" ADD CONSTRAINT "advance_recoveries_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advance_recoveries_advance_idx" ON "advance_recoveries" USING btree ("advance_id","created_at");--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD CONSTRAINT "vendor_settings_staff_advance_account_id_gl_accounts_id_fk" FOREIGN KEY ("staff_advance_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_advance_payments_number_uidx" ON "vendor_advance_payments" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "vendor_advance_payments_created_idx" ON "vendor_advance_payments" USING btree ("company_id","created_at","id");--> statement-breakpoint
CREATE INDEX "vendor_advance_payments_payee_idx" ON "vendor_advance_payments" USING btree ("company_id","payee_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_advance_payments_live_uidx" ON "vendor_advance_payments" USING btree ("po_id") WHERE "vendor_advance_payments"."status" IN ('draft','pending_approval','approved','paid') AND "vendor_advance_payments"."kind" = 'supplier';--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD CONSTRAINT "vendor_advance_payments_kind_chk" CHECK ("vendor_advance_payments"."kind" IN ('supplier','salary','expense'));--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD CONSTRAINT "vendor_advance_payments_payee_chk" CHECK (("vendor_advance_payments"."kind" = 'supplier' AND "vendor_advance_payments"."po_id" IS NOT NULL AND "vendor_advance_payments"."vendor_id" IS NOT NULL AND "vendor_advance_payments"."payee_type" = 'vendor') OR ("vendor_advance_payments"."kind" <> 'supplier' AND "vendor_advance_payments"."po_id" IS NULL AND "vendor_advance_payments"."vendor_id" IS NULL AND "vendor_advance_payments"."payee_type" = 'employee' AND "vendor_advance_payments"."payee_ref" IS NOT NULL AND "vendor_advance_payments"."payee_name" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" ADD CONSTRAINT "vendor_advance_payments_recovered_chk" CHECK ("vendor_advance_payments"."recovered" >= 0 AND "vendor_advance_payments"."recovered" <= "vendor_advance_payments"."amount");--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ADD CONSTRAINT "vendor_payment_vouchers_paid_chk" CHECK ("vendor_payment_vouchers"."status" NOT IN ('paid','reversed') OR ("vendor_payment_vouchers"."register_id" IS NOT NULL AND ("vendor_payment_vouchers"."ledger_entry_id" IS NOT NULL OR "vendor_payment_vouchers"."payee_type" <> 'vendor') AND "vendor_payment_vouchers"."paid_by" IS NOT NULL AND "vendor_payment_vouchers"."payment_reference" IS NOT NULL));--> statement-breakpoint
-- The advance payment belongs to Finance: vendor_advance:* becomes advance_payments:*, in place, so every role keeps what it had.
-- Anyone who could write an advance may now see them, and anyone who could approve one may also see them.
INSERT INTO "role_permissions" ("role_id", "permission_id", "effect")
SELECT rp."role_id", np."id", rp."effect"
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" LIKE 'vendor\_advance:%'
JOIN "permissions" np ON np."key" = replace(op."key", 'vendor_advance:', 'advance_payments:')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;--> statement-breakpoint
DELETE FROM "permissions" op
USING "permissions" np
WHERE op."key" LIKE 'vendor\_advance:%' AND np."key" = replace(op."key", 'vendor_advance:', 'advance_payments:');--> statement-breakpoint
UPDATE "permissions"
SET "key" = replace("key", 'vendor_advance:', 'advance_payments:'),
    "resource" = 'advance_payments',
    "category" = 'Finance & Payments',
    "updated_at" = now()
WHERE "key" LIKE 'vendor\_advance:%';
--> statement-breakpoint
UPDATE "vendor_advance_payments" SET "recovered" = "amount" WHERE "status" = 'applied';
