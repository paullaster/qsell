-- Role grants are written when a role is first created, so roles that already exist do not know a permission added later.
-- Cost has always shown to whoever may read products, so whoever may read products keeps seeing it: the new permission lets a company
-- take it away from some roles, without taking anything from anyone today. (A later choice to remove it is not undone: this runs once.)
INSERT INTO "permissions" ("key", "resource", "action", "category", "description") VALUES
  ('product_costs:read', 'product_costs', 'read', 'Products & Inventory', 'See what an item costs: the average cost, the last receipt cost, the vendor it came from and the value of the stock')
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id", "effect")
SELECT rp."role_id", np."id", 'allow'
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" = 'products:read' AND rp."effect" = 'allow'
JOIN "permissions" np ON np."key" = 'product_costs:read'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
