DROP INDEX "unverified_mpesa_code_uidx";--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ALTER COLUMN "shift_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD COLUMN "receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD COLUMN "day_id" uuid;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD COLUMN "origin" text DEFAULT 'override' NOT NULL;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_receipt_id_customer_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."customer_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_payments_day_id_van_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."van_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unverified_mpesa_code_idx" ON "unverified_mpesa_payments" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "unverified_mpesa_day_idx" ON "unverified_mpesa_payments" USING btree ("day_id","state");--> statement-breakpoint
ALTER TABLE "unverified_mpesa_payments" ADD CONSTRAINT "unverified_mpesa_target_check" CHECK ("unverified_mpesa_payments"."order_id" IS NOT NULL OR "unverified_mpesa_payments"."receipt_id" IS NOT NULL);--> statement-breakpoint
-- The guard now also keeps the receipt, the day and how it came about, and compares with IS DISTINCT FROM because the sale and the shift may be empty.
CREATE OR REPLACE FUNCTION unverified_mpesa_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'unverified M-Pesa payments are kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.code <> OLD.code OR NEW.amount <> OLD.amount OR NEW.closed_by <> OLD.closed_by
     OR NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
     OR NEW.shift_id IS DISTINCT FROM OLD.shift_id OR NEW.day_id IS DISTINCT FROM OLD.day_id OR NEW.origin <> OLD.origin THEN
    RAISE EXCEPTION 'an unverified payment keeps its code, amount, cashier, sale or receipt, and day' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.state <> 'open' AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'an unverified payment that was settled cannot be settled again' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
