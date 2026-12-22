ALTER TABLE "integration_audit_log" ADD COLUMN "company_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_audit_log" ADD COLUMN "request_body_text" text;--> statement-breakpoint
ALTER TABLE "integration_audit_log" ADD COLUMN "response_body_text" text;--> statement-breakpoint
ALTER TABLE "integration_audit_log" ADD COLUMN "remote_ip" text;--> statement-breakpoint
ALTER TABLE "integration_audit_log" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "integration_audit_log" ADD COLUMN "remote_agent" text;--> statement-breakpoint
CREATE INDEX "integration_audit_provider_created_idx" ON "integration_audit_log" USING btree ("provider_id","created_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION integration_audit_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.retention_until IS NULL OR OLD.retention_until > now() THEN
      RAISE EXCEPTION 'An integration call record is kept until its retention date.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  -- What was sent or received is written once. The answer may be added once; nothing already written is changed.
  IF NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.url IS DISTINCT FROM OLD.url
     OR NEW.http_method IS DISTINCT FROM OLD.http_method
     OR NEW.source_ip IS DISTINCT FROM OLD.source_ip
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.request_payload IS DISTINCT FROM OLD.request_payload
     OR NEW.request_headers IS DISTINCT FROM OLD.request_headers
     OR NEW.request_body_text IS DISTINCT FROM OLD.request_body_text
     OR (OLD.response_body_text IS NOT NULL AND NEW.response_body_text IS DISTINCT FROM OLD.response_body_text) THEN
    RAISE EXCEPTION 'An integration call record cannot be changed once it is written.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER integration_audit_guard BEFORE UPDATE OR DELETE ON "integration_audit_log" FOR EACH ROW EXECUTE FUNCTION integration_audit_guard();
