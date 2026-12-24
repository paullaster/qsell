ALTER TABLE "vendor_settings" ADD COLUMN "writer_may_approve_vouchers" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_settings" ADD COLUMN "writer_may_approve_advances" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Where the company lets the writer approve their own payment vouchers or advances, the guard lets it through.
CREATE OR REPLACE FUNCTION document_approver_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF j->>'approved_by' IS NULL THEN RETURN NEW; END IF;
  IF (TG_ARGV[0] = 'vendor_payment' AND COALESCE((SELECT v.writer_may_approve_vouchers FROM vendor_settings v WHERE v.company_id::text = j->>'company_id'), false))
     OR (TG_ARGV[0] = 'vendor_advance' AND COALESCE((SELECT v.writer_may_approve_advances FROM vendor_settings v WHERE v.company_id::text = j->>'company_id'), false)) THEN
    RETURN NEW;
  END IF;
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
      RAISE EXCEPTION 'The person who wrote this document may not approve it unless the company allows it' USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_approver_chk';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
