-- When a customer's return is credited is a company setting: once the goods are counted back in (the shipped default) or as the return is accepted.
-- A return waiting for its goods has a receipt of its own with no credit note yet, which follows the count.
ALTER TABLE "return_requests" DROP CONSTRAINT "return_requests_status_chk";--> statement-breakpoint
DROP INDEX "return_requests_one_waiting_uidx";--> statement-breakpoint
ALTER TABLE "return_receipts" ALTER COLUMN "credit_note_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "return_credit_timing" text DEFAULT 'when_goods_counted' NOT NULL;--> statement-breakpoint
ALTER TABLE "return_receipts" ADD COLUMN "return_request_id" uuid;--> statement-breakpoint
ALTER TABLE "return_receipts" ADD COLUMN "credit_reason" text;--> statement-breakpoint
ALTER TABLE "return_receipts" ADD CONSTRAINT "return_receipts_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "return_receipts_request_uidx" ON "return_receipts" USING btree ("return_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_one_waiting_uidx" ON "return_requests" USING btree ("order_id") WHERE "return_requests"."status" IN ('requested','awaiting_goods','awaiting_approval');--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_return_credit_chk" CHECK ("finance_settings"."return_credit_timing" IN ('when_goods_counted','on_acceptance'));--> statement-breakpoint
ALTER TABLE "return_receipts" ADD CONSTRAINT "return_receipts_source_chk" CHECK ("return_receipts"."credit_note_id" IS NOT NULL OR "return_receipts"."return_request_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_status_chk" CHECK ("return_requests"."status" IN ('requested','awaiting_goods','awaiting_approval','approved','declined','cancelled'));