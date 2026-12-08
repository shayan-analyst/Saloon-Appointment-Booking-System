-- GroomSlots schema (Chapter 8 of the Final Academic Project Report). Additive: IF NOT EXISTS everywhere.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------- platform
CREATE TABLE IF NOT EXISTS saas_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(20) NOT NULL UNIQUE,
  name varchar(40) NOT NULL,
  monthly_price_pkr numeric(12,2) NOT NULL DEFAULT 0,
  branch_limit int NOT NULL,
  staff_per_branch_limit int NOT NULL,
  features jsonb NOT NULL DEFAULT '{}',
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired'))
);
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES saas_plans(id),
  name varchar(160) NOT NULL,
  legal_name varchar(200),
  slug varchar(60) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
  status varchar(12) NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended','cancelled')),
  contact_email varchar(160), contact_phone varchar(30), city varchar(80),
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tenant_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES saas_plans(id),
  billing_cycle varchar(10) NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly','yearly')),
  price_snapshot_pkr numeric(12,2) NOT NULL,
  starts_on date NOT NULL, ends_on date,
  status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','over_limit','cancelled','expired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_subscription ON tenant_subscriptions(tenant_id) WHERE status IN ('active','over_limit');

-- ---------- identity and access
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(160) NOT NULL,
  password_hash varchar(100) NOT NULL,
  full_name varchar(120) NOT NULL,
  phone varchar(30),
  status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deactivated')),
  is_super_admin boolean NOT NULL DEFAULT false,
  failed_attempts int NOT NULL DEFAULT 0, locked_until timestamptz, last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email));

CREATE TABLE IF NOT EXISTS permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_key varchar(120) NOT NULL UNIQUE, module varchar(40) NOT NULL, description varchar(200) NOT NULL
);
CREATE TABLE IF NOT EXISTS roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  code varchar(40) NOT NULL, name varchar(80) NOT NULL,
  scope varchar(8) NOT NULL DEFAULT 'branch' CHECK (scope IN ('tenant','branch')),
  is_system_role boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, code), UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS roles_system_code_uq ON roles(code) WHERE tenant_id IS NULL;
CREATE TABLE IF NOT EXISTS role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
CREATE TABLE IF NOT EXISTS tenant_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  is_owner boolean NOT NULL DEFAULT false,
  status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','deactivated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id), UNIQUE (tenant_id, id)
);

-- ---------- branches
CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_code varchar(24) NOT NULL, name varchar(120) NOT NULL,
  address varchar(240), city varchar(80), phone varchar(30),
  timezone varchar(64) NOT NULL DEFAULT 'Asia/Karachi',
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, branch_code), UNIQUE (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS branch_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_time time, close_time time, is_closed boolean NOT NULL DEFAULT false,
  UNIQUE (branch_id, weekday),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS branch_policies (
  branch_id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
  cancel_window_hrs int NOT NULL DEFAULT 2,
  advance_required boolean NOT NULL DEFAULT false, advance_percent int NOT NULL DEFAULT 30 CHECK (advance_percent BETWEEN 0 AND 100),
  buffer_min int NOT NULL DEFAULT 0, booking_horizon_days int NOT NULL DEFAULT 30,
  slot_hold_min int NOT NULL DEFAULT 10, no_show_policy varchar(20) NOT NULL DEFAULT 'advance_kept' CHECK (no_show_policy IN ('advance_kept','advance_refunded','warning_only')),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, holiday_date date NOT NULL, reason varchar(120),
  UNIQUE (branch_id, holiday_date),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);

-- ---------- staff
CREATE TABLE IF NOT EXISTS staff_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users(id),
  employee_code varchar(24) NOT NULL,
  job_designation varchar(30) NOT NULL CHECK (job_designation IN ('Barber','Hair Stylist','Spa Therapist','Receptionist','Cleaner','Branch Manager','Owner','Other')),
  status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deactivated')),
  hire_date date, bio varchar(300),
  UNIQUE (tenant_id, employee_code), UNIQUE (tenant_id, id), UNIQUE (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id)
);
CREATE TABLE IF NOT EXISTS staff_branches (
  tenant_id uuid NOT NULL, staff_id uuid NOT NULL, branch_id uuid NOT NULL,
  PRIMARY KEY (staff_id, branch_id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS user_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, user_id uuid NOT NULL, role_id uuid NOT NULL REFERENCES roles(id),
  branch_id uuid, valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, assigned_by uuid REFERENCES users(id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ura_user ON user_role_assignments(tenant_id, user_id);

-- ---------- catalogue
CREATE TABLE IF NOT EXISTS service_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name varchar(80) NOT NULL, UNIQUE (tenant_id, name), UNIQUE (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category_id uuid, name varchar(120) NOT NULL, description varchar(300),
  duration_min smallint NOT NULL CHECK (duration_min BETWEEN 5 AND 480), buffer_min smallint NOT NULL DEFAULT 0,
  price_pkr numeric(12,2) NOT NULL CHECK (price_pkr >= 0), currency char(3) NOT NULL DEFAULT 'PKR',
  eligible_designations text[] NOT NULL DEFAULT '{Barber,Hair Stylist,Spa Therapist}',
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, name), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES service_categories(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS branch_services (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, service_id uuid NOT NULL,
  price_override_pkr numeric(12,2), active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (branch_id, service_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS staff_services (
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, staff_id uuid NOT NULL, service_id uuid NOT NULL,
  duration_override_min smallint,
  PRIMARY KEY (branch_id, staff_id, service_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS staff_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, staff_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL, end_time time NOT NULL, break_start time, break_end time,
  CHECK (end_time > start_time),
  UNIQUE (branch_id, staff_id, weekday),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS time_off (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, staff_id uuid NOT NULL,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, reason varchar(160),
  status varchar(10) NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  CHECK (end_at > start_at),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS availability_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, staff_id uuid NOT NULL,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  kind varchar(8) NOT NULL CHECK (kind IN ('block','extra')), reason varchar(200) NOT NULL,
  created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), CHECK (end_at > start_at),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id) ON DELETE CASCADE
);

-- ---------- customers and packages
CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id), full_name varchar(120) NOT NULL, phone varchar(30) NOT NULL, email varchar(160),
  communication_pref varchar(10) NOT NULL DEFAULT 'in_app' CHECK (communication_pref IN ('in_app','email','sms','whatsapp')),
  notes varchar(300), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone), UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_user_uq ON customers(tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS customer_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name varchar(80) NOT NULL, kind varchar(10) NOT NULL CHECK (kind IN ('monthly','yearly','custom')),
  price_pkr numeric(12,2) NOT NULL, validity_days int NOT NULL, discount_percent int NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  session_count int, benefits varchar(300), active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, name), UNIQUE (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS customer_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
  customer_id uuid NOT NULL, package_id uuid NOT NULL,
  starts_on date NOT NULL, ends_on date NOT NULL, remaining_usage int,
  price_snapshot_pkr numeric(12,2) NOT NULL, benefit_snapshot jsonb NOT NULL DEFAULT '{}',
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled','suspended')),
  sold_by uuid REFERENCES users(id), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id),
  FOREIGN KEY (tenant_id, package_id) REFERENCES customer_packages(tenant_id, id)
);

-- ---------- bookings and money
CREATE TABLE IF NOT EXISTS bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL, customer_id uuid NOT NULL, professional_id uuid NOT NULL,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  source varchar(10) NOT NULL CHECK (source IN ('online','walk_in','phone','admin')),
  status varchar(15) NOT NULL CHECK (status IN ('requested','pending_payment','confirmed','checked_in','in_service','completed','cancelled','no_show','rejected')),
  subtotal_pkr numeric(12,2) NOT NULL DEFAULT 0, discount_pkr numeric(12,2) NOT NULL DEFAULT 0, total_pkr numeric(12,2) NOT NULL DEFAULT 0,
  membership_id uuid, hold_expires_at timestamptz, assign_mode varchar(8) NOT NULL DEFAULT 'manual',
  policy_snapshot jsonb, notes varchar(300), cancel_reason varchar(200),
  created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at > start_at), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES staff_profiles(tenant_id, id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES customer_memberships(tenant_id, id),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (professional_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
    WHERE (status NOT IN ('cancelled','no_show','rejected'))
);
CREATE INDEX IF NOT EXISTS bookings_branch_day ON bookings(tenant_id, branch_id, start_at);
CREATE INDEX IF NOT EXISTS bookings_customer ON bookings(tenant_id, customer_id, start_at);
CREATE TABLE IF NOT EXISTS booking_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, booking_id uuid NOT NULL, service_id uuid NOT NULL, professional_id uuid NOT NULL,
  price_snapshot numeric(12,2) NOT NULL, duration_snapshot smallint NOT NULL, covered_by_membership boolean NOT NULL DEFAULT false,
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES staff_profiles(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS booking_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, booking_id uuid NOT NULL,
  from_status varchar(15), to_status varchar(15) NOT NULL, changed_by uuid REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now(), note varchar(200),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL, booking_id uuid NOT NULL,
  amount_pkr numeric(12,2) NOT NULL, currency char(3) NOT NULL DEFAULT 'PKR',
  kind varchar(10) NOT NULL DEFAULT 'balance' CHECK (kind IN ('advance','balance','refund')),
  method varchar(20) NOT NULL CHECK (method IN ('cash','card','bank_transfer','online_gateway','other')),
  status varchar(20) NOT NULL CHECK (status IN ('pending','succeeded','failed','refunded','partially_refunded')),
  provider_ref varchar(160), recorded_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, booking_id uuid NOT NULL,
  invoice_no varchar(30) NOT NULL, subtotal_pkr numeric(12,2) NOT NULL, discount_pkr numeric(12,2) NOT NULL DEFAULT 0,
  tax_pkr numeric(12,2) NOT NULL DEFAULT 0, total_pkr numeric(12,2) NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_no), UNIQUE (booking_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id)
);

-- ---------- support
CREATE TABLE IF NOT EXISTS reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, booking_id uuid NOT NULL UNIQUE, customer_id uuid NOT NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5), comment varchar(500),
  moderation_status varchar(10) NOT NULL DEFAULT 'visible' CHECK (moderation_status IN ('visible','hidden','flagged')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
  recipient_user_id uuid REFERENCES users(id), customer_id uuid, booking_id uuid,
  event_type varchar(30) NOT NULL, channel varchar(10) NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','email','sms','whatsapp')),
  message varchar(400) NOT NULL, status varchar(10) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','read')),
  sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notif_user ON notifications(tenant_id, recipient_user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS attendance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL, staff_id uuid NOT NULL,
  device_id varchar(40), event_type varchar(10) NOT NULL CHECK (event_type IN ('check_in','check_out')),
  event_time timestamptz NOT NULL, source varchar(10) NOT NULL DEFAULT 'device' CHECK (source IN ('device','manual')),
  recorded_by uuid REFERENCES users(id), note varchar(160),
  UNIQUE (staff_id, event_type, event_time),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_profiles(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS cleaning_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, branch_id uuid NOT NULL, assigned_to uuid,
  title varchar(120) NOT NULL, due_at timestamptz NOT NULL, status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  completed_at timestamptz,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assigned_to) REFERENCES staff_profiles(tenant_id, id)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, actor_id uuid REFERENCES users(id),
  action varchar(60) NOT NULL, target_type varchar(40), target_id varchar(60), metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_tenant ON audit_logs(tenant_id, created_at DESC);
