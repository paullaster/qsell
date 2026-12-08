CREATE TABLE "counter_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"order_id" text NOT NULL,
	"attempt_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"phone_ending" text NOT NULL,
	"receipt" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "counter_prompts_amount_chk" CHECK ("counter_prompts"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "counter_prompts" ADD CONSTRAINT "counter_prompts_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_prompts" ADD CONSTRAINT "counter_prompts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_prompts" ADD CONSTRAINT "counter_prompts_attempt_id_payment_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_prompts" ADD CONSTRAINT "counter_prompts_method_id_payment_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."payment_methods"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "counter_prompts_attempt_uidx" ON "counter_prompts" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "counter_prompts_order_idx" ON "counter_prompts" USING btree ("order_id","created_at");