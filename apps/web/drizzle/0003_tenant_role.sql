-- Tenant transactions run as this role, so row-level security applies no
-- matter which role the app connects as: superusers and roles with
-- BYPASSRLS skip RLS even when it is forced, and a managed database's
-- default role may have that attribute. The role cannot log in and holds
-- only the grants tenant queries need.
--
-- Every org-scoped transaction does:
--   select set_config('app.org_id', <org id>, true);
--   set local role openharness_tenant;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openharness_tenant') THEN
    CREATE ROLE openharness_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;--> statement-breakpoint
-- Lets the connecting role switch to it.
GRANT openharness_tenant TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO openharness_tenant;--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO openharness_tenant;--> statement-breakpoint
-- Actor names in the audit log.
GRANT SELECT (id, name) ON users TO openharness_tenant;
