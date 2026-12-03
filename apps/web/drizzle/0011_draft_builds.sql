ALTER TABLE "builds" ALTER COLUMN "version_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "builds" ALTER COLUMN "version_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "builds" ADD CONSTRAINT "builds_harness_id_org_id_harnesses_id_org_id_fk" FOREIGN KEY ("harness_id","org_id") REFERENCES "public"."harnesses"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "builds_org_id_harness_id_index" ON "builds" USING btree ("org_id","harness_id");