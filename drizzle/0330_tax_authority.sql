ALTER TABLE "company_settings" ADD COLUMN "tax_authority" text;
--> statement-breakpoint
-- A company that already reports to KRA (it has a KRA setup, or a KRA PIN on its profile) keeps working: name KRA as its authority. Every other company names none.
UPDATE "company_settings" SET "tax_authority" = 'kra'
WHERE btrim("kra_pin") <> ''
   OR "id" IN (SELECT "company_id" FROM "company_kra_configs")
   OR "id" IN (SELECT b."company_id" FROM "branch_kra_configs" k JOIN "branches" b ON b."id" = k."branch_id");
