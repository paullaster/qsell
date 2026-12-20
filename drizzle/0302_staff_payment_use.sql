-- Custom SQL migration file, put your code below! ---- Paying staff and paying vendors are separate choices on a payment method. Every method that could pay vendors keeps being able to pay staff, so nothing stops working.
UPDATE "payment_methods"
SET "usable_for" = "usable_for" || '["staff_payment"]'::jsonb
WHERE "usable_for" @> '["vendor_payment"]'::jsonb AND NOT ("usable_for" @> '["staff_payment"]'::jsonb);
