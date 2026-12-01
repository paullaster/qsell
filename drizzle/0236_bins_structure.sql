-- Short printed codes for bin labels (B0000001). One sequence for the whole database, so a code is never reused in any company.
CREATE SEQUENCE "stock_bin_label_seq" AS bigint START 1;--> statement-breakpoint
CREATE TABLE "stock_bin_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"bin_id" uuid NOT NULL,
	"role" text NOT NULL,
	"min_quantity" numeric(16, 3),
	"max_quantity" numeric(16, 3),
	"fixed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_bin_assignments_role_chk" CHECK ("stock_bin_assignments"."role" IN ('pick_face','default','preferred')),
	CONSTRAINT "stock_bin_assignments_limits_chk" CHECK (("stock_bin_assignments"."min_quantity" IS NULL OR "stock_bin_assignments"."min_quantity" >= 0) AND ("stock_bin_assignments"."max_quantity" IS NULL OR "stock_bin_assignments"."max_quantity" > 0) AND ("stock_bin_assignments"."min_quantity" IS NULL OR "stock_bin_assignments"."max_quantity" IS NULL OR "stock_bin_assignments"."min_quantity" <= "stock_bin_assignments"."max_quantity"))
);
--> statement-breakpoint
CREATE TABLE "stock_bin_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"counts_as_available" boolean NOT NULL,
	"allows_receipt" boolean NOT NULL,
	"allows_putaway" boolean NOT NULL,
	"allows_pick" boolean NOT NULL,
	"allows_dispatch" boolean NOT NULL,
	"allows_count" boolean NOT NULL,
	"default_mixing" text DEFAULT 'any' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_bin_types_role_chk" CHECK ("stock_bin_types"."role" IN ('storage','pick_face','bulk','receiving','dispatch','quarantine','damaged','returns','floor_stack','van_shelf')),
	CONSTRAINT "stock_bin_types_mixing_chk" CHECK ("stock_bin_types"."default_mixing" IN ('any','one_product','one_lot'))
);
--> statement-breakpoint
CREATE TABLE "stock_bins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"parent_id" uuid,
	"level" smallint NOT NULL,
	"segment" text NOT NULL,
	"full_code" text NOT NULL,
	"path" text NOT NULL,
	"bin_type_id" uuid,
	"label_code" text DEFAULT 'B' || lpad(nextval('stock_bin_label_seq')::text, 7, '0') NOT NULL,
	"is_leaf" boolean NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"block_inbound" boolean DEFAULT false NOT NULL,
	"block_outbound" boolean DEFAULT false NOT NULL,
	"block_count" boolean DEFAULT false NOT NULL,
	"block_reason" text,
	"pick_sequence" integer,
	"ranking" smallint DEFAULT 50 NOT NULL,
	"storage_class" text DEFAULT 'ambient' NOT NULL,
	"mixing" text,
	"capacity_units" numeric(16, 3),
	"capacity_weight_kg" numeric(16, 3),
	"capacity_volume_m3" numeric(16, 3),
	"capacity_positions" integer,
	"used_weight_kg" numeric(16, 3) DEFAULT 0 NOT NULL,
	"used_volume_m3" numeric(16, 3) DEFAULT 0 NOT NULL,
	"used_positions" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_reason" text,
	CONSTRAINT "stock_bins_level_chk" CHECK ("stock_bins"."level" BETWEEN 1 AND 5),
	CONSTRAINT "stock_bins_top_chk" CHECK (("stock_bins"."parent_id" IS NULL) = ("stock_bins"."level" = 1)),
	CONSTRAINT "stock_bins_leaf_type_chk" CHECK ("stock_bins"."is_leaf" = ("stock_bins"."bin_type_id" IS NOT NULL)),
	CONSTRAINT "stock_bins_system_chk" CHECK (NOT "stock_bins"."is_system" OR ("stock_bins"."is_leaf" AND "stock_bins"."level" = 1 AND "stock_bins"."is_active")),
	CONSTRAINT "stock_bins_class_chk" CHECK ("stock_bins"."storage_class" IN ('ambient','chilled','frozen','secure','hazard')),
	CONSTRAINT "stock_bins_mixing_chk" CHECK ("stock_bins"."mixing" IS NULL OR "stock_bins"."mixing" IN ('any','one_product','one_lot')),
	CONSTRAINT "stock_bins_ranking_chk" CHECK ("stock_bins"."ranking" BETWEEN 1 AND 100),
	CONSTRAINT "stock_bins_capacity_chk" CHECK (("stock_bins"."capacity_units" IS NULL OR "stock_bins"."capacity_units" > 0) AND ("stock_bins"."capacity_weight_kg" IS NULL OR "stock_bins"."capacity_weight_kg" > 0) AND ("stock_bins"."capacity_volume_m3" IS NULL OR "stock_bins"."capacity_volume_m3" > 0) AND ("stock_bins"."capacity_positions" IS NULL OR "stock_bins"."capacity_positions" > 0)),
	CONSTRAINT "stock_bins_used_chk" CHECK ("stock_bins"."used_weight_kg" >= 0 AND "stock_bins"."used_volume_m3" >= 0 AND "stock_bins"."used_positions" >= 0),
	CONSTRAINT "stock_bins_retired_chk" CHECK ("stock_bins"."is_active" OR "stock_bins"."retired_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bin_mode" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bin_levels" jsonb;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bin_code_separator" text DEFAULT '-' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bins_went_live_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bin_unavailable_handling" text DEFAULT 'column' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD COLUMN "bin_picking" text DEFAULT 'system' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_bin_assignments" ADD CONSTRAINT "stock_bin_assignments_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_assignments" ADD CONSTRAINT "stock_bin_assignments_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_assignments" ADD CONSTRAINT "stock_bin_assignments_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_assignments" ADD CONSTRAINT "stock_bin_assignments_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_types" ADD CONSTRAINT "stock_bin_types_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bins" ADD CONSTRAINT "stock_bins_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bins" ADD CONSTRAINT "stock_bins_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bins" ADD CONSTRAINT "stock_bins_parent_id_stock_bins_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bins" ADD CONSTRAINT "stock_bins_bin_type_id_stock_bin_types_id_fk" FOREIGN KEY ("bin_type_id") REFERENCES "public"."stock_bin_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bin_assignments_product_bin_uidx" ON "stock_bin_assignments" USING btree ("product_id","bin_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bin_assignments_one_default_uidx" ON "stock_bin_assignments" USING btree ("product_id","location_id") WHERE "stock_bin_assignments"."role" = 'default';--> statement-breakpoint
CREATE INDEX "stock_bin_assignments_bin_idx" ON "stock_bin_assignments" USING btree ("bin_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bin_types_company_code_uidx" ON "stock_bin_types" USING btree ("company_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bins_location_code_uidx" ON "stock_bins" USING btree ("location_id",lower("full_code"));--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bins_company_label_uidx" ON "stock_bins" USING btree ("company_id","label_code");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bins_one_system_uidx" ON "stock_bins" USING btree ("location_id") WHERE "stock_bins"."is_system";--> statement-breakpoint
CREATE INDEX "stock_bins_path_idx" ON "stock_bins" USING btree ("location_id","path" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "stock_bins_parent_idx" ON "stock_bins" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "stock_bins_empty_search_idx" ON "stock_bins" USING btree ("location_id","storage_class","ranking" desc,"pick_sequence") WHERE "stock_bins"."is_leaf" AND "stock_bins"."is_active" AND NOT "stock_bins"."block_inbound" AND NOT "stock_bins"."is_system";--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_mode_chk" CHECK ("stock_locations"."bin_mode" IN ('off','track','directed'));--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_unavailable_chk" CHECK ("stock_locations"."bin_unavailable_handling" IN ('column','locations'));--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_picking_chk" CHECK ("stock_locations"."bin_picking" IN ('system','manual'));--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_separator_chk" CHECK ("stock_locations"."bin_code_separator" IN ('-','.','/',':'));--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_levels_chk" CHECK ("stock_locations"."bin_levels" IS NULL OR (jsonb_typeof("stock_locations"."bin_levels") = 'array' AND jsonb_array_length("stock_locations"."bin_levels") BETWEEN 1 AND 5));--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_bin_mode_levels_chk" CHECK ("stock_locations"."bin_mode" = 'off' OR "stock_locations"."bin_levels" IS NOT NULL);
--> statement-breakpoint
-- The structure of a location stays a tree: a node sits one level under a parent in the same location, never under a bin that can
-- hold stock, and never deeper than the location's own level names. Where a node sits cannot change after it is made.
CREATE FUNCTION stock_bins_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent stock_bins%ROWTYPE;
  depth integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
       OR NEW.level IS DISTINCT FROM OLD.level OR NEW.is_leaf IS DISTINCT FROM OLD.is_leaf OR NEW.is_system IS DISTINCT FROM OLD.is_system THEN
      RAISE EXCEPTION 'A bin cannot be moved to another place in the layout' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT * INTO parent FROM stock_bins WHERE id = NEW.parent_id;
    IF NOT FOUND OR parent.location_id <> NEW.location_id OR parent.company_id <> NEW.company_id THEN
      RAISE EXCEPTION 'The parent must be in the same location' USING ERRCODE = '23514';
    END IF;
    IF parent.is_leaf THEN
      RAISE EXCEPTION 'A bin that can hold stock cannot have anything under it' USING ERRCODE = '23514';
    END IF;
    IF NEW.level <> parent.level + 1 THEN
      RAISE EXCEPTION 'A node sits one level under its parent' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT NEW.is_system THEN
    SELECT jsonb_array_length(bin_levels) INTO depth FROM stock_locations WHERE id = NEW.location_id AND company_id = NEW.company_id;
    IF depth IS NULL THEN
      RAISE EXCEPTION 'Name the levels of the location before adding bins' USING ERRCODE = '23514';
    END IF;
    IF NEW.level > depth THEN
      RAISE EXCEPTION 'The layout has only % levels', depth USING ERRCODE = '23514';
    END IF;
    IF NOT NEW.is_leaf AND NEW.level = depth THEN
      RAISE EXCEPTION 'The deepest level holds bins, not containers' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER stock_bins_check_trg BEFORE INSERT OR UPDATE ON stock_bins FOR EACH ROW EXECUTE FUNCTION stock_bins_check();
