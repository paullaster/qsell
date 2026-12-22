ALTER TABLE "petty_cash_vouchers" DROP CONSTRAINT "petty_cash_vouchers_approver_chk";--> statement-breakpoint
ALTER TABLE "supplier_invoices" DROP CONSTRAINT "supplier_invoices_four_eyes_chk";--> statement-breakpoint
ALTER TABLE "vendor_advance_payments" DROP CONSTRAINT "vendor_advance_payments_approver_chk";--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" DROP CONSTRAINT "vendor_payment_vouchers_approver_chk";
--> statement-breakpoint
-- The writer approves their own document only when the company's approval workflow let them: a workflow step decided it and recorded the approval.
CREATE FUNCTION document_approver_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF j->>'approved_by' IS NULL THEN RETURN NEW; END IF;
  FOREACH col IN ARRAY TG_ARGV[1:] LOOP
    IF j->>col IS NOT DISTINCT FROM j->>'approved_by' THEN
      IF EXISTS (
        SELECT 1 FROM approval_requests r
        JOIN approval_entries e ON e.request_id = r.id
        WHERE r.document_kind = TG_ARGV[0] AND r.document_id = j->>'id' AND r.status = 'approved'
          AND e.status = 'approved' AND e.approver_user_id::text = j->>'approved_by'
      ) THEN
        CONTINUE;
      END IF;
      RAISE EXCEPTION 'The person who wrote this document may not approve it unless the approval workflow allows it' USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_approver_chk';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER vendor_payment_vouchers_approver_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "vendor_payment_vouchers" FOR EACH ROW EXECUTE FUNCTION document_approver_guard('vendor_payment', 'created_by');--> statement-breakpoint
CREATE TRIGGER vendor_advance_payments_approver_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "vendor_advance_payments" FOR EACH ROW EXECUTE FUNCTION document_approver_guard('vendor_advance', 'created_by');--> statement-breakpoint
CREATE TRIGGER petty_cash_vouchers_approver_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "petty_cash_vouchers" FOR EACH ROW EXECUTE FUNCTION document_approver_guard('petty_cash_voucher', 'created_by');--> statement-breakpoint
CREATE TRIGGER supplier_invoices_approver_guard BEFORE INSERT OR UPDATE OF approved_by, linked_by, matched_by ON "supplier_invoices" FOR EACH ROW EXECUTE FUNCTION document_approver_guard('vendor_invoice', 'linked_by', 'matched_by');--> statement-breakpoint
CREATE OR REPLACE FUNCTION po_approver_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by IS NOT DISTINCT FROM NEW.created_by
     AND NOT COALESCE((SELECT v.writer_may_approve_orders FROM vendor_settings v WHERE v.company_id = NEW.company_id), false)
     AND NOT EXISTS (
       SELECT 1 FROM approval_requests r JOIN approval_entries e ON e.request_id = r.id
       WHERE r.document_kind = 'vendor_po' AND r.document_id = NEW.id::text AND r.status = 'approved'
         AND e.status = 'approved' AND e.approver_user_id::text = NEW.approved_by
     ) THEN
    RAISE EXCEPTION 'The person who wrote a purchase order may not approve it' USING ERRCODE = '23514', CONSTRAINT = 'purchase_orders_approver_chk';
  END IF;
  RETURN NEW;
END $$;
