CREATE TABLE "bank_posting_group_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"bank_gl_account_id" uuid,
	"fee_gl_account_id" uuid,
	"variance_gl_account_id" uuid,
	"clearing_gl_account_id" uuid,
	"applied_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_posting_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"bank_gl_account_id" uuid,
	"fee_gl_account_id" uuid,
	"variance_gl_account_id" uuid,
	"clearing_gl_account_id" uuid,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_posting_groups_code_chk" CHECK ("bank_posting_groups"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,19}$')
);
--> statement-breakpoint
ALTER TABLE "posting_group_assignments" DROP CONSTRAINT "posting_group_assignments_kind_chk";--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "posting_group_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "posting_group_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_group_id_bank_posting_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."bank_posting_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_bank_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("bank_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_fee_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("fee_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_variance_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("variance_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_group_changes" ADD CONSTRAINT "bank_posting_group_changes_clearing_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("clearing_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_bank_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("bank_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_fee_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("fee_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_variance_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("variance_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_posting_groups" ADD CONSTRAINT "bank_posting_groups_clearing_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("clearing_gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_posting_group_changes_date_uidx" ON "bank_posting_group_changes" USING btree ("group_id","effective_from");--> statement-breakpoint
CREATE INDEX "bank_posting_group_changes_due_idx" ON "bank_posting_group_changes" USING btree ("company_id","effective_from") WHERE "bank_posting_group_changes"."applied_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_posting_groups_code_uidx" ON "bank_posting_groups" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_posting_groups_default_uidx" ON "bank_posting_groups" USING btree ("company_id") WHERE "bank_posting_groups"."is_default";--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_posting_group_id_bank_posting_groups_id_fk" FOREIGN KEY ("posting_group_id") REFERENCES "public"."bank_posting_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_posting_group_id_bank_posting_groups_id_fk" FOREIGN KEY ("posting_group_id") REFERENCES "public"."bank_posting_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_group_assignments" ADD CONSTRAINT "posting_group_assignments_kind_chk" CHECK ("posting_group_assignments"."kind" IN ('customer','vendor','item','staff','bank_account','payment_method'));--> statement-breakpoint
-- A change to a bank group's accounts is kept as it was made: only the moment it was carried out can be filled in, and nothing is removed.
CREATE FUNCTION bank_posting_group_changes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'changes to bank posting groups are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.group_id <> OLD.group_id OR NEW.effective_from <> OLD.effective_from OR NEW.created_by <> OLD.created_by
     OR NEW.bank_gl_account_id IS DISTINCT FROM OLD.bank_gl_account_id OR NEW.fee_gl_account_id IS DISTINCT FROM OLD.fee_gl_account_id
     OR NEW.variance_gl_account_id IS DISTINCT FROM OLD.variance_gl_account_id OR NEW.clearing_gl_account_id IS DISTINCT FROM OLD.clearing_gl_account_id THEN
    RAISE EXCEPTION 'a change to a bank posting group cannot be edited; make a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.applied_at IS NOT NULL AND NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
    RAISE EXCEPTION 'a change that was carried out stays as it was' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER bank_posting_group_changes_guard BEFORE UPDATE OR DELETE ON "bank_posting_group_changes" FOR EACH ROW EXECUTE FUNCTION bank_posting_group_changes_guard();
