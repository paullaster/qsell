ALTER TABLE "crm_settings" ADD COLUMN "web_chat_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "web_chat_greeting" text;