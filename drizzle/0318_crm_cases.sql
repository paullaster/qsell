CREATE TABLE "crm_case_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_case_links_kind_chk" CHECK ("crm_case_links"."kind" IN ('return_request', 'credit_note'))
);
--> statement-breakpoint
CREATE TABLE "crm_case_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"channel" text,
	"body" text NOT NULL,
	"author_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_case_notes_direction_chk" CHECK ("crm_case_notes"."direction" IN ('in', 'out', 'internal')),
	CONSTRAINT "crm_case_notes_body_chk" CHECK (length(btrim("crm_case_notes"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_case_priorities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rank" integer NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_case_priorities_default_chk" CHECK (NOT "crm_case_priorities"."is_default" OR "crm_case_priorities"."is_active"),
	CONSTRAINT "crm_case_priorities_rank_chk" CHECK ("crm_case_priorities"."rank" BETWEEN 1 AND 99)
);
--> statement-breakpoint
CREATE TABLE "crm_case_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_case_types_name_chk" CHECK (length(btrim("crm_case_types"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"contact_id" uuid,
	"subject" text NOT NULL,
	"description" text,
	"type_id" uuid NOT NULL,
	"priority_id" uuid NOT NULL,
	"queue_id" uuid NOT NULL,
	"owner_id" text,
	"channel" text DEFAULT 'staff' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"hold_reason" text,
	"order_id" text,
	"product_id" text,
	"resolution_code_id" uuid,
	"resolution_note" text,
	"reopened_count" integer DEFAULT 0 NOT NULL,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_cases_status_chk" CHECK ("crm_cases"."status" IN ('new', 'open', 'waiting_customer', 'waiting_internal', 'on_hold', 'resolved', 'closed')),
	CONSTRAINT "crm_cases_channel_chk" CHECK ("crm_cases"."channel" IN ('phone', 'whatsapp', 'sms', 'email', 'web', 'walk_in', 'staff', 'system')),
	CONSTRAINT "crm_cases_subject_chk" CHECK (length(btrim("crm_cases"."subject")) > 0),
	CONSTRAINT "crm_cases_hold_chk" CHECK (("crm_cases"."status" = 'on_hold') = ("crm_cases"."hold_reason" IS NOT NULL)),
	CONSTRAINT "crm_cases_resolved_chk" CHECK ("crm_cases"."status" NOT IN ('resolved', 'closed') OR "crm_cases"."resolution_code_id" IS NOT NULL),
	CONSTRAINT "crm_cases_closed_chk" CHECK (("crm_cases"."status" = 'closed') = ("crm_cases"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_queue_members" (
	"queue_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_queues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_queues_default_chk" CHECK (NOT "crm_queues"."is_default" OR "crm_queues"."is_active")
);
--> statement-breakpoint
CREATE TABLE "crm_resolution_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_resolution_codes_name_chk" CHECK (length(btrim("crm_resolution_codes"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_case_links" ADD CONSTRAINT "crm_case_links_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_case_links" ADD CONSTRAINT "crm_case_links_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_case_notes" ADD CONSTRAINT "crm_case_notes_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_case_notes" ADD CONSTRAINT "crm_case_notes_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_case_priorities" ADD CONSTRAINT "crm_case_priorities_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_case_types" ADD CONSTRAINT "crm_case_types_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_type_id_crm_case_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."crm_case_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_priority_id_crm_case_priorities_id_fk" FOREIGN KEY ("priority_id") REFERENCES "public"."crm_case_priorities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_queue_id_crm_queues_id_fk" FOREIGN KEY ("queue_id") REFERENCES "public"."crm_queues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_cases" ADD CONSTRAINT "crm_cases_resolution_code_id_crm_resolution_codes_id_fk" FOREIGN KEY ("resolution_code_id") REFERENCES "public"."crm_resolution_codes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_queue_members" ADD CONSTRAINT "crm_queue_members_queue_id_crm_queues_id_fk" FOREIGN KEY ("queue_id") REFERENCES "public"."crm_queues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_queues" ADD CONSTRAINT "crm_queues_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_resolution_codes" ADD CONSTRAINT "crm_resolution_codes_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_case_links_uidx" ON "crm_case_links" USING btree ("case_id","kind","ref_id");--> statement-breakpoint
CREATE INDEX "crm_case_links_ref_idx" ON "crm_case_links" USING btree ("kind","ref_id");--> statement-breakpoint
CREATE INDEX "crm_case_notes_case_idx" ON "crm_case_notes" USING btree ("case_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_case_priorities_name_uidx" ON "crm_case_priorities" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_case_priorities_one_default_uidx" ON "crm_case_priorities" USING btree ("company_id") WHERE "crm_case_priorities"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "crm_case_types_name_uidx" ON "crm_case_types" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_cases_number_uidx" ON "crm_cases" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "crm_cases_newest_idx" ON "crm_cases" USING btree ("company_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_cases_queue_idx" ON "crm_cases" USING btree ("company_id","queue_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_cases_owner_idx" ON "crm_cases" USING btree ("company_id","owner_id","status");--> statement-breakpoint
CREATE INDEX "crm_cases_customer_idx" ON "crm_cases" USING btree ("company_id","customer_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_cases_order_idx" ON "crm_cases" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_queue_members_uidx" ON "crm_queue_members" USING btree ("queue_id","user_id");--> statement-breakpoint
CREATE INDEX "crm_queue_members_user_idx" ON "crm_queue_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_queues_name_uidx" ON "crm_queues" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_queues_one_default_uidx" ON "crm_queues" USING btree ("company_id") WHERE "crm_queues"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "crm_resolution_codes_name_uidx" ON "crm_resolution_codes" USING btree ("company_id",lower("name"));--> statement-breakpoint
-- One index answers the typed search over a case; it is written exactly as the query writes it.
CREATE INDEX "crm_cases_search_trgm_idx" ON "crm_cases" USING gin ((coalesce("number", '') || ' ' || coalesce("subject", '')) gin_trgm_ops);
--> statement-breakpoint
-- What was said on a case is only added to.
CREATE TRIGGER crm_case_notes_append_only BEFORE UPDATE OR DELETE ON "crm_case_notes" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
