ALTER TABLE "purchase_orders" DROP CONSTRAINT "purchase_orders_approver_chk";--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "writer_may_approve_orders" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE FUNCTION po_approver_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by IS NOT DISTINCT FROM NEW.created_by
     AND NOT COALESCE((SELECT v.writer_may_approve_orders FROM vendor_settings v WHERE v.company_id = NEW.company_id), false) THEN
    RAISE EXCEPTION 'The person who wrote a purchase order may not approve it' USING ERRCODE = '23514', CONSTRAINT = 'purchase_orders_approver_chk';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER purchase_orders_approver_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "purchase_orders" FOR EACH ROW EXECUTE FUNCTION po_approver_guard();
