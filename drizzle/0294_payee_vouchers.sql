CREATE TABLE "payment_voucher_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text,
	"description" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"gl_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_voucher_lines_amount_chk" CHECK ("payment_voucher_lines"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ALTER COLUMN "vendor_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ADD COLUMN "payee_type" text DEFAULT 'vendor' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ADD COLUMN "payee_ref" text;--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ADD COLUMN "payee_name" text;--> statement-breakpoint
ALTER TABLE "payment_voucher_lines" ADD CONSTRAINT "payment_voucher_lines_voucher_id_vendor_payment_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vendor_payment_vouchers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_voucher_lines" ADD CONSTRAINT "payment_voucher_lines_gl_account_id_gl_accounts_id_fk" FOREIGN KEY ("gl_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_voucher_lines_position_uidx" ON "payment_voucher_lines" USING btree ("voucher_id","position");--> statement-breakpoint
CREATE INDEX "payment_voucher_lines_source_idx" ON "payment_voucher_lines" USING btree ("source_type","source_id");--> statement-breakpoint
ALTER TABLE "vendor_payment_vouchers" ADD CONSTRAINT "vendor_payment_vouchers_payee_chk" CHECK (("vendor_payment_vouchers"."payee_type" = 'vendor' AND "vendor_payment_vouchers"."vendor_id" IS NOT NULL) OR ("vendor_payment_vouchers"."payee_type" IN ('employee','authority','custodian','other') AND "vendor_payment_vouchers"."vendor_id" IS NULL AND "vendor_payment_vouchers"."payee_name" IS NOT NULL AND "vendor_payment_vouchers"."kind" = 'source'));--> statement-breakpoint
-- A voucher with no vendor (a payee that is not a supplier) must be guarded as firmly as one with a vendor: the old test used <>, which never fires on null.
CREATE OR REPLACE FUNCTION vendor_payment_voucher_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('draft', 'cancelled') THEN
      RAISE EXCEPTION 'a payment voucher that has gone further than a draft cannot be deleted' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('paid', 'reversed', 'cancelled') AND (NEW.vendor_id IS DISTINCT FROM OLD.vendor_id OR NEW.payee_type <> OLD.payee_type
     OR NEW.payee_ref IS DISTINCT FROM OLD.payee_ref OR NEW.payee_name IS DISTINCT FROM OLD.payee_name
     OR NEW.amount <> OLD.amount OR NEW.method_id <> OLD.method_id
     OR NEW.kind <> OLD.kind OR NEW.number IS DISTINCT FROM OLD.number OR NEW.currency <> OLD.currency OR NEW.advance_id IS DISTINCT FROM OLD.advance_id
     OR NEW.vendor_bank_account_id IS DISTINCT FROM OLD.vendor_bank_account_id) THEN
    RAISE EXCEPTION 'a paid payment voucher cannot be changed; reverse it' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('reversed', 'cancelled') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'this payment voucher is finished' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'paid' AND NEW.status NOT IN ('paid', 'reversed') THEN
    RAISE EXCEPTION 'a paid payment voucher can only be reversed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
-- The lines of a voucher are written while it is a draft and are the record once it is not.
CREATE FUNCTION payment_voucher_lines_guard() RETURNS trigger AS $$
DECLARE parent text;
BEGIN
  SELECT status INTO parent FROM vendor_payment_vouchers WHERE id = COALESCE(NEW.voucher_id, OLD.voucher_id);
  IF parent IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' AND parent IN ('draft', 'cancelled') THEN
    RETURN OLD;
  END IF;
  IF TG_OP <> 'DELETE' AND parent = 'draft' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the lines of a payment voucher cannot be changed once it has left draft' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER payment_voucher_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "payment_voucher_lines" FOR EACH ROW EXECUTE FUNCTION payment_voucher_lines_guard();
