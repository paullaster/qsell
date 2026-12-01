ALTER TABLE "rgn_lines" ADD COLUMN "lot_code" text;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "lot_made_on" date;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "lot_expires_on" date;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "supplier_lot" text;