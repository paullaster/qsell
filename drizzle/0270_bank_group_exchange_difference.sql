ALTER TABLE "bank_posting_group_changes" ADD COLUMN "exchange_gl_account_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD COLUMN "exchange_gl_account_id" uuid;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD COLUMN "cleared_rate" numeric(20, 10);--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD COLUMN "cleared_exchange_gl_account_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_exchange_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("exchange_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_exchange_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("exchange_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unreconciled_receipts" ADD CONSTRAINT "unreconciled_receipts_cleared_exchange_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("cleared_exchange_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- The guard on changes to a bank group's accounts now covers the exchange difference account too.
CREATE OR REPLACE FUNCTION bank_posting_group_changes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'changes to bank posting groups are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.group_id <> OLD.group_id OR NEW.effective_from <> OLD.effective_from OR NEW.created_by <> OLD.created_by
     OR NEW.bank_gl_account_id IS DISTINCT FROM OLD.bank_gl_account_id OR NEW.fee_gl_account_id IS DISTINCT FROM OLD.fee_gl_account_id
     OR NEW.variance_gl_account_id IS DISTINCT FROM OLD.variance_gl_account_id OR NEW.clearing_gl_account_id IS DISTINCT FROM OLD.clearing_gl_account_id
     OR NEW.unreconciled_gl_account_id IS DISTINCT FROM OLD.unreconciled_gl_account_id OR NEW.exchange_gl_account_id IS DISTINCT FROM OLD.exchange_gl_account_id THEN
    RAISE EXCEPTION 'a change to a bank posting group cannot be edited; make a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.applied_at IS NOT NULL AND NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
    RAISE EXCEPTION 'a change that was carried out stays as it was' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
