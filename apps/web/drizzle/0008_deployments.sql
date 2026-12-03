CREATE TABLE "cloud_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"provider" text DEFAULT 'aws' NOT NULL,
	"name" text NOT NULL,
	"account_id" text NOT NULL,
	"default_region" text NOT NULL,
	"role_arn" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "cloud_connections_id_orgId_unique" UNIQUE("id","org_id"),
	CONSTRAINT "cloud_connections_provider" CHECK ("cloud_connections"."provider" in ('aws')),
	CONSTRAINT "cloud_connections_status" CHECK ("cloud_connections"."status" in ('pending', 'verified', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "deployment_events" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deployment_id" text NOT NULL,
	"kind" text NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"actor_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deployment_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deployment_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deployments" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"harness_id" text NOT NULL,
	"environment" text NOT NULL,
	"version_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"connection_id" text NOT NULL,
	"region" text NOT NULL,
	"instance_type" text NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"status_message" text DEFAULT '' NOT NULL,
	"endpoint_url" text,
	"last_heartbeat_at" timestamp with time zone,
	"last_heartbeat" jsonb,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deployments_id_orgId_unique" UNIQUE("id","org_id"),
	CONSTRAINT "deployments_environment" CHECK ("deployments"."environment" in ('dev', 'staging', 'production')),
	CONSTRAINT "deployments_status" CHECK ("deployments"."status" in ('pending', 'provisioning', 'active', 'failed', 'destroying', 'destroyed'))
);
--> statement-breakpoint
CREATE TABLE "endpoint_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deployment_id" text NOT NULL,
	"label" text NOT NULL,
	"prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "endpoint_keys_keyHash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "usage_daily" (
	"org_id" text NOT NULL,
	"deployment_id" text NOT NULL,
	"day" date NOT NULL,
	"requests" bigint DEFAULT 0 NOT NULL,
	"errors" bigint DEFAULT 0 NOT NULL,
	"tokens_in" bigint DEFAULT 0 NOT NULL,
	"tokens_out" bigint DEFAULT 0 NOT NULL,
	"latency_ms" bigint[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "usage_daily_deployment_id_day_pk" PRIMARY KEY("deployment_id","day")
);
--> statement-breakpoint
ALTER TABLE "deployment_events" ADD CONSTRAINT "deployment_events_deployment_id_org_id_deployments_id_org_id_fk" FOREIGN KEY ("deployment_id","org_id") REFERENCES "public"."deployments"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_harness_id_org_id_harnesses_id_org_id_fk" FOREIGN KEY ("harness_id","org_id") REFERENCES "public"."harnesses"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_version_id_harness_id_org_id_harness_versions_id_harness_id_org_id_fk" FOREIGN KEY ("version_id","harness_id","org_id") REFERENCES "public"."harness_versions"("id","harness_id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_connection_id_org_id_cloud_connections_id_org_id_fk" FOREIGN KEY ("connection_id","org_id") REFERENCES "public"."cloud_connections"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "endpoint_keys" ADD CONSTRAINT "endpoint_keys_deployment_id_org_id_deployments_id_org_id_fk" FOREIGN KEY ("deployment_id","org_id") REFERENCES "public"."deployments"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_daily" ADD CONSTRAINT "usage_daily_deployment_id_org_id_deployments_id_org_id_fk" FOREIGN KEY ("deployment_id","org_id") REFERENCES "public"."deployments"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_connections_org_name_live" ON "cloud_connections" USING btree ("org_id",lower("name")) WHERE "cloud_connections"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deployment_events_deployment_id_at_index" ON "deployment_events" USING btree ("deployment_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "deployments_org_id_created_at_index" ON "deployments" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "deployments_slug_live" ON "deployments" USING btree ("slug") WHERE "deployments"."status" <> 'destroyed';--> statement-breakpoint
CREATE INDEX "endpoint_keys_deployment_id_index" ON "endpoint_keys" USING btree ("deployment_id");