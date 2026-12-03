-- Row-level security for harnesses, versions and environments: the same
-- pattern as audit_events (0002, 0003). Tenant transactions set app.org_id
-- and run as openharness_tenant; these policies limit every read and write
-- to that org. FORCE applies them to the table owner too.
--
-- Versions are immutable: SELECT and INSERT only, no UPDATE or DELETE
-- (privilege or policy). Harnesses are soft-deleted with an UPDATE; hard
-- deletes are left to a later maintenance job running as the owner.
ALTER TABLE "harnesses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "harnesses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "harnesses_own_org" ON "harnesses" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "harnesses" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "harness_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "harness_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "harness_versions_select_own_org" ON "harness_versions" FOR SELECT
  USING ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
CREATE POLICY "harness_versions_insert_own_org" ON "harness_versions" FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT ON "harness_versions" TO openharness_tenant;--> statement-breakpoint

ALTER TABLE "harness_environments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "harness_environments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "harness_environments_own_org" ON "harness_environments" FOR ALL
  USING ("org_id" = current_setting('app.org_id', true))
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "harness_environments" TO openharness_tenant;
