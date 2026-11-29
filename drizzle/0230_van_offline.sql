CREATE TABLE "van_day_keys" (
	"day_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"secret" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "van_offline_docs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"doc_key" uuid NOT NULL,
	"kind" text NOT NULL,
	"device_ref" text NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"result" text,
	"total" numeric(14, 2),
	"payload" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "van_offline_docs_kind_chk" CHECK ("van_offline_docs"."kind" IN ('arrive','finish','skip','closed_shop','sale','order')),
	CONSTRAINT "van_offline_docs_status_chk" CHECK ("van_offline_docs"."status" IN ('accepted','needs_review','parked','rejected','discarded')),
	CONSTRAINT "van_offline_docs_total_chk" CHECK ("van_offline_docs"."total" IS NULL OR "van_offline_docs"."total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "van_offline_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"max_credit_per_day" numeric(14, 2) DEFAULT '20000' NOT NULL,
	"max_hours" integer DEFAULT 24 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "van_offline_settings_chk" CHECK ("van_offline_settings"."max_credit_per_day" >= 0 AND "van_offline_settings"."max_hours" BETWEEN 1 AND 168)
);
--> statement-breakpoint
ALTER TABLE "van_day_keys" ADD CONSTRAINT "van_day_keys_day_id_van_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."van_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_day_keys" ADD CONSTRAINT "van_day_keys_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_offline_docs" ADD CONSTRAINT "van_offline_docs_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_offline_docs" ADD CONSTRAINT "van_offline_docs_day_id_van_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."van_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_offline_docs" ADD CONSTRAINT "van_offline_docs_visit_id_van_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."van_visits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "van_offline_settings" ADD CONSTRAINT "van_offline_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "van_offline_docs_key_uidx" ON "van_offline_docs" USING btree ("doc_key");--> statement-breakpoint
CREATE INDEX "van_offline_docs_day_idx" ON "van_offline_docs" USING btree ("day_id","status");--> statement-breakpoint
CREATE INDEX "van_offline_docs_review_idx" ON "van_offline_docs" USING btree ("company_id","received_at") WHERE "van_offline_docs"."status" IN ('needs_review', 'parked', 'rejected');--> statement-breakpoint
CREATE FUNCTION van_offline_docs_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'An offline document is never deleted' USING ERRCODE = '23001';
  END IF;
  IF NEW.doc_key <> OLD.doc_key OR NEW.day_id <> OLD.day_id OR NEW.visit_id <> OLD.visit_id OR NEW.kind <> OLD.kind OR NEW.payload <> OLD.payload OR NEW.device_time <> OLD.device_time OR NEW.device_ref <> OLD.device_ref THEN
    RAISE EXCEPTION 'An offline document cannot be changed after it was received' USING ERRCODE = '23001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER van_offline_docs_guard_trg BEFORE UPDATE OR DELETE ON van_offline_docs FOR EACH ROW EXECUTE FUNCTION van_offline_docs_guard();
