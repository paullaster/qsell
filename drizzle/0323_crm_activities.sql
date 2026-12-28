CREATE TABLE "crm_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"notes" text,
	"owner_id" text NOT NULL,
	"assigned_by" text NOT NULL,
	"customer_id" uuid,
	"lead_id" uuid,
	"opportunity_id" uuid,
	"case_id" uuid,
	"due_on" date,
	"due_minute" integer,
	"duration_minutes" integer,
	"repeat_every_days" integer,
	"status" text DEFAULT 'open' NOT NULL,
	"outcome" text,
	"done_at" timestamp with time zone,
	"repeated_from" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_activities_kind_chk" CHECK ("crm_activities"."kind" IN ('task', 'call', 'meeting', 'follow_up')),
	CONSTRAINT "crm_activities_status_chk" CHECK ("crm_activities"."status" IN ('open', 'done', 'cancelled')),
	CONSTRAINT "crm_activities_subject_chk" CHECK (length(btrim("crm_activities"."subject")) > 0),
	CONSTRAINT "crm_activities_one_link_chk" CHECK (("crm_activities"."lead_id" IS NOT NULL)::int + ("crm_activities"."opportunity_id" IS NOT NULL)::int + ("crm_activities"."case_id" IS NOT NULL)::int <= 1),
	CONSTRAINT "crm_activities_time_chk" CHECK ("crm_activities"."due_minute" IS NULL OR ("crm_activities"."due_on" IS NOT NULL AND "crm_activities"."due_minute" BETWEEN 0 AND 1439)),
	CONSTRAINT "crm_activities_duration_chk" CHECK ("crm_activities"."duration_minutes" IS NULL OR "crm_activities"."duration_minutes" BETWEEN 1 AND 1440),
	CONSTRAINT "crm_activities_repeat_chk" CHECK ("crm_activities"."repeat_every_days" IS NULL OR ("crm_activities"."due_on" IS NOT NULL AND "crm_activities"."repeat_every_days" BETWEEN 1 AND 730)),
	CONSTRAINT "crm_activities_done_chk" CHECK (("crm_activities"."status" = 'done') = ("crm_activities"."done_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_activity_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"days_after" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_activity_rules_trigger_chk" CHECK ("crm_activity_rules"."trigger" IN ('quote_raised', 'lead_converted', 'case_resolved')),
	CONSTRAINT "crm_activity_rules_kind_chk" CHECK ("crm_activity_rules"."kind" IN ('task', 'call', 'meeting', 'follow_up')),
	CONSTRAINT "crm_activity_rules_days_chk" CHECK ("crm_activity_rules"."days_after" BETWEEN 0 AND 365),
	CONSTRAINT "crm_activity_rules_subject_chk" CHECK (length(btrim("crm_activity_rules"."subject")) > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_opportunity_id_crm_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."crm_opportunities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activity_rules" ADD CONSTRAINT "crm_activity_rules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_activities_owner_idx" ON "crm_activities" USING btree ("company_id","owner_id","status","due_on");--> statement-breakpoint
CREATE INDEX "crm_activities_due_idx" ON "crm_activities" USING btree ("company_id","status","due_on");--> statement-breakpoint
CREATE INDEX "crm_activities_customer_idx" ON "crm_activities" USING btree ("customer_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_activities_lead_idx" ON "crm_activities" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "crm_activities_opportunity_idx" ON "crm_activities" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "crm_activities_case_idx" ON "crm_activities" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "crm_activity_rules_idx" ON "crm_activity_rules" USING btree ("company_id","trigger","is_active");