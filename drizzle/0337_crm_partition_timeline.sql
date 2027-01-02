-- One helper makes the monthly pieces of any table partitioned by month; the timeline is the first to use it.
CREATE FUNCTION kernel_ensure_month_partitions(parent regclass, from_month date, to_month date) RETURNS integer AS $$
DECLARE
  m date := date_trunc('month', from_month)::date;
  created integer := 0;
  part text;
  base text;
BEGIN
  IF (SELECT relkind FROM pg_class WHERE oid = parent) <> 'p' THEN
    RAISE EXCEPTION '% is not a partitioned table', parent;
  END IF;
  base := (SELECT relname FROM pg_class WHERE oid = parent);
  WHILE m <= date_trunc('month', to_month)::date LOOP
    part := base || '_p' || to_char(m, 'YYYYMM');
    IF to_regclass(quote_ident(part)) IS NULL THEN
      BEGIN
        EXECUTE format('CREATE TABLE %I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
          part, parent, m, (m + interval '1 month')::date);
        created := created + 1;
      EXCEPTION WHEN invalid_object_definition THEN
        -- The month is already held by a wider piece (the history from before the table was cut by month): nothing to make.
        NULL;
      END;
    END IF;
    m := (m + interval '1 month')::date;
  END LOOP;
  RETURN created;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

-- The timeline becomes a table cut by month of `occurred_at`. No row is copied: the table that exists becomes the piece that holds
-- everything up to the end of this month (the history from before), and each month after it gets a piece of its own.
ALTER TABLE "crm_timeline_events" RENAME TO "crm_timeline_events_legacy";--> statement-breakpoint
ALTER TABLE "crm_timeline_events_legacy" ALTER COLUMN "seq" DROP IDENTITY;--> statement-breakpoint
ALTER TABLE "crm_timeline_events_legacy" DROP CONSTRAINT "crm_timeline_events_pkey";--> statement-breakpoint
ALTER TABLE "crm_timeline_events_legacy" DROP CONSTRAINT "crm_timeline_events_company_id_company_settings_id_fk";--> statement-breakpoint
ALTER TABLE "crm_timeline_events_legacy" DROP CONSTRAINT "crm_timeline_events_customer_id_customers_id_fk";--> statement-breakpoint
DROP INDEX "crm_timeline_subject_idx";--> statement-breakpoint
DROP INDEX "crm_timeline_customer_idx";--> statement-breakpoint
DROP TRIGGER "crm_timeline_events_append_only" ON "crm_timeline_events_legacy";--> statement-breakpoint
CREATE SEQUENCE "crm_timeline_events_seq_seq" AS bigint;--> statement-breakpoint
SELECT setval('crm_timeline_events_seq_seq', coalesce((SELECT max("seq") FROM "crm_timeline_events_legacy"), 0) + 1, false);--> statement-breakpoint
CREATE TABLE "crm_timeline_events" (
	"seq" bigint DEFAULT nextval('crm_timeline_events_seq_seq') NOT NULL,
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
	CONSTRAINT "crm_timeline_events_seq_occurred_at_pk" PRIMARY KEY("seq","occurred_at"),
	CONSTRAINT "crm_timeline_summary_chk" CHECK (length(btrim("summary")) > 0)
) PARTITION BY RANGE ("occurred_at");--> statement-breakpoint
ALTER SEQUENCE "crm_timeline_events_seq_seq" OWNED BY "crm_timeline_events"."seq";--> statement-breakpoint
ALTER TABLE "crm_timeline_events" ADD CONSTRAINT "crm_timeline_events_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_timeline_events" ADD CONSTRAINT "crm_timeline_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_timeline_subject_idx" ON "crm_timeline_events" USING btree ("company_id","subject_type","subject_id","seq" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_timeline_customer_idx" ON "crm_timeline_events" USING btree ("company_id","customer_id","seq" DESC NULLS LAST);--> statement-breakpoint
-- The history before: everything older than the first monthly piece. Its check lets the database attach it without reading every row.
DO $$
DECLARE bound date := (date_trunc('month', now()) + interval '1 month')::date;
BEGIN
  EXECUTE format('ALTER TABLE "crm_timeline_events_legacy" ADD CONSTRAINT "crm_timeline_events_legacy_range_chk" CHECK ("occurred_at" < %L)', bound);
  EXECUTE format('ALTER TABLE "crm_timeline_events" ATTACH PARTITION "crm_timeline_events_legacy" FOR VALUES FROM (MINVALUE) TO (%L)', bound);
  PERFORM kernel_ensure_month_partitions('crm_timeline_events'::regclass, bound, (date_trunc('month', now()) + interval '24 months')::date);
END $$;--> statement-breakpoint
-- A row outside every piece lands here rather than failing; the daily job keeps the months ahead.
CREATE TABLE "crm_timeline_events_default" PARTITION OF "crm_timeline_events" DEFAULT;--> statement-breakpoint
-- The timeline is only added to: the database itself refuses to change or remove a row, in every piece.
CREATE TRIGGER crm_timeline_events_append_only BEFORE UPDATE OR DELETE ON "crm_timeline_events" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
