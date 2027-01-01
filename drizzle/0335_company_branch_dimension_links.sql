ALTER TABLE "branches" ADD COLUMN "is_hq" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "dimension_values" ADD COLUMN "linked_company_id" uuid;--> statement-breakpoint
ALTER TABLE "dimension_values" ADD COLUMN "is_system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dimensions" ADD COLUMN "is_system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dimension_values" ADD CONSTRAINT "dimension_values_linked_company_id_company_settings_id_fk" FOREIGN KEY ("linked_company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branches_one_hq_uidx" ON "branches" USING btree ("company_id") WHERE "branches"."is_hq";--> statement-breakpoint
CREATE UNIQUE INDEX "dimension_values_linked_company_uidx" ON "dimension_values" USING btree ("linked_company_id") WHERE "dimension_values"."linked_company_id" IS NOT NULL;