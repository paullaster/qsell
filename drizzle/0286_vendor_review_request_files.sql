CREATE TABLE "vendor_review_request_files" (
	"request_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	CONSTRAINT "vendor_review_request_files_request_id_file_id_pk" PRIMARY KEY("request_id","file_id")
);
--> statement-breakpoint
ALTER TABLE "vendor_review_request_files" ADD CONSTRAINT "vendor_review_request_files_request_id_vendor_review_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."vendor_review_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_review_request_files" ADD CONSTRAINT "vendor_review_request_files_file_id_vendor_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."vendor_files"("id") ON DELETE restrict ON UPDATE no action;