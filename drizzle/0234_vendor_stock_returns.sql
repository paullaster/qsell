CREATE TABLE "vendor_stock_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"quantity" numeric(16, 3) NOT NULL,
	"unit_cost" numeric(14, 4) NOT NULL,
	CONSTRAINT "vendor_stock_return_lines_qty_chk" CHECK ("vendor_stock_return_lines"."quantity" > 0),
	CONSTRAINT "vendor_stock_return_lines_cost_chk" CHECK ("vendor_stock_return_lines"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_stock_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"vendor_id" uuid NOT NULL,
	"return_date" date NOT NULL,
	"reason" text NOT NULL,
	"notes" text,
	"vendor_reference" text,
	"created_by" text,
	"posted_by" text,
	"posted_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_stock_returns_status_chk" CHECK ("vendor_stock_returns"."status" IN ('draft','posted','cancelled')),
	CONSTRAINT "vendor_stock_returns_poster_chk" CHECK ("vendor_stock_returns"."posted_by" IS NULL OR "vendor_stock_returns"."posted_by" IS DISTINCT FROM "vendor_stock_returns"."created_by"),
	CONSTRAINT "vendor_stock_returns_posted_chk" CHECK ("vendor_stock_returns"."status" <> 'posted' OR ("vendor_stock_returns"."number" IS NOT NULL AND "vendor_stock_returns"."posted_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "vendor_stock_return_lines" ADD CONSTRAINT "vendor_stock_return_lines_return_id_vendor_stock_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."vendor_stock_returns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_stock_return_lines" ADD CONSTRAINT "vendor_stock_return_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_stock_returns" ADD CONSTRAINT "vendor_stock_returns_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_stock_returns" ADD CONSTRAINT "vendor_stock_returns_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_stock_return_lines_uidx" ON "vendor_stock_return_lines" USING btree ("return_id","product_id");--> statement-breakpoint
CREATE INDEX "vendor_stock_return_lines_product_idx" ON "vendor_stock_return_lines" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_stock_returns_company_number_uidx" ON "vendor_stock_returns" USING btree ("company_id","number") WHERE "vendor_stock_returns"."number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "vendor_stock_returns_vendor_idx" ON "vendor_stock_returns" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "vendor_stock_returns_company_idx" ON "vendor_stock_returns" USING btree ("company_id","created_at");--> statement-breakpoint
-- A posted stock return took goods out of stock: it is a record, never changed or deleted.
CREATE FUNCTION vendor_stock_return_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('draft', 'cancelled') THEN
      RAISE EXCEPTION 'a posted stock return cannot be deleted' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('posted', 'cancelled') AND (NEW.status <> OLD.status OR NEW.vendor_id <> OLD.vendor_id OR NEW.return_date <> OLD.return_date
     OR NEW.number IS DISTINCT FROM OLD.number OR NEW.reason <> OLD.reason) THEN
    RAISE EXCEPTION 'a posted or cancelled stock return cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER vendor_stock_returns_guard BEFORE UPDATE OR DELETE ON "vendor_stock_returns" FOR EACH ROW EXECUTE FUNCTION vendor_stock_return_guard();--> statement-breakpoint
CREATE FUNCTION vendor_stock_return_guard_lines() RETURNS trigger AS $$
DECLARE
  st text;
BEGIN
  SELECT status INTO st FROM vendor_stock_returns WHERE id = COALESCE(NEW.return_id, OLD.return_id);
  IF st IS NOT NULL AND st <> 'draft' THEN
    RAISE EXCEPTION 'the lines of a posted stock return cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER vendor_stock_return_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "vendor_stock_return_lines" FOR EACH ROW EXECUTE FUNCTION vendor_stock_return_guard_lines();
