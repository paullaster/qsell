CREATE TABLE "receiving_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"location_id" uuid,
	"blind_receiving" boolean DEFAULT false NOT NULL,
	"other_units" boolean DEFAULT true NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "unit_id" uuid;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "unit_size" numeric(24, 10);--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD COLUMN "bin_id" uuid;--> statement-breakpoint
ALTER TABLE "rgns" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_settings" ADD CONSTRAINT "receiving_settings_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_unit_id_units_of_measure_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units_of_measure"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgns" ADD CONSTRAINT "rgns_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rgn_lines" ADD CONSTRAINT "rgn_lines_unit_chk" CHECK (("rgn_lines"."unit_id" IS NULL) = ("rgn_lines"."unit_size" IS NULL) AND ("rgn_lines"."unit_size" IS NULL OR "rgn_lines"."unit_size" > 0));