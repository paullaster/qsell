CREATE TABLE "crm_lead_score_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_id" uuid,
	"points" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_lead_score_rules_kind_chk" CHECK ("crm_lead_score_rules"."kind" IN ('has_phone', 'has_email', 'has_interest', 'has_business', 'source')),
	CONSTRAINT "crm_lead_score_rules_source_chk" CHECK (("crm_lead_score_rules"."kind" = 'source') = ("crm_lead_score_rules"."source_id" IS NOT NULL)),
	CONSTRAINT "crm_lead_score_rules_points_chk" CHECK ("crm_lead_score_rules"."points" BETWEEN -100 AND 100 AND "crm_lead_score_rules"."points" <> 0)
);
--> statement-breakpoint
CREATE TABLE "crm_lead_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_lead_sources_name_chk" CHECK (length(btrim("crm_lead_sources"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"business_name" text,
	"phone" text,
	"email" text,
	"source_id" uuid,
	"status" text DEFAULT 'new' NOT NULL,
	"disqualified_reason" text,
	"owner_id" text,
	"interest" text,
	"notes" text,
	"score" integer DEFAULT 0 NOT NULL,
	"score_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"customer_id" uuid,
	"converted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_leads_name_chk" CHECK (length(btrim("crm_leads"."name")) > 0),
	CONSTRAINT "crm_leads_status_chk" CHECK ("crm_leads"."status" IN ('new', 'contacted', 'qualified', 'disqualified', 'converted')),
	CONSTRAINT "crm_leads_reach_chk" CHECK ("crm_leads"."phone" IS NOT NULL OR "crm_leads"."email" IS NOT NULL),
	CONSTRAINT "crm_leads_converted_chk" CHECK (("crm_leads"."status" = 'converted') = ("crm_leads"."customer_id" IS NOT NULL)),
	CONSTRAINT "crm_leads_disqualified_chk" CHECK ("crm_leads"."status" <> 'disqualified' OR "crm_leads"."disqualified_reason" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "crm_lead_score_rules" ADD CONSTRAINT "crm_lead_score_rules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead_score_rules" ADD CONSTRAINT "crm_lead_score_rules_source_id_crm_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crm_lead_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead_sources" ADD CONSTRAINT "crm_lead_sources_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_source_id_crm_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crm_lead_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_lead_score_rules_company_idx" ON "crm_lead_score_rules" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_lead_sources_name_uidx" ON "crm_lead_sources" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "crm_leads_newest_idx" ON "crm_leads" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_leads_status_idx" ON "crm_leads" USING btree ("company_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_leads_owner_idx" ON "crm_leads" USING btree ("company_id","owner_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_leads_email_idx" ON "crm_leads" USING btree ("company_id","email");--> statement-breakpoint
CREATE INDEX "crm_leads_phone_idx" ON "crm_leads" USING btree ("company_id","phone");--> statement-breakpoint
-- One index answers the typed search over a lead; it is written exactly as the query writes it.
CREATE INDEX "crm_leads_search_trgm_idx" ON "crm_leads" USING gin ((coalesce("name", '') || ' ' || coalesce("business_name", '') || ' ' || coalesce("email", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("interest", '')) gin_trgm_ops);
