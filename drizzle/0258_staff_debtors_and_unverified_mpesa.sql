CREATE TABLE "staff_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"posting_group_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"posting_group_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"description" text NOT NULL,
	"posting_date" date NOT NULL,
	"source_type" text,
	"source_id" text,
	"register_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_ledger_amount_check" CHECK ("staff_ledger_entries"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "staff_posting_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"debtors_account_id" uuid NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unverified_mpesa_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"order_id" text NOT NULL,
	"shift_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"shortcode" text NOT NULL,
	"code" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"closed_by" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"staff_entry_id" uuid,
	CONSTRAINT "unverified_mpesa_amount_check" CHECK ("unverified_mpesa_payments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_posting_group_id_staff_posting_groups_id_fk" FOREIGN KEY ("posting_group_id") REFERENCES "public"."staff_posting_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_ledger_entries" ADD CONSTRAINT "staff_ledger_entries_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_ledger_entries" ADD CONSTRAINT "staff_ledger_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_ledger_entries" ADD CONSTRAINT "staff_ledger_entries_posting_group_id_staff_posting_groups_id_fk" FOREIGN KEY ("posting_group_id") REFERENCES "public"."staff_posting_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_posting_groups" ADD CONSTRAINT "staff_posting_groups_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_posting_groups" ADD CONSTRAINT "staff_posting_groups_debtors_account_id_gl_accounts_id_fk" FOREIGN KEY ("debtors_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_method_id_payment_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."payment_methods"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_provider_id_payment_provider_configs_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."payment_provider_configs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_accounts_user_uidx" ON "staff_accounts" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE INDEX "staff_ledger_user_idx" ON "staff_ledger_entries" USING btree ("company_id","user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_ledger_source_uidx" ON "staff_ledger_entries" USING btree ("kind","source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_posting_groups_code_uidx" ON "staff_posting_groups" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_posting_groups_default_uidx" ON "staff_posting_groups" USING btree ("company_id") WHERE "staff_posting_groups"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "unverified_mpesa_code_uidx" ON "unverified_mpesa_payments" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "unverified_mpesa_shift_idx" ON "unverified_mpesa_payments" USING btree ("shift_id","state");--> statement-breakpoint
CREATE INDEX "unverified_mpesa_open_idx" ON "unverified_mpesa_payments" USING btree ("bank_account_id","state");
--> statement-breakpoint
-- What a staff member owes is kept for good: a mistake is answered by another entry, never by changing one.
CREATE FUNCTION staff_ledger_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'staff ledger entries are kept; answer a mistake with another entry' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER staff_ledger_entries_guard BEFORE UPDATE OR DELETE ON "staff_ledger_entries" FOR EACH ROW EXECUTE FUNCTION staff_ledger_guard();--> statement-breakpoint
-- An unverified payment keeps its code, amount and cashier; once settled it stays settled.
CREATE FUNCTION unverified_mpesa_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'unverified M-Pesa payments are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.code <> OLD.code OR NEW.amount <> OLD.amount OR NEW.closed_by <> OLD.closed_by OR NEW.order_id <> OLD.order_id OR NEW.shift_id <> OLD.shift_id THEN
    RAISE EXCEPTION 'an unverified payment keeps its code, amount, cashier and sale' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.state <> 'open' AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'an unverified payment that was settled cannot be settled again' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER unverified_mpesa_payments_guard BEFORE UPDATE OR DELETE ON "unverified_mpesa_payments" FOR EACH ROW EXECUTE FUNCTION unverified_mpesa_guard();
