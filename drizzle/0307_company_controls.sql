CREATE TABLE "company_controls" (
	"company_id" uuid NOT NULL,
	"control" text NOT NULL,
	"relaxed" boolean DEFAULT false NOT NULL,
	"changed_by" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_controls_company_id_control_pk" PRIMARY KEY("company_id","control")
);
--> statement-breakpoint
ALTER TABLE "petty_cash_replenishments" DROP CONSTRAINT "petty_cash_replenishments_approver_chk";--> statement-breakpoint
ALTER TABLE "purchase_order_amendments" DROP CONSTRAINT "purchase_order_amendments_approver_chk";--> statement-breakpoint
ALTER TABLE "vendor_bank_accounts" DROP CONSTRAINT "vendor_bank_four_eyes_chk";--> statement-breakpoint
ALTER TABLE "vendor_contracts" DROP CONSTRAINT "vendor_contracts_approver_chk";--> statement-breakpoint
ALTER TABLE "vendor_credit_memos" DROP CONSTRAINT "vendor_credit_memos_four_eyes_chk";--> statement-breakpoint
ALTER TABLE "company_controls" ADD CONSTRAINT "company_controls_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- A separation of duty the database used to enforce alone is now enforced unless the company relaxed it (company_controls) or, for documents on the approval engine, a workflow approved it.
CREATE FUNCTION control_relaxed(company text, control_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT c.relaxed FROM company_controls c WHERE c.company_id::text = company AND c.control = control_key), false)
$$;--> statement-breakpoint
CREATE FUNCTION control_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  decider text := j->>TG_ARGV[1];
  company text := COALESCE(j->>'company_id', (SELECT p.company_id::text FROM purchase_orders p WHERE p.id::text = j->>'po_id'));
  col text;
BEGIN
  IF decider IS NULL THEN RETURN NEW; END IF;
  IF control_relaxed(company, TG_ARGV[0]) THEN RETURN NEW; END IF;
  FOREACH col IN ARRAY TG_ARGV[2:] LOOP
    IF j->>col IS NOT DISTINCT FROM decider THEN
      RAISE EXCEPTION 'The person who prepared this document may not decide it unless the company allows it' USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_approver_chk';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER vendor_contracts_control_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "vendor_contracts" FOR EACH ROW EXECUTE FUNCTION control_guard('contract_writer_approves', 'approved_by', 'created_by');--> statement-breakpoint
CREATE TRIGGER vendor_credit_memos_control_guard BEFORE INSERT OR UPDATE OF approved_by, assigned_to ON "vendor_credit_memos" FOR EACH ROW EXECUTE FUNCTION control_guard('credit_memo_picker_approves', 'approved_by', 'assigned_to');--> statement-breakpoint
CREATE TRIGGER vendor_bank_accounts_control_guard BEFORE INSERT OR UPDATE OF approved_by, proposed_by, callback_by ON "vendor_bank_accounts" FOR EACH ROW EXECUTE FUNCTION control_guard('bank_change_same_person', 'approved_by', 'proposed_by', 'callback_by');--> statement-breakpoint
CREATE TRIGGER petty_cash_replenishments_control_guard BEFORE INSERT OR UPDATE OF approved_by, created_by ON "petty_cash_replenishments" FOR EACH ROW EXECUTE FUNCTION control_guard('petty_replenishment_writer_approves', 'approved_by', 'created_by');--> statement-breakpoint
CREATE TRIGGER purchase_order_amendments_control_guard BEFORE INSERT OR UPDATE OF decided_by, proposed_by, status ON "purchase_order_amendments" FOR EACH ROW WHEN (NEW.status = 'applied' AND NEW.needs_approval) EXECUTE FUNCTION control_guard('po_amendment_proposer_decides', 'decided_by', 'proposed_by');--> statement-breakpoint
CREATE OR REPLACE FUNCTION document_approver_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF j->>'approved_by' IS NULL THEN RETURN NEW; END IF;
  IF (TG_ARGV[0] = 'vendor_payment' AND COALESCE((SELECT v.writer_may_approve_vouchers FROM vendor_settings v WHERE v.company_id::text = j->>'company_id'), false))
     OR (TG_ARGV[0] = 'vendor_advance' AND COALESCE((SELECT v.writer_may_approve_advances FROM vendor_settings v WHERE v.company_id::text = j->>'company_id'), false))
     OR (TG_ARGV[0] = 'vendor_invoice' AND control_relaxed(j->>'company_id', 'invoice_linker_approves'))
     OR (TG_ARGV[0] = 'petty_cash_voucher' AND control_relaxed(j->>'company_id', 'petty_voucher_writer_approves')) THEN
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
