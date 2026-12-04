-- Row-level security: second guard behind the application tenant filter (SAS-02).
-- The application sets app.tenant_id / app.role per transaction (see db/pool.js).
CREATE OR REPLACE FUNCTION app_tenant_id() RETURNS INT LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::int $$;

CREATE OR REPLACE FUNCTION app_is_platform() RETURNS BOOLEAN LANGUAGE sql STABLE AS
$$ SELECT COALESCE(current_setting('app.role', true) = 'platform', false) $$;

-- Public lookup used before a user is authenticated: only exposes id, status, name
CREATE OR REPLACE FUNCTION resolve_tenant(p_slug TEXT)
RETURNS TABLE (tenant_id INT, slug VARCHAR, salon_name VARCHAR, status VARCHAR)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT t.tenant_id, t.slug, t.salon_name, t.status FROM tenants t WHERE t.slug = lower(p_slug) $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_settings','branches','business_hours','holidays','users','work_schedules','barber_days_off',
    'services','barber_services','membership_plans','offers','customer_memberships','custom_package_items','bookings',
    'booking_items','membership_usage','payments','invoices','notifications','attendance_logs','feedback']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id() OR app_is_platform()) WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform())', t);
  END LOOP;
END $$;

-- tenants: a salon sees only itself; platform sees all
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants USING (tenant_id = app_tenant_id() OR app_is_platform())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform());

-- Application role: not a superuser and not BYPASSRLS, so the policies always apply
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'groomslot_app') THEN
    CREATE ROLE groomslot_app LOGIN PASSWORD 'groomslot_app' NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO groomslot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO groomslot_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO groomslot_app;
GRANT EXECUTE ON FUNCTION resolve_tenant(TEXT) TO groomslot_app;
