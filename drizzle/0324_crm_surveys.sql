CREATE TABLE "crm_survey_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"contact_id" uuid,
	"case_id" uuid,
	"secret_hash" text NOT NULL,
	"channel" text NOT NULL,
	"questions" jsonb NOT NULL,
	"intro" text,
	"status" text DEFAULT 'sent' NOT NULL,
	"error" text,
	"expires_at" timestamp with time zone,
	"sent_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_survey_invites_status_chk" CHECK ("crm_survey_invites"."status" IN ('sent', 'answered', 'failed')),
	CONSTRAINT "crm_survey_invites_channel_chk" CHECK ("crm_survey_invites"."channel" IN ('sms', 'email', 'link'))
);
--> statement-breakpoint
CREATE TABLE "crm_survey_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"type" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_survey_questions_type_chk" CHECK ("crm_survey_questions"."type" IN ('rating', 'nps', 'yes_no', 'choice', 'text')),
	CONSTRAINT "crm_survey_questions_weight_chk" CHECK ("crm_survey_questions"."weight" BETWEEN 0 AND 100),
	CONSTRAINT "crm_survey_questions_text_chk" CHECK (length(btrim("crm_survey_questions"."text")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"invite_id" uuid,
	"customer_id" uuid,
	"lead_id" uuid,
	"case_id" uuid,
	"respondent" text NOT NULL,
	"answered_by" text,
	"questions" jsonb NOT NULL,
	"answers" jsonb NOT NULL,
	"kind" text NOT NULL,
	"score_percent" integer,
	"passed" boolean,
	"nps" integer,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_survey_responses_respondent_chk" CHECK ("crm_survey_responses"."respondent" IN ('customer', 'staff')),
	CONSTRAINT "crm_survey_responses_subject_chk" CHECK ("crm_survey_responses"."customer_id" IS NOT NULL OR "crm_survey_responses"."lead_id" IS NOT NULL),
	CONSTRAINT "crm_survey_responses_nps_chk" CHECK ("crm_survey_responses"."nps" IS NULL OR "crm_survey_responses"."nps" BETWEEN 0 AND 10),
	CONSTRAINT "crm_survey_responses_score_chk" CHECK ("crm_survey_responses"."score_percent" IS NULL OR "crm_survey_responses"."score_percent" BETWEEN 0 AND 100),
	CONSTRAINT "crm_survey_responses_who_chk" CHECK (("crm_survey_responses"."respondent" = 'customer') = ("crm_survey_responses"."invite_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_survey_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"intro" text,
	"invitation_text" text,
	"pass_percent" integer,
	"alert_at_or_below_percent" integer,
	"link_days" integer,
	"send_on_case_resolved" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_survey_templates_kind_chk" CHECK ("crm_survey_templates"."kind" IN ('survey', 'assessment')),
	CONSTRAINT "crm_survey_templates_name_chk" CHECK (length(btrim("crm_survey_templates"."name")) > 0),
	CONSTRAINT "crm_survey_templates_pct_chk" CHECK (("crm_survey_templates"."pass_percent" IS NULL OR "crm_survey_templates"."pass_percent" BETWEEN 1 AND 100) AND ("crm_survey_templates"."alert_at_or_below_percent" IS NULL OR "crm_survey_templates"."alert_at_or_below_percent" BETWEEN 0 AND 99)),
	CONSTRAINT "crm_survey_templates_days_chk" CHECK ("crm_survey_templates"."link_days" IS NULL OR "crm_survey_templates"."link_days" BETWEEN 1 AND 365),
	CONSTRAINT "crm_survey_templates_auto_chk" CHECK (NOT "crm_survey_templates"."send_on_case_resolved" OR "crm_survey_templates"."kind" = 'survey')
);
--> statement-breakpoint
ALTER TABLE "crm_survey_invites" ADD CONSTRAINT "crm_survey_invites_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_invites" ADD CONSTRAINT "crm_survey_invites_template_id_crm_survey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."crm_survey_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_invites" ADD CONSTRAINT "crm_survey_invites_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_invites" ADD CONSTRAINT "crm_survey_invites_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_invites" ADD CONSTRAINT "crm_survey_invites_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_questions" ADD CONSTRAINT "crm_survey_questions_template_id_crm_survey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."crm_survey_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_template_id_crm_survey_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."crm_survey_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_invite_id_crm_survey_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."crm_survey_invites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_responses" ADD CONSTRAINT "crm_survey_responses_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_survey_templates" ADD CONSTRAINT "crm_survey_templates_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_survey_invites_hash_uidx" ON "crm_survey_invites" USING btree ("secret_hash");--> statement-breakpoint
CREATE INDEX "crm_survey_invites_customer_idx" ON "crm_survey_invites" USING btree ("company_id","customer_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_survey_invites_case_idx" ON "crm_survey_invites" USING btree ("case_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_survey_questions_pos_uidx" ON "crm_survey_questions" USING btree ("template_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_survey_responses_invite_uidx" ON "crm_survey_responses" USING btree ("invite_id") WHERE "crm_survey_responses"."invite_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "crm_survey_responses_template_idx" ON "crm_survey_responses" USING btree ("company_id","template_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_survey_responses_customer_idx" ON "crm_survey_responses" USING btree ("customer_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_survey_templates_name_uidx" ON "crm_survey_templates" USING btree ("company_id",lower("name"));--> statement-breakpoint
-- A response is only added to: a customer cannot answer twice, and an answer is never changed.
CREATE TRIGGER crm_survey_responses_append_only BEFORE UPDATE OR DELETE ON "crm_survey_responses" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
