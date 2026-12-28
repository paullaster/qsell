CREATE TABLE "crm_article_cases" (
	"article_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"used_by" text NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_article_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crm_article_categories_name_chk" CHECK (length(btrim("crm_article_categories"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_article_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"voter" text NOT NULL,
	"helpful" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_article_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"body" text NOT NULL,
	"edited_by" text NOT NULL,
	"edited_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"body" text NOT NULL,
	"category_id" uuid,
	"audience" text DEFAULT 'staff' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"review_on" date,
	"helpful_yes" integer DEFAULT 0 NOT NULL,
	"helpful_no" integer DEFAULT 0 NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_articles_audience_chk" CHECK ("crm_articles"."audience" IN ('staff', 'public')),
	CONSTRAINT "crm_articles_status_chk" CHECK ("crm_articles"."status" IN ('draft', 'published', 'archived')),
	CONSTRAINT "crm_articles_title_chk" CHECK (length(btrim("crm_articles"."title")) > 0 AND length(btrim("crm_articles"."body")) > 0),
	CONSTRAINT "crm_articles_published_chk" CHECK (("crm_articles"."status" = 'published') = ("crm_articles"."published_at" IS NOT NULL) OR "crm_articles"."status" = 'archived')
);
--> statement-breakpoint
ALTER TABLE "crm_article_cases" ADD CONSTRAINT "crm_article_cases_article_id_crm_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."crm_articles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_article_cases" ADD CONSTRAINT "crm_article_cases_case_id_crm_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."crm_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_article_categories" ADD CONSTRAINT "crm_article_categories_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_article_feedback" ADD CONSTRAINT "crm_article_feedback_article_id_crm_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."crm_articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_article_versions" ADD CONSTRAINT "crm_article_versions_article_id_crm_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."crm_articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_articles" ADD CONSTRAINT "crm_articles_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_articles" ADD CONSTRAINT "crm_articles_category_id_crm_article_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."crm_article_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_article_cases_uidx" ON "crm_article_cases" USING btree ("article_id","case_id");--> statement-breakpoint
CREATE INDEX "crm_article_cases_case_idx" ON "crm_article_cases" USING btree ("case_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_article_categories_name_uidx" ON "crm_article_categories" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "crm_article_categories_slug_uidx" ON "crm_article_categories" USING btree ("company_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_article_feedback_uidx" ON "crm_article_feedback" USING btree ("article_id","voter");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_article_versions_uidx" ON "crm_article_versions" USING btree ("article_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_articles_slug_uidx" ON "crm_articles" USING btree ("company_id","slug");--> statement-breakpoint
CREATE INDEX "crm_articles_list_idx" ON "crm_articles" USING btree ("company_id","status","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crm_articles_category_idx" ON "crm_articles" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "crm_articles_search_trgm_idx" ON "crm_articles" USING gin ((coalesce("title", '') || ' ' || coalesce("summary", '') || ' ' || coalesce("body", '')) gin_trgm_ops);
--> statement-breakpoint
CREATE TRIGGER crm_article_versions_append_only BEFORE UPDATE OR DELETE ON "crm_article_versions" FOR EACH ROW EXECUTE FUNCTION kernel_forbid_mutation();
