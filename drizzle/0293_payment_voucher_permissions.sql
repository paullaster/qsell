-- The payment voucher belongs to Finance, so its permissions are payment_vouchers:*, not vendor_payments:*.
-- Renamed in place, so every role keeps what it had. Where the new key already exists (a database that started on the new code first),
-- the bindings are moved across and the old row removed.
INSERT INTO "role_permissions" ("role_id", "permission_id", "effect")
SELECT rp."role_id", np."id", rp."effect"
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" LIKE 'vendor\_payments:%'
JOIN "permissions" np ON np."key" = replace(op."key", 'vendor_payments:', 'payment_vouchers:')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;--> statement-breakpoint
DELETE FROM "permissions" op
USING "permissions" np
WHERE op."key" LIKE 'vendor\_payments:%' AND np."key" = replace(op."key", 'vendor_payments:', 'payment_vouchers:');--> statement-breakpoint
UPDATE "permissions"
SET "key" = replace("key", 'vendor_payments:', 'payment_vouchers:'),
    "resource" = 'payment_vouchers',
    "category" = 'Finance & Payments',
    "updated_at" = now()
WHERE "key" LIKE 'vendor\_payments:%';
