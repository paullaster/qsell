CREATE TABLE "approval_step_completion" (
	"company_id" uuid NOT NULL,
	"step_code" text NOT NULL,
	"auto_complete" boolean NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_step_completion_company_id_step_code_pk" PRIMARY KEY("company_id","step_code")
);
--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "pay_when_approved" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_step_completion" ADD CONSTRAINT "approval_step_completion_company_id_company_settings_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company_settings"("id") ON DELETE cascade ON UPDATE no action;