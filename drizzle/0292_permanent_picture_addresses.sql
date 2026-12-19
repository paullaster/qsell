-- Pictures saved with a signed link stop working when the signature runs out. Keep the permanent path instead.
UPDATE "products"
SET "image_url" = '/api/media/public/' || substring("image_url" from '/public/([^?]+)\?')
WHERE "image_url" LIKE '%X-Amz-Signature=%' AND "image_url" ~ '/public/[^?]+\?';--> statement-breakpoint
UPDATE "products"
SET "additional_images" = (
  SELECT COALESCE(jsonb_agg(
    CASE WHEN u.value LIKE '%X-Amz-Signature=%' AND u.value ~ '/public/[^?]+\?'
      THEN to_jsonb('/api/media/public/' || substring(u.value from '/public/([^?]+)\?'))
      ELSE to_jsonb(u.value) END ORDER BY u.ord), '[]'::jsonb)
  FROM jsonb_array_elements_text("products"."additional_images") WITH ORDINALITY AS u(value, ord)
)
WHERE "additional_images"::text LIKE '%X-Amz-Signature=%';--> statement-breakpoint
UPDATE "categories"
SET "image_url" = '/api/media/public/' || substring("image_url" from '/public/([^?]+)\?')
WHERE "image_url" LIKE '%X-Amz-Signature=%' AND "image_url" ~ '/public/[^?]+\?';
