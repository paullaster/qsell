-- Trigram indexes need this extension (already made by an earlier migration; here so this one stands on its own).
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "customers_company_name_idx" ON "customers" USING btree ("company_id",lower("name"),"id");--> statement-breakpoint
CREATE INDEX "customers_company_created_idx" ON "customers" USING btree ("company_id","created_at","id");--> statement-breakpoint
CREATE INDEX "customers_company_balance_idx" ON "customers" USING btree ("company_id","balance","id");--> statement-breakpoint
CREATE INDEX "customers_company_limit_idx" ON "customers" USING btree ("company_id","credit_limit","id");--> statement-breakpoint
CREATE INDEX "customers_company_type_idx" ON "customers" USING btree ("company_id","account_type");--> statement-breakpoint
CREATE INDEX "customers_search_trgm_idx" ON "customers" USING gin ((coalesce("name", '') || ' ' || coalesce("number", '') || ' ' || coalesce("email", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("buyer_kra_pin", '')) gin_trgm_ops);