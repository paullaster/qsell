CREATE TABLE "stock_bin_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"bin_id" uuid NOT NULL,
	"lot_id" uuid,
	"expires_on" date,
	"on_hand" numeric(16, 3) DEFAULT 0 NOT NULL,
	"allocated" numeric(16, 3) DEFAULT 0 NOT NULL,
	"unavailable" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_moved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_counted_at" timestamp with time zone,
	CONSTRAINT "stock_bin_balances_onhand_chk" CHECK ("stock_bin_balances"."on_hand" >= 0),
	CONSTRAINT "stock_bin_balances_allocated_chk" CHECK ("stock_bin_balances"."allocated" >= 0 AND "stock_bin_balances"."allocated" <= "stock_bin_balances"."on_hand")
);
--> statement-breakpoint
CREATE TABLE "stock_bin_movements" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stock_bin_movements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"lot_id" uuid,
	"bin_id" uuid NOT NULL,
	"quantity" numeric(16, 3) NOT NULL,
	"kind" text NOT NULL,
	"movement_id" bigint,
	"pair_id" uuid,
	"document_type" text,
	"document_id" text,
	"document_line_id" text,
	"reason_code" text,
	"actor_type" text DEFAULT 'system' NOT NULL,
	"actor_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"correlation_id" text,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "stock_bin_movements_quantity_chk" CHECK ("stock_bin_movements"."quantity" <> 0),
	CONSTRAINT "stock_bin_movements_kind_chk" CHECK ("stock_bin_movements"."kind" IN ('receipt','issue','move_out','move_in','count_variance','adjust','status_change','opening','wind_down')),
	CONSTRAINT "stock_bin_movements_pair_chk" CHECK ("stock_bin_movements"."kind" NOT IN ('move_out','move_in') OR "stock_bin_movements"."pair_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "stock_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"code" text NOT NULL,
	"manufactured_on" date,
	"expires_on" date,
	"received_on" date,
	"supplier_lot" text,
	"state" text DEFAULT 'ok' NOT NULL,
	"state_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_lots_state_chk" CHECK ("stock_lots"."state" IN ('ok','hold','recalled','expired'))
);
--> statement-breakpoint
ALTER TABLE "stock_balances" ADD COLUMN "unavailable" numeric(16, 3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_bin_balances" ADD CONSTRAINT "stock_bin_balances_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_balances" ADD CONSTRAINT "stock_bin_balances_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_balances" ADD CONSTRAINT "stock_bin_balances_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_balances" ADD CONSTRAINT "stock_bin_balances_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_balances" ADD CONSTRAINT "stock_bin_balances_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_movements" ADD CONSTRAINT "stock_bin_movements_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_movements" ADD CONSTRAINT "stock_bin_movements_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_movements" ADD CONSTRAINT "stock_bin_movements_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_bin_movements" ADD CONSTRAINT "stock_bin_movements_movement_id_stock_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bin_balances_key_uidx" ON "stock_bin_balances" USING btree ("location_id","product_id","bin_id",coalesce("lot_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE INDEX "stock_bin_balances_bin_idx" ON "stock_bin_balances" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "stock_bin_balances_product_idx" ON "stock_bin_balances" USING btree ("location_id","product_id");--> statement-breakpoint
CREATE INDEX "stock_bin_balances_fefo_idx" ON "stock_bin_balances" USING btree ("location_id","product_id","expires_on" nulls last,"last_moved_at") WHERE "stock_bin_balances"."on_hand" > "stock_bin_balances"."allocated" AND NOT "stock_bin_balances"."unavailable";--> statement-breakpoint
CREATE INDEX "stock_bin_movements_bin_idx" ON "stock_bin_movements" USING btree ("bin_id","id");--> statement-breakpoint
CREATE INDEX "stock_bin_movements_product_idx" ON "stock_bin_movements" USING btree ("product_id","location_id","id");--> statement-breakpoint
CREATE INDEX "stock_bin_movements_movement_idx" ON "stock_bin_movements" USING btree ("movement_id");--> statement-breakpoint
CREATE INDEX "stock_bin_movements_document_idx" ON "stock_bin_movements" USING btree ("document_type","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_bin_movements_document_line_uidx" ON "stock_bin_movements" USING btree ("document_type","document_id","document_line_id","product_id","bin_id",coalesce("lot_id", '00000000-0000-0000-0000-000000000000'::uuid),"kind") WHERE "stock_bin_movements"."document_line_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_lots_product_code_uidx" ON "stock_lots" USING btree ("product_id",lower("code"));--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_unavailable_chk" CHECK ("stock_balances"."unavailable" >= 0 AND ("stock_balances"."unavailable" = 0 OR "stock_balances"."unavailable" <= "stock_balances"."on_hand"));
--> statement-breakpoint
-- The bin ledger is append-only, like the location ledger.
CREATE TRIGGER stock_bin_movements_append_only BEFORE UPDATE OR DELETE ON "stock_bin_movements" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();--> statement-breakpoint
-- Stock sits only in a bin of its own location that can hold it: a leaf, never the container above others.
CREATE FUNCTION stock_bin_balances_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bin stock_bins%ROWTYPE;
BEGIN
  SELECT * INTO bin FROM stock_bins WHERE id = NEW.bin_id;
  IF NOT FOUND OR bin.location_id <> NEW.location_id OR bin.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'The bin is not in this location' USING ERRCODE = '23514';
  END IF;
  IF NOT bin.is_leaf THEN
    RAISE EXCEPTION 'Only a bin can hold stock, not a container' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER stock_bin_balances_check_trg BEFORE INSERT ON stock_bin_balances FOR EACH ROW EXECUTE FUNCTION stock_bin_balances_check();--> statement-breakpoint
-- A bin that holds stock is not taken out of use: the stock is moved first.
CREATE FUNCTION stock_bins_retire_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active AND EXISTS (SELECT 1 FROM stock_bin_balances WHERE bin_id = NEW.id AND on_hand <> 0) THEN
    RAISE EXCEPTION 'The bin % still holds stock', NEW.full_code USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER stock_bins_retire_check_trg BEFORE UPDATE OF is_active ON stock_bins FOR EACH ROW EXECUTE FUNCTION stock_bins_retire_check();
