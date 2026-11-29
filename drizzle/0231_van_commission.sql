CREATE TABLE "van_commission_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"rep_id" uuid,
	"method" text NOT NULL,
	"rate" numeric(14, 4) NOT NULL,
	"bonus_strike_rate" numeric(5, 2),
	"bonus_amount" numeric(14, 2),
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "van_commission_rules_method_chk" CHECK ("van_commission_rules"."method" IN ('percent','per_unit')),
	CONSTRAINT "van_commission_rules_rate_chk" CHECK ("van_commission_rules"."rate" >= 0 AND ("van_commission_rules"."method" <> 'percent' OR "van_commission_rules"."rate" <= 100)),
	CONSTRAINT "van_commission_rules_bonus_chk" CHECK (("van_commission_rules"."bonus_strike_rate" IS NULL) = ("van_commission_rules"."bonus_amount" IS NULL) AND ("van_commission_rules"."bonus_strike_rate" IS NULL OR ("van_commission_rules"."bonus_strike_rate" > 0 AND "van_commission_rules"."bonus_strike_rate" <= 100 AND "van_commission_rules"."bonus_amount" > 0)))
);
--> statement-breakpoint
CREATE TABLE "van_commission_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "van_commissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"rep_id" uuid NOT NULL,
	"day_date" date NOT NULL,
	"sales" numeric(14, 2) NOT NULL,
	"units" numeric(14, 3) NOT NULL,
	"visits_made" integer NOT NULL,
	"visits_with_sale" integer NOT NULL,
	"strike_rate" numeric(5, 2),
	"rule_words" text NOT NULL,
	"base_amount" numeric(14, 2) NOT NULL,
	"bonus_amount" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"status" text DEFAULT 'earned' NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"paid_by" text,
	"paid_at" timestamp with time zone,
	"paid_reference" text,
	"set_aside_by" text,
	"set_aside_at" timestamp with time zone,
	"set_aside_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "van_commissions_status_chk" CHECK ("van_commissions"."status" IN ('earned','approved','paid','set_aside')),
	CONSTRAINT "van_commissions_amount_chk" CHECK ("van_commissions"."base_amount" >= 0 AND "van_commissions"."bonus_amount" >= 0 AND "van_commissions"."amount" = "van_commissions"."base_amount" + "van_commissions"."bonus_amount"),
	CONSTRAINT "van_commissions_paid_chk" CHECK ("van_commissions"."status" <> 'paid' OR ("van_commissions"."paid_at" IS NOT NULL AND "van_commissions"."paid_reference" IS NOT NULL AND length(btrim("van_commissions"."paid_reference")) > 0 AND "van_commissions"."approved_at" IS NOT NULL)),
	CONSTRAINT "van_commissions_set_aside_chk" CHECK ("van_commissions"."status" <> 'set_aside' OR ("van_commissions"."set_aside_at" IS NOT NULL AND "van_commissions"."set_aside_reason" IS NOT NULL AND length(btrim("van_commissions"."set_aside_reason")) > 0))
);
--> statement-breakpoint
ALTER TABLE "van_commission_rules" ADD CONSTRAINT "van_commission_rules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_commission_rules" ADD CONSTRAINT "van_commission_rules_rep_id_sales_reps_id_fk" FOREIGN KEY ("rep_id") REFERENCES "public"."sales_reps"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_commission_settings" ADD CONSTRAINT "van_commission_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_commissions" ADD CONSTRAINT "van_commissions_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_commissions" ADD CONSTRAINT "van_commissions_day_id_van_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."van_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_commissions" ADD CONSTRAINT "van_commissions_rep_id_sales_reps_id_fk" FOREIGN KEY ("rep_id") REFERENCES "public"."sales_reps"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "van_commission_rules_rep_uidx" ON "van_commission_rules" USING btree ("rep_id") WHERE "van_commission_rules"."rep_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "van_commission_rules_everyone_uidx" ON "van_commission_rules" USING btree ("company_id") WHERE "van_commission_rules"."rep_id" IS NULL;--> statement-breakpoint
CREATE INDEX "van_commission_rules_company_idx" ON "van_commission_rules" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "van_commissions_day_uidx" ON "van_commissions" USING btree ("day_id");--> statement-breakpoint
CREATE INDEX "van_commissions_company_date_idx" ON "van_commissions" USING btree ("company_id","day_date","id");--> statement-breakpoint
CREATE INDEX "van_commissions_rep_idx" ON "van_commissions" USING btree ("rep_id","status","day_date");--> statement-breakpoint
CREATE FUNCTION van_commissions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A commission is never deleted' USING ERRCODE = '23001';
  END IF;
  IF NEW.day_id <> OLD.day_id OR NEW.rep_id <> OLD.rep_id OR NEW.day_date <> OLD.day_date OR NEW.sales <> OLD.sales OR NEW.units <> OLD.units
     OR NEW.visits_made <> OLD.visits_made OR NEW.visits_with_sale <> OLD.visits_with_sale OR NEW.rule_words <> OLD.rule_words
     OR NEW.base_amount <> OLD.base_amount OR NEW.bonus_amount <> OLD.bonus_amount OR NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION 'The figures of a commission cannot be changed' USING ERRCODE = '23001';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'earned' AND NEW.status IN ('approved', 'set_aside'))
    OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'set_aside'))
  ) THEN
    RAISE EXCEPTION 'A commission cannot go from % to %', OLD.status, NEW.status USING ERRCODE = '23001';
  END IF;
  IF OLD.status IN ('paid', 'set_aside') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'A commission that is paid or set aside cannot be changed' USING ERRCODE = '23001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER van_commissions_guard_trg BEFORE UPDATE OR DELETE ON van_commissions FOR EACH ROW EXECUTE FUNCTION van_commissions_guard();
