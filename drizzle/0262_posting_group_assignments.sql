CREATE TABLE "posting_group_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"group_key" text,
	"effective_from" date NOT NULL,
	"applied_at" timestamp with time zone,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posting_group_assignments_kind_chk" CHECK ("posting_group_assignments"."kind" IN ('customer','vendor','item','staff'))
);
--> statement-breakpoint
ALTER TABLE "posting_group_assignments" ADD CONSTRAINT "posting_group_assignments_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "posting_group_assignments_date_uidx" ON "posting_group_assignments" USING btree ("company_id","kind","entity_id","effective_from");--> statement-breakpoint
CREATE INDEX "posting_group_assignments_due_idx" ON "posting_group_assignments" USING btree ("company_id","effective_from") WHERE "posting_group_assignments"."applied_at" IS NULL;--> statement-breakpoint
CREATE INDEX "posting_group_assignments_entity_idx" ON "posting_group_assignments" USING btree ("company_id","kind","entity_id","effective_from");--> statement-breakpoint
-- A change of group is kept as it was made: only the moment it was carried out can be filled in, and nothing is removed.
CREATE FUNCTION posting_group_assignments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'posting group assignments are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.kind <> OLD.kind OR NEW.entity_id <> OLD.entity_id OR NEW.group_key IS DISTINCT FROM OLD.group_key
     OR NEW.effective_from <> OLD.effective_from OR NEW.created_by <> OLD.created_by OR NEW.reason IS DISTINCT FROM OLD.reason THEN
    RAISE EXCEPTION 'a posting group assignment cannot be changed; make a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.applied_at IS NOT NULL AND NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
    RAISE EXCEPTION 'a posting group assignment that was carried out stays as it was' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER posting_group_assignments_guard BEFORE UPDATE OR DELETE ON "posting_group_assignments" FOR EACH ROW EXECUTE FUNCTION posting_group_assignments_guard();
