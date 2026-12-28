CREATE TABLE "crm_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"display_name" text,
	"subject" text,
	"customer_id" uuid,
	"contact_id" uuid,
	"lead_id" uuid,
	"case_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"assigned_to" text,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"unread" integer DEFAULT 0 NOT NULL,
	"opted_out_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_conversations_status_chk" CHECK ("crm_conversations"."status" IN ('open', 'closed')),
	CONSTRAINT "crm_conversations_channel_chk" CHECK ("crm_conversations"."channel" IN ('sms', 'email', 'whatsapp', 'web_chat', 'telegram', 'messenger', 'instagram')),
	CONSTRAINT "crm_conversations_contact_chk" CHECK ("crm_conversations"."contact_id" IS NULL OR "crm_conversations"."customer_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "crm_inbound_addresses" (
	"company_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"secret_hash" text NOT NULL,
	"hint" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crm_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"body" text NOT NULL,
	"provider_message_id" text,
	"status" text NOT NULL,
	"error" text,
	"sent_by" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_messages_direction_chk" CHECK ("crm_messages"."direction" IN ('in', 'out')),
	CONSTRAINT "crm_messages_status_chk" CHECK ("crm_messages"."status" IN ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
	CONSTRAINT "crm_messages_body_chk" CHECK (length(btrim("crm_messages"."body")) > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_inbound_addresses" ADD CONSTRAINT "crm_inbound_addresses_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_conversation_id_crm_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."crm_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_conversations_thread_uidx" ON "crm_conversations" USING btree ("company_id","channel","address");--> statement-breakpoint
CREATE INDEX "crm_conversations_recent_idx" ON "crm_conversations" USING btree ("company_id","status","last_message_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_conversations_owner_idx" ON "crm_conversations" USING btree ("company_id","assigned_to","status");--> statement-breakpoint
CREATE INDEX "crm_conversations_customer_idx" ON "crm_conversations" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_inbound_addresses_uidx" ON "crm_inbound_addresses" USING btree ("company_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_inbound_addresses_hash_uidx" ON "crm_inbound_addresses" USING btree ("secret_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_messages_provider_uidx" ON "crm_messages" USING btree ("company_id","channel","provider_message_id") WHERE "crm_messages"."provider_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "crm_messages_thread_idx" ON "crm_messages" USING btree ("conversation_id","id" DESC NULLS LAST);--> statement-breakpoint
-- What was said is only added to, apart from the delivery state of a message we sent, which the provider reports later.
CREATE FUNCTION crm_messages_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'crm_messages is append-only: DELETE is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.direction IS DISTINCT FROM OLD.direction OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.provider_message_id IS DISTINCT FROM OLD.provider_message_id AND OLD.provider_message_id IS NOT NULL OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at THEN
    RAISE EXCEPTION 'crm_messages is append-only: the words of a message are not changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER crm_messages_guard BEFORE UPDATE OR DELETE ON "crm_messages" FOR EACH ROW EXECUTE FUNCTION crm_messages_guard();
--> statement-breakpoint
CREATE INDEX "crm_conversations_search_trgm_idx" ON "crm_conversations" USING gin ((coalesce("address", '') || ' ' || coalesce("display_name", '') || ' ' || coalesce("subject", '')) gin_trgm_ops);
