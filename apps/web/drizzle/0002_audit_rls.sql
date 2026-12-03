-- Row-level security for tenant data, starting with audit_events.
--
-- Every query against a tenant table runs inside a transaction that first
-- calls set_config('app.org_id', <org id>, true). The policies below then
-- limit reads and writes to that org, so a missing check in application code
-- still cannot reach another org's rows. FORCE applies the policies to the
-- table owner too (the app connects as the owner on Neon).
--
-- audit_events is append-only: there are SELECT and INSERT policies but no
-- UPDATE or DELETE policy, so those statements match no rows.
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "audit_events_select_own_org" ON "audit_events" FOR SELECT
  USING ("org_id" = current_setting('app.org_id', true));--> statement-breakpoint
CREATE POLICY "audit_events_insert_own_org" ON "audit_events" FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.org_id', true));
