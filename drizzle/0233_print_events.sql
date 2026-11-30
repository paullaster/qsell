CREATE TABLE "document_print_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_print_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"document_kind" text NOT NULL,
	"document_id" text NOT NULL,
	"document_number" text NOT NULL,
	"copy_no" integer NOT NULL,
	"batch_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"printer_type" text NOT NULL,
	"printer_name" text DEFAULT '' NOT NULL,
	"paper_label" text NOT NULL,
	"printed_by" text NOT NULL,
	"printed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_print_events_copy_chk" CHECK ("document_print_events"."copy_no" >= 1),
	CONSTRAINT "document_print_events_channel_chk" CHECK ("document_print_events"."channel" IN ('print','download','email'))
);
--> statement-breakpoint
ALTER TABLE "document_print_events" ADD CONSTRAINT "document_print_events_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_print_events_doc_copy_uidx" ON "document_print_events" USING btree ("company_id","document_kind","document_id","copy_no");--> statement-breakpoint
CREATE INDEX "document_print_events_company_time_idx" ON "document_print_events" USING btree ("company_id","printed_at","id");--> statement-breakpoint
CREATE INDEX "document_print_events_user_idx" ON "document_print_events" USING btree ("company_id","printed_by","printed_at");--> statement-breakpoint
CREATE FUNCTION document_print_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A printout record cannot be changed or removed.';
END;
$$;--> statement-breakpoint
CREATE TRIGGER document_print_events_guard_trg BEFORE UPDATE OR DELETE ON document_print_events FOR EACH ROW EXECUTE FUNCTION document_print_events_guard();
