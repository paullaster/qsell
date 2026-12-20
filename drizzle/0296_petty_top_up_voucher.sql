ALTER TABLE "petty_cash_replenishments" ADD COLUMN "voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "petty_cash_replenishments" ADD CONSTRAINT "petty_cash_replenishments_voucher_id_vendor_payment_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vendor_payment_vouchers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Top-ups are now paid by a payment voucher. One that was still waiting when this change arrived has no voucher and no way to be approved here, so it is closed with the reason, and the cash-outs it was to replace are free to be covered by the next one.
UPDATE "petty_cash_vouchers" SET "replenishment_id" = NULL WHERE "replenishment_id" IN (SELECT "id" FROM "petty_cash_replenishments" WHERE "status" IN ('pending_approval', 'approved') AND "voucher_id" IS NULL);--> statement-breakpoint
UPDATE "petty_cash_replenishments" SET "status" = 'cancelled', "cancel_reason" = 'Top-ups are paid by a payment voucher now. Ask for this top-up again.', "updated_at" = now() WHERE "status" IN ('pending_approval', 'approved') AND "voucher_id" IS NULL;--> statement-breakpoint
-- Petty cash is its own module, in the Finance and Payments group of permissions.
UPDATE "permissions" SET "category" = 'Finance & Payments', "updated_at" = now() WHERE "key" LIKE 'petty\_cash:%';
