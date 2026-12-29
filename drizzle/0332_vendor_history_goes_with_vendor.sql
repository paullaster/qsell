ALTER TABLE "vendor_events" DROP CONSTRAINT "vendor_events_vendor_id_vendors_id_fk";
--> statement-breakpoint
ALTER TABLE "vendor_events" ADD CONSTRAINT "vendor_events_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
DROP TRIGGER vendor_events_append_only ON "vendor_events";--> statement-breakpoint
CREATE FUNCTION vendor_events_guard() RETURNS trigger AS $$
BEGIN
  -- History is never changed, and never deleted on its own. It goes only when its vendor has just been deleted
  -- (a vendor with no vendor number and no record anywhere else): then the parent row is already gone.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM vendors WHERE id = OLD.vendor_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER vendor_events_append_only BEFORE UPDATE OR DELETE ON "vendor_events" FOR EACH ROW EXECUTE FUNCTION vendor_events_guard();
