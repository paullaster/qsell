CREATE TABLE "crm_channel_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"name" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets_sealed" jsonb,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_error" text,
	"last_template_sync_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_channel_accounts_channel_chk" CHECK ("crm_channel_accounts"."channel" IN ('whatsapp', 'telegram', 'messenger', 'instagram'))
);
--> statement-breakpoint
CREATE TABLE "crm_message_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" bigint NOT NULL,
	"media_asset_id" text NOT NULL,
	"kind" text NOT NULL,
	"caption" text
);
--> statement-breakpoint
CREATE TABLE "crm_message_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"category" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_messages" ADD COLUMN "kind" text DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_channel_accounts" ADD CONSTRAINT "crm_channel_accounts_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_message_attachments" ADD CONSTRAINT "crm_message_attachments_message_id_crm_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."crm_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_message_templates" ADD CONSTRAINT "crm_message_templates_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_channel_accounts_uidx" ON "crm_channel_accounts" USING btree ("company_id","channel");--> statement-breakpoint
CREATE INDEX "crm_message_attachments_idx" ON "crm_message_attachments" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_message_templates_uidx" ON "crm_message_templates" USING btree ("company_id","channel","name","language");--> statement-breakpoint
CREATE INDEX "crm_message_templates_status_idx" ON "crm_message_templates" USING btree ("company_id","channel","status");--> statement-breakpoint
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_kind_chk" CHECK ("crm_messages"."kind" IN ('text', 'template', 'image', 'other'));