ALTER TABLE "branches" ALTER COLUMN "country" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "company_settings" ALTER COLUMN "country" SET DEFAULT '';