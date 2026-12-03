CREATE TABLE "harness_environments" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"harness_id" text NOT NULL,
	"name" text NOT NULL,
	"version_id" text NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "harness_environments_name" CHECK ("harness_environments"."name" in ('dev', 'staging', 'production'))
);
--> statement-breakpoint
CREATE TABLE "harness_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"harness_id" text NOT NULL,
	"number" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_sha256" text NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "harness_versions_id_harnessId_orgId_unique" UNIQUE("id","harness_id","org_id")
);
--> statement-breakpoint
CREATE TABLE "harnesses" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"draft_spec" jsonb NOT NULL,
	"draft_revision" integer DEFAULT 1 NOT NULL,
	"draft_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"draft_updated_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "harnesses_id_orgId_unique" UNIQUE("id","org_id")
);
--> statement-breakpoint
ALTER TABLE "harness_environments" ADD CONSTRAINT "harness_environments_harness_id_org_id_harnesses_id_org_id_fk" FOREIGN KEY ("harness_id","org_id") REFERENCES "public"."harnesses"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_environments" ADD CONSTRAINT "harness_environments_version_id_harness_id_org_id_harness_versions_id_harness_id_org_id_fk" FOREIGN KEY ("version_id","harness_id","org_id") REFERENCES "public"."harness_versions"("id","harness_id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_versions" ADD CONSTRAINT "harness_versions_harness_id_org_id_harnesses_id_org_id_fk" FOREIGN KEY ("harness_id","org_id") REFERENCES "public"."harnesses"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "harness_environments_harness_id_name_index" ON "harness_environments" USING btree ("harness_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "harness_versions_harness_id_number_index" ON "harness_versions" USING btree ("harness_id","number");--> statement-breakpoint
CREATE INDEX "harnesses_org_id_draft_updated_at_index" ON "harnesses" USING btree ("org_id","draft_updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "harnesses_org_name_live" ON "harnesses" USING btree ("org_id",lower("name")) WHERE "harnesses"."deleted_at" is null;