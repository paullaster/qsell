CREATE TABLE "crm_calendar_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"day" date NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_calendar_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"from_minute" integer NOT NULL,
	"to_minute" integer NOT NULL,
	CONSTRAINT "crm_calendar_hours_chk" CHECK ("crm_calendar_hours"."weekday" BETWEEN 1 AND 7 AND "crm_calendar_hours"."from_minute" >= 0 AND "crm_calendar_hours"."to_minute" <= 1440 AND "crm_calendar_hours"."from_minute" < "crm_calendar_hours"."to_minute")
);
--> statement-breakpoint
CREATE TABLE "crm_calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"always_open" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_calendars_default_chk" CHECK (NOT "crm_calendars"."is_default" OR "crm_calendars"."is_active"),
	CONSTRAINT "crm_calendars_name_chk" CHECK (length(btrim("crm_calendars"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_sla_clocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"calendar_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_seconds" integer NOT NULL,
	"warn_percent" integer,
	"state" text DEFAULT 'running' NOT NULL,
	"elapsed_seconds" integer DEFAULT 0 NOT NULL,
	"run_started_at" timestamp with time zone,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"met_at" timestamp with time zone,
	"met_elapsed_seconds" integer,
	"warned_at" timestamp with time zone,
	"breached_at" timestamp with time zone,
	"escalation_level" integer DEFAULT 0 NOT NULL,
	"restarts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "crm_sla_clocks_state_chk" CHECK ("crm_sla_clocks"."state" IN ('running', 'paused', 'met')),
	CONSTRAINT "crm_sla_clocks_kind_chk" CHECK ("crm_sla_clocks"."kind" IN ('first_response', 'resolution')),
	CONSTRAINT "crm_sla_clocks_run_chk" CHECK (("crm_sla_clocks"."state" = 'running') = ("crm_sla_clocks"."run_started_at" IS NOT NULL)),
	CONSTRAINT "crm_sla_clocks_met_chk" CHECK (("crm_sla_clocks"."state" = 'met') = ("crm_sla_clocks"."met_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_sla_escalations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at_percent" integer NOT NULL,
	"action" text NOT NULL,
	"priority_id" uuid,
	"queue_id" uuid,
	CONSTRAINT "crm_sla_escalations_kind_chk" CHECK ("crm_sla_escalations"."kind" IN ('first_response', 'resolution')),
	CONSTRAINT "crm_sla_escalations_pct_chk" CHECK ("crm_sla_escalations"."at_percent" BETWEEN 100 AND 1000),
	CONSTRAINT "crm_sla_escalations_action_chk" CHECK (("crm_sla_escalations"."action" = 'flag' AND "crm_sla_escalations"."priority_id" IS NULL AND "crm_sla_escalations"."queue_id" IS NULL) OR ("crm_sla_escalations"."action" = 'raise_priority' AND "crm_sla_escalations"."priority_id" IS NOT NULL AND "crm_sla_escalations"."queue_id" IS NULL) OR ("crm_sla_escalations"."action" = 'move_queue' AND "crm_sla_escalations"."queue_id" IS NOT NULL AND "crm_sla_escalations"."priority_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "crm_sla_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crm_sla_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"event" text NOT NULL,
	"detail" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_sla_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"calendar_id" uuid NOT NULL,
	"priority_id" uuid,
	"type_id" uuid,
	"rank" integer DEFAULT 100 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_sla_policies_name_chk" CHECK (length(btrim("crm_sla_policies"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_sla_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"minutes" integer NOT NULL,
	"warn_percent" integer,
	CONSTRAINT "crm_sla_targets_kind_chk" CHECK ("crm_sla_targets"."kind" IN ('first_response', 'resolution')),
	CONSTRAINT "crm_sla_targets_minutes_chk" CHECK ("crm_sla_targets"."minutes" BETWEEN 1 AND 525600),
	CONSTRAINT "crm_sla_targets_warn_chk" CHECK ("crm_sla_targets"."warn_percent" IS NULL OR "crm_sla_targets"."warn_percent" BETWEEN 1 AND 99)
);
--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "sla_pause_customer" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "sla_pause_hold" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_settings" ADD COLUMN "sla_pause_internal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_calendar_holidays" ADD CONSTRAINT "crm_calendar_holidays_calendar_id_crm_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."crm_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calendar_hours" ADD CONSTRAINT "crm_calendar_hours_calendar_id_crm_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."crm_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_calendars" ADD CONSTRAINT "crm_calendars_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_clocks" ADD CONSTRAINT "crm_sla_clocks_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_clocks" ADD CONSTRAINT "crm_sla_clocks_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_clocks" ADD CONSTRAINT "crm_sla_clocks_policy_id_crm_sla_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."crm_sla_policies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_clocks" ADD CONSTRAINT "crm_sla_clocks_calendar_id_crm_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."crm_calendars"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_escalations" ADD CONSTRAINT "crm_sla_escalations_policy_id_crm_sla_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."crm_sla_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_escalations" ADD CONSTRAINT "crm_sla_escalations_priority_id_crm_case_priorities_id_fk" FOREIGN KEY ("priority_id") REFERENCES "public"."crm_case_priorities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_escalations" ADD CONSTRAINT "crm_sla_escalations_queue_id_crm_queues_id_fk" FOREIGN KEY ("queue_id") REFERENCES "public"."crm_queues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_events" ADD CONSTRAINT "crm_sla_events_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_events" ADD CONSTRAINT "crm_sla_events_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_policies" ADD CONSTRAINT "crm_sla_policies_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_policies" ADD CONSTRAINT "crm_sla_policies_calendar_id_crm_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."crm_calendars"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_policies" ADD CONSTRAINT "crm_sla_policies_priority_id_crm_case_priorities_id_fk" FOREIGN KEY ("priority_id") REFERENCES "public"."crm_case_priorities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_policies" ADD CONSTRAINT "crm_sla_policies_type_id_crm_case_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."crm_case_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sla_targets" ADD CONSTRAINT "crm_sla_targets_policy_id_crm_sla_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."crm_sla_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_calendar_holidays_uidx" ON "crm_calendar_holidays" USING btree ("calendar_id","day");--> statement-breakpoint
CREATE INDEX "crm_calendar_hours_idx" ON "crm_calendar_hours" USING btree ("calendar_id","weekday");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_calendars_name_uidx" ON "crm_calendars" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_calendars_one_default_uidx" ON "crm_calendars" USING btree ("company_id") WHERE "crm_calendars"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sla_clocks_case_uidx" ON "crm_sla_clocks" USING btree ("case_id","kind");--> statement-breakpoint
CREATE INDEX "crm_sla_clocks_running_idx" ON "crm_sla_clocks" USING btree ("state","run_started_at");--> statement-breakpoint
CREATE INDEX "crm_sla_clocks_company_idx" ON "crm_sla_clocks" USING btree ("company_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sla_escalations_uidx" ON "crm_sla_escalations" USING btree ("policy_id","kind","at_percent");--> statement-breakpoint
CREATE INDEX "crm_sla_events_case_idx" ON "crm_sla_events" USING btree ("case_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sla_policies_name_uidx" ON "crm_sla_policies" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "crm_sla_policies_company_idx" ON "crm_sla_policies" USING btree ("company_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sla_targets_uidx" ON "crm_sla_targets" USING btree ("policy_id","kind");--> statement-breakpoint
CREATE TRIGGER crm_sla_events_append_only BEFORE UPDATE OR DELETE ON "crm_sla_events" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
