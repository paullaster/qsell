-- An order is always for a customer card, by its id. The link used to be cleared when a customer was deleted; it now stops the delete.
-- The rows already satisfy the link, so it is added unchecked and validated at once (a lighter lock than adding it checked).
ALTER TABLE "orders" DROP CONSTRAINT "orders_trade_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_trade_customer_id_customers_id_fk" FOREIGN KEY ("trade_customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "orders" VALIDATE CONSTRAINT "orders_trade_customer_id_customers_id_fk";
--> statement-breakpoint
-- NOT VALID checks every order written from now on and leaves orders that already have no customer alone; VALIDATE CONSTRAINT is run once they all have one.
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_chk" CHECK ("orders"."trade_customer_id" IS NOT NULL) NOT VALID;
