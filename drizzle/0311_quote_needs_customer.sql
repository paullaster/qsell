-- A quotation is always for a customer card, by its id. NOT VALID checks every row written from now on and leaves quotations that
-- already exist with no customer alone until they are given one; VALIDATE CONSTRAINT is run once they all have one.
ALTER TABLE "sales_quotes" ADD CONSTRAINT "sales_quotes_customer_chk" CHECK ("sales_quotes"."document_kind" <> 'quote' OR "sales_quotes"."customer_id" IS NOT NULL) NOT VALID;
