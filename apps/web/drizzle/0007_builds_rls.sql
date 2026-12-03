-- Builds: tenant-scoped like harnesses (0005), and immutable: SELECT and
-- INSERT only, for the tenant role and in policy.
ALTER TABLE "builds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "builds" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "builds_select_own_org" ON "builds" FOR SELECT
  USING ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
CREATE POLICY "builds_insert_own_org" ON "builds" FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT ON "builds" TO openharness_tenant;
