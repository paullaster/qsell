CREATE TABLE "stock_adjustment_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"direction" text DEFAULT 'either' NOT NULL,
	"requires_note" boolean DEFAULT false NOT NULL,
	"requires_approval" boolean DEFAULT false NOT NULL,
	"allowance_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"as_write_off" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_adjustment_reasons_direction_chk" CHECK ("stock_adjustment_reasons"."direction" IN ('gain','loss','either')),
	CONSTRAINT "stock_adjustment_reasons_allowance_chk" CHECK ("stock_adjustment_reasons"."allowance_percent" >= 0 AND "stock_adjustment_reasons"."allowance_percent" <= 100)
);
--> statement-breakpoint
CREATE TABLE "stock_adjustment_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"always_approve" boolean DEFAULT false NOT NULL,
	"approval_gain_value" numeric(14, 2) DEFAULT '0' NOT NULL,
	"approval_loss_value" numeric(14, 2) DEFAULT '0' NOT NULL,
	"approver_must_differ" boolean DEFAULT true NOT NULL,
	"other_units" boolean DEFAULT true NOT NULL,
	"allow_set_mode" boolean DEFAULT true NOT NULL,
	"gain_cost_rule" text DEFAULT 'item_cost' NOT NULL,
	"require_note" boolean DEFAULT false NOT NULL,
	"allow_below_reserved" boolean DEFAULT false NOT NULL,
	"post_when_ready" boolean DEFAULT true NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_adjustment_settings_cost_rule_chk" CHECK ("stock_adjustment_settings"."gain_cost_rule" IN ('item_cost','entered','entered_or_item')),
	CONSTRAINT "stock_adjustment_settings_limits_chk" CHECK ("stock_adjustment_settings"."approval_gain_value" >= 0 AND "stock_adjustment_settings"."approval_loss_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "stock_documents" DROP CONSTRAINT "stock_documents_kind_chk";--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "adjust_mode" text;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "entered_quantity" numeric(16, 3);--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "entered_unit_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "reason_code" text;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD COLUMN "cost_given" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "stock_adjustment_reasons" ADD CONSTRAINT "stock_adjustment_reasons_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustment_settings" ADD CONSTRAINT "stock_adjustment_settings_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_adjustment_reasons_code_uidx" ON "stock_adjustment_reasons" USING btree ("company_id","code");--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_entered_unit_id_units_of_measure_id_fk" FOREIGN KEY ("entered_unit_id") REFERENCES "public"."units_of_measure"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_adjust_mode_chk" CHECK ("stock_document_lines"."adjust_mode" IS NULL OR "stock_document_lines"."adjust_mode" IN ('in','out','set'));--> statement-breakpoint
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_kind_chk" CHECK ("stock_documents"."kind" IN ('transfer','count','adjustment'));