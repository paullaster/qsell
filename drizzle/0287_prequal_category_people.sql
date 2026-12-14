CREATE TABLE "prequal_category_people" (
	"category_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"added_by" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prequal_category_people_category_id_user_id_role_pk" PRIMARY KEY("category_id","user_id","role"),
	CONSTRAINT "prequal_category_people_role_chk" CHECK ("prequal_category_people"."role" IN ('evaluator', 'approver'))
);
--> statement-breakpoint
ALTER TABLE "prequal_category_people" ADD CONSTRAINT "prequal_category_people_category_id_procurement_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."procurement_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prequal_category_people" ADD CONSTRAINT "prequal_category_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prequal_category_people_role_idx" ON "prequal_category_people" USING btree ("category_id","role");