ALTER TABLE "van_sales_settings" ADD COLUMN "accept_extra_payment" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "van_sales_settings" ADD COLUMN "cash_limit_rule" text DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE "van_sales_settings" ADD CONSTRAINT "van_sales_settings_cash_rule_chk" CHECK ("van_sales_settings"."cash_limit_rule" IN ('warn','stop'));