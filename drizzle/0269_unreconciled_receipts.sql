CREATE TABLE "unreconciled_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_entry_id" bigint NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"held_gl_account_id" uuid NOT NULL,
	"bank_gl_account_id" uuid NOT NULL,
	"amount" numeric(20, 4) NOT NULL,
	"currency" text NOT NULL,
	"rate" numeric(20, 10) DEFAULT '1' NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"posting_date" date NOT NULL,
	"state" text DEFAULT 'held' NOT NULL,
	"cycle" integer DEFAULT 1 NOT NULL,
	"cleared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unreconciled_receipts_state_chk" CHECK ("unreconciled_receipts"."state" IN ('held','cleared','voided'))
);
--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD COLUMN "unreconciled_gl_account_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD COLUMN "unreconciled_gl_account_id" uuid;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_bank_entry_id_bank_ledger_entries_id_fk" FOREIGN KEY ("bank_entry_id") REFERENCES "public"."bank_ledger_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_held_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("held_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_bank_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("bank_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unreconciled_receipts_entry_uidx" ON "unreconciled_receipts" USING btree ("bank_entry_id");--> statement-breakpoint
CREATE INDEX "unreconciled_receipts_held_idx" ON "unreconciled_receipts" USING btree ("company_id","bank_account_id") WHERE "unreconciled_receipts"."state" = 'held';--> statement-breakpoint
CREATE INDEX "unreconciled_receipts_source_idx" ON "unreconciled_receipts" USING btree ("source_type","source_id");--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_unreconciled_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("unreconciled_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_unreconciled_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("unreconciled_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- The guard on changes to a bank group's accounts now covers the unreconciled receipts account too.
CREATE OR REPLACE FUNCTION bank_posting_group_changes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'changes to bank posting groups are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.group_id <> OLD.group_id OR NEW.effective_from <> OLD.effective_from OR NEW.created_by <> OLD.created_by
     OR NEW.bank_gl_account_id IS DISTINCT FROM OLD.bank_gl_account_id OR NEW.fee_gl_account_id IS DISTINCT FROM OLD.fee_gl_account_id
     OR NEW.variance_gl_account_id IS DISTINCT FROM OLD.variance_gl_account_id OR NEW.clearing_gl_account_id IS DISTINCT FROM OLD.clearing_gl_account_id
     OR NEW.unreconciled_gl_account_id IS DISTINCT FROM OLD.unreconciled_gl_account_id THEN
    RAISE EXCEPTION 'a change to a bank posting group cannot be edited; make a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.applied_at IS NOT NULL AND NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
    RAISE EXCEPTION 'a change that was carried out stays as it was' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
