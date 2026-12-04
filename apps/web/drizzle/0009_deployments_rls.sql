-- Row-level security for cloud connections and deployments, as for the
-- harness tables (0005): tenant transactions set app.org_id and run as
-- openharness_tenant, and FORCE applies the policies to the owner too.
--
-- deployment_events is append-only for tenants. usage_daily is written by
-- heartbeat ingestion inside the deployment's org. deployment_tokens is not
-- a tenant table: it maps a token hash to (org, deployment) so a heartbeat
-- can be placed before any tenant query runs, and the tenant role gets no
-- access to it at all.
ALTER TABLE "cloud_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cloud_connections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "cloud_connections_own_org" ON "cloud_connections" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "cloud_connections" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "deployments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deployments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "deployments_own_org" ON "deployments" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "deployments" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "deployment_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deployment_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "deployment_events_select_own_org" ON "deployment_events" FOR SELECT
  USING ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
CREATE POLICY "deployment_events_insert_own_org" ON "deployment_events" FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT ON "deployment_events" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "endpoint_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "endpoint_keys" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "endpoint_keys_own_org" ON "endpoint_keys" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
-- Keys are revoked (UPDATE revoked_at), never deleted by tenants.
GRANT SELECT, INSERT, UPDATE ON "endpoint_keys" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "usage_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_daily" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "usage_daily_own_org" ON "usage_daily" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "usage_daily" TO openharness_tenant;--> statement-breakpoint

REVOKE ALL ON "deployment_tokens" FROM openharness_tenant;
