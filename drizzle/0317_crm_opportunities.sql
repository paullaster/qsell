CREATE TABLE "crm_loss_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_loss_reasons_name_chk" CHECK (length(btrim("crm_loss_reasons"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"contact_id" uuid,
	"lead_id" uuid,
	"name" text NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"owner_id" text,
	"expected_value" numeric(14, 2),
	"expected_close" date,
	"source_id" uuid,
	"competitor" text,
	"notes" text,
	"loss_reason_id" uuid,
	"lost_note" text,
	"quote_id" uuid,
	"order_id" text,
	"closed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_opps_status_chk" CHECK ("crm_opportunities"."status" IN ('open', 'won', 'lost')),
	CONSTRAINT "crm_opps_name_chk" CHECK (length(btrim("crm_opportunities"."name")) > 0),
	CONSTRAINT "crm_opps_lost_chk" CHECK (("crm_opportunities"."status" = 'lost') = ("crm_opportunities"."loss_reason_id" IS NOT NULL)),
	CONSTRAINT "crm_opps_won_chk" CHECK ("crm_opportunities"."status" <> 'won' OR "crm_opportunities"."order_id" IS NOT NULL),
	CONSTRAINT "crm_opps_closed_chk" CHECK (("crm_opportunities"."status" = 'open') = ("crm_opportunities"."closed_at" IS NULL)),
	CONSTRAINT "crm_opps_value_chk" CHECK ("crm_opportunities"."expected_value" IS NULL OR "crm_opportunities"."expected_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "crm_opportunity_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"unit_id" uuid,
	"quantity" numeric(14, 3) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "crm_opp_lines_qty_chk" CHECK ("crm_opportunity_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_pipelines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_pipelines_name_chk" CHECK (length(btrim("crm_pipelines"."name")) > 0),
	CONSTRAINT "crm_pipelines_default_active_chk" CHECK (NOT "crm_pipelines"."is_default" OR "crm_pipelines"."is_active")
);
--> statement-breakpoint
CREATE TABLE "crm_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"probability" integer,
	"kind" text DEFAULT 'open' NOT NULL,
	CONSTRAINT "crm_stages_kind_chk" CHECK ("crm_stages"."kind" IN ('open', 'won', 'lost')),
	CONSTRAINT "crm_stages_probability_chk" CHECK ("crm_stages"."probability" IS NULL OR ("crm_stages"."kind" = 'open' AND "crm_stages"."probability" BETWEEN 0 AND 100)),
	CONSTRAINT "crm_stages_name_chk" CHECK (length(btrim("crm_stages"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "idle_deal_days" integer;--> statement-breakpoint
ALTER TABLE "crm_loss_reasons" ADD CONSTRAINT "crm_loss_reasons_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_pipeline_id_crm_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."crm_pipelines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_stage_id_crm_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."crm_stages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_source_id_crm_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crm_lead_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_loss_reason_id_crm_loss_reasons_id_fk" FOREIGN KEY ("loss_reason_id") REFERENCES "public"."crm_loss_reasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_quote_id_sales_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."sales_quotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunity_lines" ADD CONSTRAINT "crm_opportunity_lines_opportunity_id_crm_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."crm_opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunity_lines" ADD CONSTRAINT "crm_opportunity_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunity_lines" ADD CONSTRAINT "crm_opportunity_lines_unit_id_units_of_measure_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units_of_measure"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_pipelines" ADD CONSTRAINT "crm_pipelines_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_stages" ADD CONSTRAINT "crm_stages_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_stages" ADD CONSTRAINT "crm_stages_pipeline_id_crm_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."crm_pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_loss_reasons_name_uidx" ON "crm_loss_reasons" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "crm_opps_newest_idx" ON "crm_opportunities" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_opps_stage_idx" ON "crm_opportunities" USING btree ("company_id","pipeline_id","stage_id","status");--> statement-breakpoint
CREATE INDEX "crm_opps_customer_idx" ON "crm_opportunities" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "crm_opps_owner_idx" ON "crm_opportunities" USING btree ("company_id","owner_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_opps_close_idx" ON "crm_opportunities" USING btree ("company_id","status","expected_close");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_opp_lines_product_uidx" ON "crm_opportunity_lines" USING btree ("opportunity_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_pipelines_name_uidx" ON "crm_pipelines" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_pipelines_one_default_uidx" ON "crm_pipelines" USING btree ("company_id") WHERE "crm_pipelines"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "crm_stages_name_uidx" ON "crm_stages" USING btree ("pipeline_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_stages_closing_uidx" ON "crm_stages" USING btree ("pipeline_id","kind") WHERE "crm_stages"."kind" <> 'open';--> statement-breakpoint
CREATE INDEX "crm_stages_pipeline_idx" ON "crm_stages" USING btree ("pipeline_id","position");--> statement-breakpoint
ALTER TABLE "crm_settings" ADD CONSTRAINT "crm_settings_idle_chk" CHECK ("crm_settings"."idle_deal_days" IS NULL OR "crm_settings"."idle_deal_days" BETWEEN 1 AND 365);