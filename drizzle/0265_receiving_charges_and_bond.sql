CREATE TABLE "rgn_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rgn_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"reference" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"method" text DEFAULT 'value' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rgn_charges_amount_chk" CHECK ("rgn_charges"."amount" > 0),
	CONSTRAINT "rgn_charges_method_chk" CHECK ("rgn_charges"."method" IN ('value','quantity'))
);
--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD COLUMN "bonded_location_id" uuid;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "in_bond" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "bonded_location_id" uuid;--> statement-breakpoint
ALTER TABLE "rgn_charges" ADD CONSTRAINT "rgn_charges_rgn_id_rgns_id_fk" FOREIGN KEY ("rgn_id") REFERENCES "public"."rgns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rgn_charges_rgn_idx" ON "rgn_charges" USING btree ("rgn_id");--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_bonded_location_id_stock_locations_id_fk" FOREIGN KEY ("bonded_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_bonded_location_id_stock_locations_id_fk" FOREIGN KEY ("bonded_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_bond_chk" CHECK (NOT "rgn_lines"."in_bond" OR "rgn_lines"."bonded_location_id" IS NOT NULL);