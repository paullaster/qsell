CREATE TABLE "stock_bin_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid,
	"kind" text DEFAULT 'put_away' NOT NULL,
	"name" text NOT NULL,
	"sequence" integer DEFAULT 100 NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"conditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"method" text NOT NULL,
	"target" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tie_breaks" text[] DEFAULT ARRAY['ranking','pick_sequence']::text[] NOT NULL,
	"respect_capacity" boolean DEFAULT true NOT NULL,
	"respect_class" boolean DEFAULT true NOT NULL,
	"respect_mixing" boolean DEFAULT true NOT NULL,
	"constraint_reason" text,
	"replaces_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"published_by" text,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_bin_rules_kind_chk" CHECK ("stock_bin_rules"."kind" IN ('put_away','removal')),
	CONSTRAINT "stock_bin_rules_state_chk" CHECK ("stock_bin_rules"."state" IN ('draft','active','retired')),
	CONSTRAINT "stock_bin_rules_method_chk" CHECK ("stock_bin_rules"."kind" <> 'put_away' OR "stock_bin_rules"."method" IN ('pick_face','default_bin','same_product_same_lot','same_product','empty_bin','bulk_by_capacity','nearest_to_dock','fixed_bin')),
	CONSTRAINT "stock_bin_rules_published_chk" CHECK ("stock_bin_rules"."state" = 'draft' OR "stock_bin_rules"."published_at" IS NOT NULL),
	CONSTRAINT "stock_bin_rules_reason_chk" CHECK (("stock_bin_rules"."respect_capacity" AND "stock_bin_rules"."respect_class" AND "stock_bin_rules"."respect_mixing") OR ("stock_bin_rules"."constraint_reason" IS NOT NULL AND "stock_bin_rules"."constraint_reason" <> ''))
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "storage_class" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "velocity_class" text;--> statement-breakpoint
ALTER TABLE "stock_bin_rules" ADD CONSTRAINT "stock_bin_rules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_rules" ADD CONSTRAINT "stock_bin_rules_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_rules" ADD CONSTRAINT "stock_bin_rules_replaces_id_stock_bin_rules_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."stock_bin_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_bin_rules_active_idx" ON "stock_bin_rules" USING btree ("company_id","kind","sequence") WHERE "stock_bin_rules"."state" = 'active';--> statement-breakpoint
CREATE INDEX "stock_bin_rules_location_idx" ON "stock_bin_rules" USING btree ("location_id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_storage_class_chk" CHECK ("products"."storage_class" IS NULL OR "products"."storage_class" IN ('ambient','chilled','frozen','secure','hazard'));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_velocity_class_chk" CHECK ("products"."velocity_class" IS NULL OR "products"."velocity_class" IN ('A','B','C'));