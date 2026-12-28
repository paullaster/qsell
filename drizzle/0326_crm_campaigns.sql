CREATE TABLE "crm_campaign_sends" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crm_campaign_sends_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"campaign_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"address" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"sent_at" timestamp with time zone,
	CONSTRAINT "crm_campaign_sends_status_chk" CHECK ("crm_campaign_sends"."status" IN ('queued', 'sending', 'sent', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "crm_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"channel" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"subject" text,
	"body" text,
	"footer" text,
	"whatsapp_template_id" uuid,
	"whatsapp_params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"audience" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"send_at" timestamp with time zone,
	"audience_count" integer,
	"launched_by" text,
	"launched_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_campaigns_channel_chk" CHECK ("crm_campaigns"."channel" IN ('sms', 'email', 'whatsapp')),
	CONSTRAINT "crm_campaigns_status_chk" CHECK ("crm_campaigns"."status" IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled')),
	CONSTRAINT "crm_campaigns_name_chk" CHECK (length(btrim("crm_campaigns"."name")) > 0),
	CONSTRAINT "crm_campaigns_content_chk" CHECK (("crm_campaigns"."channel" = 'whatsapp' AND "crm_campaigns"."whatsapp_template_id" IS NOT NULL) OR ("crm_campaigns"."channel" <> 'whatsapp' AND "crm_campaigns"."body" IS NOT NULL AND length(btrim("crm_campaigns"."body")) > 0)),
	CONSTRAINT "crm_campaigns_subject_chk" CHECK ("crm_campaigns"."channel" <> 'email' OR ("crm_campaigns"."subject" IS NOT NULL AND length(btrim("crm_campaigns"."subject")) > 0))
);
--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "broadcast_per_minute" integer;--> statement-breakpoint
ALTER TABLE "crm_campaign_sends" ADD CONSTRAINT "crm_campaign_sends_campaign_id_crm_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."crm_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_campaign_sends" ADD CONSTRAINT "crm_campaign_sends_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_campaign_sends" ADD CONSTRAINT "crm_campaign_sends_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_campaign_sends" ADD CONSTRAINT "crm_campaign_sends_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_whatsapp_template_id_crm_message_templates_id_fk" FOREIGN KEY ("whatsapp_template_id") REFERENCES "public"."crm_message_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_campaign_sends_address_uidx" ON "crm_campaign_sends" USING btree ("campaign_id","address");--> statement-breakpoint
CREATE INDEX "crm_campaign_sends_queue_idx" ON "crm_campaign_sends" USING btree ("campaign_id","status","id");--> statement-breakpoint
CREATE INDEX "crm_campaigns_list_idx" ON "crm_campaigns" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_campaigns_due_idx" ON "crm_campaigns" USING btree ("status","send_at");--> statement-breakpoint
ALTER TABLE "crm_settings" ADD CONSTRAINT "crm_settings_broadcast_chk" CHECK ("crm_settings"."broadcast_per_minute" IS NULL OR "crm_settings"."broadcast_per_minute" BETWEEN 1 AND 5000);