CREATE TABLE "approval_step_uses" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"used_by" text,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_step_uses" ADD CONSTRAINT "approval_step_uses_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE OR REPLACE FUNCTION control_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  decider text := j->>TG_ARGV[1];
  company text := COALESCE(j->>'company_id', (SELECT p.company_id::text FROM purchase_orders p WHERE p.id::text = j->>'po_id'));
  kind text := CASE TG_ARGV[0]
    WHEN 'contract_writer_approves' THEN 'vendor_contract'
    WHEN 'credit_memo_picker_approves' THEN 'vendor_credit_memo'
    WHEN 'bank_change_same_person' THEN 'vendor_bank_change'
    WHEN 'petty_replenishment_writer_approves' THEN 'petty_replenishment'
    WHEN 'po_amendment_proposer_decides' THEN 'po_amendment'
    ELSE NULL END;
  col text;
BEGIN
  IF decider IS NULL THEN RETURN NEW; END IF;
  IF control_relaxed(company, TG_ARGV[0]) THEN RETURN NEW; END IF;
  -- An approval workflow that covers the step gave its approval: the workflow decides, not the rule that the writer may not.
  IF kind IS NOT NULL AND EXISTS (SELECT 1 FROM approval_requests r WHERE r.document_kind = kind AND r.document_id = j->>'id' AND r.status = 'approved') THEN RETURN NEW; END IF;
  FOREACH col IN ARRAY TG_ARGV[2:] LOOP
    IF j->>col IS NOT DISTINCT FROM decider THEN
      RAISE EXCEPTION 'The person who prepared this document may not decide it unless the company allows it' USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_approver_chk';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
