CREATE TABLE "stock_bin_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trigger" text NOT NULL,
	"ok" boolean NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ran_by" text,
	CONSTRAINT "stock_bin_checks_trigger_chk" CHECK ("stock_bin_checks"."trigger" IN ('manual','nightly'))
);
--> statement-breakpoint
CREATE TABLE "stock_category_bins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"category_id" text NOT NULL,
	"bin_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_count_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scope_bin_id" uuid,
	"velocity_class" text,
	"every_days" integer NOT NULL,
	"next_due_on" date NOT NULL,
	"blind" boolean DEFAULT true NOT NULL,
	"two_person" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_run_on" date,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_count_schedules_days_chk" CHECK ("stock_count_schedules"."every_days" BETWEEN 1 AND 366),
	CONSTRAINT "stock_count_schedules_class_chk" CHECK ("stock_count_schedules"."velocity_class" IS NULL OR "stock_count_schedules"."velocity_class" IN ('A','B','C'))
);
--> statement-breakpoint
CREATE TABLE "stock_task_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"source_type" text,
	"source_id" text,
	"assignee_user_id" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text NOT NULL,
	"assigned_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_task_lists_kind_chk" CHECK ("stock_task_lists"."kind" IN ('put_away','pick','replenish','move','count')),
	CONSTRAINT "stock_task_lists_state_chk" CHECK ("stock_task_lists"."state" IN ('open','assigned','in_progress','done','partly_done','cancelled')),
	CONSTRAINT "stock_task_lists_cancel_chk" CHECK ("stock_task_lists"."state" <> 'cancelled' OR ("stock_task_lists"."cancelled_reason" IS NOT NULL AND "stock_task_lists"."cancelled_reason" <> ''))
);
--> statement-breakpoint
CREATE TABLE "stock_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"list_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"product_id" text NOT NULL,
	"lot_id" uuid,
	"from_bin_id" uuid,
	"to_bin_id" uuid,
	"quantity" numeric(16, 3) NOT NULL,
	"quantity_done" numeric(16, 3) DEFAULT 0 NOT NULL,
	"quantity_issued" numeric(16, 3) DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"source_line_id" text,
	"rule_id" uuid,
	"trace" text DEFAULT '' NOT NULL,
	"done_by" text,
	"done_at" timestamp with time zone,
	"done_to_bin_id" uuid,
	"override_reason" text,
	"short_reason" text,
	"device_time" timestamp with time zone,
	"client_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_tasks_state_chk" CHECK ("stock_tasks"."state" IN ('open','done','short','skipped','cancelled')),
	CONSTRAINT "stock_tasks_quantity_chk" CHECK ("stock_tasks"."quantity" > 0 AND "stock_tasks"."quantity_done" >= 0 AND "stock_tasks"."quantity_done" <= "stock_tasks"."quantity" AND "stock_tasks"."quantity_issued" >= 0 AND "stock_tasks"."quantity_issued" <= "stock_tasks"."quantity_done"),
	CONSTRAINT "stock_tasks_short_chk" CHECK ("stock_tasks"."state" <> 'short' OR ("stock_tasks"."short_reason" IS NOT NULL AND "stock_tasks"."short_reason" <> ''))
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "min_shelf_life_percent" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "min_shelf_life_days" integer;--> statement-breakpoint
ALTER TABLE "stock_bin_checks" ADD CONSTRAINT "stock_bin_checks_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_category_bins" ADD CONSTRAINT "stock_category_bins_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_category_bins" ADD CONSTRAINT "stock_category_bins_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_category_bins" ADD CONSTRAINT "stock_category_bins_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_category_bins" ADD CONSTRAINT "stock_category_bins_bin_id_stock_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_schedules" ADD CONSTRAINT "stock_count_schedules_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_schedules" ADD CONSTRAINT "stock_count_schedules_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_schedules" ADD CONSTRAINT "stock_count_schedules_scope_bin_id_stock_bins_id_fk" FOREIGN KEY ("scope_bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_task_lists" ADD CONSTRAINT "stock_task_lists_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_task_lists" ADD CONSTRAINT "stock_task_lists_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_list_id_stock_task_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."stock_task_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_from_bin_id_stock_bins_id_fk" FOREIGN KEY ("from_bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_to_bin_id_stock_bins_id_fk" FOREIGN KEY ("to_bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_rule_id_stock_bin_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."stock_bin_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_tasks" ADD CONSTRAINT "stock_tasks_done_to_bin_id_stock_bins_id_fk" FOREIGN KEY ("done_to_bin_id") REFERENCES "public"."stock_bins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_bin_checks_company_idx" ON "stock_bin_checks" USING btree ("company_id","ran_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_category_bins_uidx" ON "stock_category_bins" USING btree ("location_id","category_id");--> statement-breakpoint
CREATE INDEX "stock_category_bins_bin_idx" ON "stock_category_bins" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "stock_count_schedules_due_idx" ON "stock_count_schedules" USING btree ("company_id","next_due_on") WHERE "stock_count_schedules"."is_active";--> statement-breakpoint
CREATE UNIQUE INDEX "stock_task_lists_number_uidx" ON "stock_task_lists" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "stock_task_lists_open_idx" ON "stock_task_lists" USING btree ("company_id","kind","state","created_at");--> statement-breakpoint
CREATE INDEX "stock_task_lists_assignee_idx" ON "stock_task_lists" USING btree ("assignee_user_id","state");--> statement-breakpoint
CREATE INDEX "stock_task_lists_source_idx" ON "stock_task_lists" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_tasks_list_seq_uidx" ON "stock_tasks" USING btree ("list_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_tasks_client_key_uidx" ON "stock_tasks" USING btree ("company_id","client_key") WHERE "stock_tasks"."client_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_tasks_from_open_idx" ON "stock_tasks" USING btree ("from_bin_id","product_id") WHERE "stock_tasks"."state" = 'open';--> statement-breakpoint
CREATE INDEX "stock_tasks_to_open_idx" ON "stock_tasks" USING btree ("to_bin_id") WHERE "stock_tasks"."state" = 'open';--> statement-breakpoint
CREATE INDEX "stock_tasks_source_idx" ON "stock_tasks" USING btree ("company_id","source_line_id");--> statement-breakpoint
CREATE INDEX "stock_tasks_product_idx" ON "stock_tasks" USING btree ("company_id","product_id","state");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_min_shelf_life_chk" CHECK (("customers"."min_shelf_life_percent" IS NULL OR "customers"."min_shelf_life_percent" BETWEEN 1 AND 100) AND ("customers"."min_shelf_life_days" IS NULL OR "customers"."min_shelf_life_days" >= 0));--> statement-breakpoint
ALTER TABLE "stock_bin_rules" ADD CONSTRAINT "stock_bin_rules_removal_method_chk" CHECK ("stock_bin_rules"."kind" <> 'removal' OR "stock_bin_rules"."method" IN ('fefo','fifo','lifo','fewest_bins','pick_face_first','nearest','whole_pallet_first'));