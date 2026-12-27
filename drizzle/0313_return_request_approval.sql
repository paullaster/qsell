-- A return request waits for its credit note to be approved, and says whether the customer or staff started it.
ALTER TABLE "return_requests" DROP CONSTRAINT "return_requests_status_chk";--> statement-breakpoint
DROP INDEX "return_requests_one_waiting_uidx";--> statement-breakpoint
ALTER TABLE "return_requests" ADD COLUMN "origin" text DEFAULT 'customer' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_one_waiting_uidx" ON "return_requests" USING btree ("order_id") WHERE "return_requests"."status" IN ('requested','awaiting_approval');--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_origin_chk" CHECK ("return_requests"."origin" IN ('customer','staff'));--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_status_chk" CHECK ("return_requests"."status" IN ('requested','awaiting_approval','approved','declined','cancelled'));