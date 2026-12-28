CREATE TABLE "crm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid,
	"lead_id" uuid,
	"contact_id" uuid,
	"case_id" uuid,
	"direction" text NOT NULL,
	"result" text NOT NULL,
	"number" text,
	"started_at" timestamp with time zone NOT NULL,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"logged_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_calls_direction_chk" CHECK ("crm_calls"."direction" IN ('in', 'out')),
	CONSTRAINT "crm_calls_result_chk" CHECK ("crm_calls"."result" IN ('reached', 'no_answer', 'voicemail', 'busy', 'wrong_number')),
	CONSTRAINT "crm_calls_subject_chk" CHECK (("crm_calls"."customer_id" IS NULL) <> ("crm_calls"."lead_id" IS NULL)),
	CONSTRAINT "crm_calls_duration_chk" CHECK ("crm_calls"."duration_seconds" BETWEEN 0 AND 86400),
	CONSTRAINT "crm_calls_contact_chk" CHECK ("crm_calls"."contact_id" IS NULL OR "crm_calls"."customer_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD COLUMN "client_key" text;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD COLUMN "client_time" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD COLUMN "received_offline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_calls" ADD CONSTRAINT "crm_calls_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calls" ADD CONSTRAINT "crm_calls_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calls" ADD CONSTRAINT "crm_calls_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calls" ADD CONSTRAINT "crm_calls_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calls" ADD CONSTRAINT "crm_calls_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_calls_list_idx" ON "crm_calls" USING btree ("company_id","started_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_calls_customer_idx" ON "crm_calls" USING btree ("customer_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_calls_lead_idx" ON "crm_calls" USING btree ("lead_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_survey_responses_client_key_uidx" ON "crm_survey_responses" USING btree ("company_id","answered_by","client_key") WHERE "crm_survey_responses"."client_key" IS NOT NULL;--> statement-breakpoint
CREATE TRIGGER crm_calls_append_only BEFORE UPDATE OR DELETE ON "crm_calls" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
