CREATE TABLE "crm_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"contact_id" uuid,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"evidence" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_consents_channel_chk" CHECK ("crm_consents"."channel" IN ('whatsapp', 'sms', 'email', 'phone')),
	CONSTRAINT "crm_consents_status_chk" CHECK ("crm_consents"."status" IN ('granted', 'withdrawn')),
	CONSTRAINT "crm_consents_source_chk" CHECK ("crm_consents"."source" IN ('in_person', 'form', 'message', 'phone_call', 'import', 'customer_reply'))
);
--> statement-breakpoint
CREATE TABLE "crm_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"job_title" text,
	"email" text,
	"phone" text,
	"preferred_channel" text,
	"is_main" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_contacts_name_chk" CHECK (length(btrim("crm_contacts"."name")) > 0),
	CONSTRAINT "crm_contacts_channel_chk" CHECK ("crm_contacts"."preferred_channel" IS NULL OR "crm_contacts"."preferred_channel" IN ('whatsapp', 'sms', 'email', 'phone')),
	CONSTRAINT "crm_contacts_main_active_chk" CHECK (NOT "crm_contacts"."is_main" OR "crm_contacts"."is_active")
);
--> statement-breakpoint
CREATE TABLE "crm_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"record_scope" text DEFAULT 'own' NOT NULL,
	"quiet_from" text,
	"quiet_to" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_settings_scope_chk" CHECK ("crm_settings"."record_scope" IN ('own', 'team', 'all')),
	CONSTRAINT "crm_settings_quiet_chk" CHECK (("crm_settings"."quiet_from" IS NULL) = ("crm_settings"."quiet_to" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_timeline_events" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crm_timeline_events_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"customer_id" uuid,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"actor_id" text NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_timeline_summary_chk" CHECK (length(btrim("crm_timeline_events"."summary")) > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_consents" ADD CONSTRAINT "crm_consents_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_consents" ADD CONSTRAINT "crm_consents_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_consents" ADD CONSTRAINT "crm_consents_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_settings" ADD CONSTRAINT "crm_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_timeline_events" ADD CONSTRAINT "crm_timeline_events_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_timeline_events" ADD CONSTRAINT "crm_timeline_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_consents_current_idx" ON "crm_consents" USING btree ("company_id","customer_id","channel","recorded_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_contacts_customer_idx" ON "crm_contacts" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "crm_contacts_newest_idx" ON "crm_contacts" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_contacts_one_main_uidx" ON "crm_contacts" USING btree ("customer_id") WHERE "crm_contacts"."is_main" AND "crm_contacts"."is_active";--> statement-breakpoint
CREATE INDEX "crm_timeline_subject_idx" ON "crm_timeline_events" USING btree ("company_id","subject_type","subject_id","seq" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_timeline_customer_idx" ON "crm_timeline_events" USING btree ("company_id","customer_id","seq" DESC NULLS LAST);--> statement-breakpoint
-- One index answers the typed search over a contact; it is written exactly as the query writes it.
CREATE INDEX "crm_contacts_search_trgm_idx" ON "crm_contacts" USING gin ((coalesce("name", '') || ' ' || coalesce("job_title", '') || ' ' || coalesce("email", '') || ' ' || coalesce("phone", '')) gin_trgm_ops);
--> statement-breakpoint
-- Consents and the timeline are only added to: a withdrawal is a new row, and nothing is edited or removed.
CREATE TRIGGER crm_consents_append_only BEFORE UPDATE OR DELETE ON "crm_consents" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER crm_timeline_events_append_only BEFORE UPDATE OR DELETE ON "crm_timeline_events" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
