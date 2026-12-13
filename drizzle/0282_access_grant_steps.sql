CREATE TABLE "access_grant_steps" (
	"step_key" text PRIMARY KEY NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
