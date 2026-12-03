CREATE TABLE "builds" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"harness_id" text NOT NULL,
	"version_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"os" text NOT NULL,
	"arch" text NOT NULL,
	"docker" boolean DEFAULT false NOT NULL,
	"artifact_key" text NOT NULL,
	"filename" text NOT NULL,
	"sha256" text NOT NULL,
	"size" bigint NOT NULL,
	"signature" text NOT NULL,
	"build_ms" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "builds" ADD CONSTRAINT "builds_version_id_harness_id_org_id_harness_versions_id_harness_id_org_id_fk" FOREIGN KEY ("version_id","harness_id","org_id") REFERENCES "public"."harness_versions"("id","harness_id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "builds_harness_id_created_at_index" ON "builds" USING btree ("harness_id","created_at" DESC NULLS LAST);