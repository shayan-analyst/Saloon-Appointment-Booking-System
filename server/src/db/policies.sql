-- Row-level security (Chapter 7.3). The API connects as a non-owner role, so FORCE applies.
CREATE OR REPLACE FUNCTION app_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_is_platform() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT COALESCE(current_setting('app.role', true), '') = 'platform' $$;
CREATE OR REPLACE FUNCTION resolve_tenant(p_slug text) RETURNS TABLE(id uuid, name text, status text, plan_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ SELECT t.id, t.name::text, t.status::text, t.plan_id FROM tenants t WHERE t.slug = lower(p_slug) $$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY['tenant_subscriptions','tenant_memberships','branches','branch_hours','branch_policies','holidays','staff_profiles','staff_branches','user_role_assignments','service_categories','services','branch_services','staff_services','staff_shifts','time_off','availability_overrides','customers','customer_packages','customer_memberships','bookings','booking_items','booking_status_history','payments','invoices','reviews','notifications','attendance_logs','cleaning_tasks'])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id() OR app_is_platform()) WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform())', t);
  END LOOP;
  -- tenants: a salon sees only itself
  ALTER TABLE tenants ENABLE ROW LEVEL SECURITY; ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON tenants;
  CREATE POLICY tenant_isolation ON tenants USING (id = app_tenant_id() OR app_is_platform()) WITH CHECK (app_is_platform());
  -- roles: system templates (tenant_id null) readable by all, tenant roles only by the tenant
  ALTER TABLE roles ENABLE ROW LEVEL SECURITY; ALTER TABLE roles FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS roles_select ON roles; DROP POLICY IF EXISTS roles_write ON roles; DROP POLICY IF EXISTS roles_update ON roles; DROP POLICY IF EXISTS roles_delete ON roles;
  CREATE POLICY roles_select ON roles FOR SELECT USING (tenant_id IS NULL OR tenant_id = app_tenant_id() OR app_is_platform());
  CREATE POLICY roles_write ON roles FOR INSERT WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform());
  CREATE POLICY roles_update ON roles FOR UPDATE USING (tenant_id = app_tenant_id() OR app_is_platform());
  CREATE POLICY roles_delete ON roles FOR DELETE USING (tenant_id = app_tenant_id() OR app_is_platform());
  -- audit logs: tenant sees own rows; platform sees all
  ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY; ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
  CREATE POLICY tenant_isolation ON audit_logs USING (tenant_id = app_tenant_id() OR app_is_platform()) WITH CHECK (tenant_id IS NULL OR tenant_id = app_tenant_id() OR app_is_platform());
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'groomslot_app') THEN CREATE ROLE groomslot_app LOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO groomslot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO groomslot_app;
GRANT EXECUTE ON FUNCTION resolve_tenant(text) TO groomslot_app;
