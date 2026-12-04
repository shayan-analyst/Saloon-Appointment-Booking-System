-- GroomSlot schema (Chapter 8). Shared schema, tenant_id on every tenant-owned table.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE saas_plans (
  plan_id        SERIAL PRIMARY KEY,
  name           VARCHAR(30) NOT NULL UNIQUE,
  monthly_price  NUMERIC(10,2) NOT NULL DEFAULT 0,
  max_barbers    INT NOT NULL,
  features       JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE tenants (
  tenant_id   SERIAL PRIMARY KEY,
  plan_id     INT NOT NULL REFERENCES saas_plans(plan_id),
  salon_name  VARCHAR(120) NOT NULL,
  slug        VARCHAR(60) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
  status      VARCHAR(15) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Active','Suspended','Removed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_settings (
  tenant_id         INT PRIMARY KEY REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  advance_required  BOOLEAN NOT NULL DEFAULT FALSE,
  advance_percent   INT NOT NULL DEFAULT 30 CHECK (advance_percent BETWEEN 0 AND 100),
  cancel_window_hrs INT NOT NULL DEFAULT 2 CHECK (cancel_window_hrs >= 0),
  slot_hold_min     INT NOT NULL DEFAULT 10 CHECK (slot_hold_min BETWEEN 1 AND 120),
  timezone          VARCHAR(40) NOT NULL DEFAULT 'Asia/Karachi',
  no_show_policy    VARCHAR(40) NOT NULL DEFAULT 'advance_kept' CHECK (no_show_policy IN ('advance_kept','advance_refunded','warning_only'))
);

CREATE TABLE branches (
  branch_id  SERIAL PRIMARY KEY,
  tenant_id  INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  name       VARCHAR(80) NOT NULL,
  address    VARCHAR(200),
  phone      VARCHAR(20),
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (tenant_id, branch_id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE business_hours (
  hour_id    SERIAL PRIMARY KEY,
  tenant_id  INT NOT NULL,
  branch_id  INT NOT NULL,
  weekday    SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Sunday
  open_time  TIME,
  close_time TIME,
  is_closed  BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (branch_id, weekday),
  CHECK (is_closed OR (open_time IS NOT NULL AND close_time IS NOT NULL AND close_time > open_time)),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, branch_id) ON DELETE CASCADE
);

CREATE TABLE holidays (
  holiday_id   SERIAL PRIMARY KEY,
  tenant_id    INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  holiday_date DATE NOT NULL,
  label        VARCHAR(80),
  UNIQUE (tenant_id, holiday_date)
);

CREATE TABLE users (
  user_id         SERIAL PRIMARY KEY,
  tenant_id       INT REFERENCES tenants(tenant_id) ON DELETE CASCADE,  -- NULL for the Super Owner (platform)
  branch_id       INT,                                                 -- staff work at one branch; Owner and Customer have none
  role            VARCHAR(15) NOT NULL CHECK (role IN ('Admin','Owner','Receptionist','Barber','Customer')),
  name            VARCHAR(100) NOT NULL,
  email           VARCHAR(120),
  phone           VARCHAR(20) NOT NULL,
  password_hash   VARCHAR(100),                                      -- NULL for walk-in profiles without portal
  device_user_id  VARCHAR(30),
  status          VARCHAR(10) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((role = 'Admin') = (tenant_id IS NULL)),
  CHECK ((role IN ('Receptionist','Barber')) = (branch_id IS NOT NULL)),
  UNIQUE (tenant_id, user_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, branch_id)
);
CREATE UNIQUE INDEX users_email_uq  ON users (COALESCE(tenant_id, 0), lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX users_phone_uq  ON users (COALESCE(tenant_id, 0), phone);
CREATE INDEX users_branch_idx ON users (branch_id) WHERE branch_id IS NOT NULL;
CREATE UNIQUE INDEX users_device_uq ON users (tenant_id, device_user_id) WHERE device_user_id IS NOT NULL;

CREATE TABLE work_schedules (
  schedule_id SERIAL PRIMARY KEY,
  tenant_id   INT NOT NULL,
  barber_id   INT NOT NULL,
  weekday     SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  break_start TIME,
  break_end   TIME,
  UNIQUE (barber_id, weekday),
  CHECK (end_time > start_time),
  CHECK ((break_start IS NULL) = (break_end IS NULL)),
  FOREIGN KEY (tenant_id, barber_id) REFERENCES users(tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE barber_days_off (
  off_id    SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL,
  barber_id INT NOT NULL,
  off_date  DATE NOT NULL,
  reason    VARCHAR(120),
  UNIQUE (barber_id, off_date),
  FOREIGN KEY (tenant_id, barber_id) REFERENCES users(tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE services (
  service_id   SERIAL PRIMARY KEY,
  tenant_id    INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  name         VARCHAR(80) NOT NULL,
  duration_min INT NOT NULL CHECK (duration_min > 0 AND duration_min <= 480),
  price        NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  is_standard  BOOLEAN NOT NULL DEFAULT FALSE,   -- standard services (haircut, beard trim) are covered by package visits
  UNIQUE (tenant_id, service_id)
);
CREATE UNIQUE INDEX services_name_uq ON services (tenant_id, lower(name)) WHERE is_active;

CREATE TABLE barber_services (
  tenant_id  INT NOT NULL,
  barber_id  INT NOT NULL,
  service_id INT NOT NULL,
  PRIMARY KEY (barber_id, service_id),
  FOREIGN KEY (tenant_id, barber_id)  REFERENCES users(tenant_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, service_id) ON DELETE CASCADE
);

CREATE TABLE membership_plans (
  plan_id         SERIAL PRIMARY KEY,
  tenant_id       INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  tier            VARCHAR(15) NOT NULL CHECK (tier IN ('Bronze','Silver','Gold','Platinum')),
  billing_cycle   VARCHAR(10) NOT NULL CHECK (billing_cycle IN ('monthly','yearly')),
  price           NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  visits_included INT,                       -- NULL = unlimited
  discount_percent INT NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  benefits        TEXT,
  includes_premium BOOLEAN NOT NULL DEFAULT FALSE, -- visits also cover premium services (Platinum)
  no_advance      BOOLEAN NOT NULL DEFAULT FALSE, -- member is exempt from the advance payment (Gold, Platinum)
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (tenant_id, plan_id),
  UNIQUE (tenant_id, tier, billing_cycle)
);

CREATE TABLE customer_memberships (
  membership_id SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL,
  customer_id   INT NOT NULL,
  plan_id       INT,                         -- NULL for a custom package
  start_date    DATE NOT NULL,
  end_date      DATE NOT NULL,
  visits_left   INT,
  discount_percent INT NOT NULL DEFAULT 0,
  status        VARCHAR(10) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Expired','Cancelled')),
  price_paid    NUMERIC(10,2) NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, membership_id),
  CHECK (end_date >= start_date),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES users(tenant_id, user_id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES membership_plans(tenant_id, plan_id)
);

CREATE TABLE custom_package_items (
  item_id       SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL,
  membership_id INT NOT NULL,
  service_id    INT NOT NULL,
  quantity      INT NOT NULL CHECK (quantity > 0),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES customer_memberships(tenant_id, membership_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, service_id)
);

-- Deals the salon offers to its customers: automatic or by code, percent or fixed amount
CREATE TABLE offers (
  offer_id      SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  title         VARCHAR(80) NOT NULL,
  description   TEXT,
  code          VARCHAR(20),                  -- NULL = applied automatically
  discount_type VARCHAR(8) NOT NULL CHECK (discount_type IN ('percent','flat')),
  value         NUMERIC(10,2) NOT NULL CHECK (value > 0),
  min_amount    NUMERIC(10,2) NOT NULL DEFAULT 0,
  valid_from    DATE NOT NULL,
  valid_to      DATE NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (tenant_id, offer_id),
  CHECK (valid_to >= valid_from),
  CHECK (discount_type <> 'percent' OR value <= 100)
);
CREATE UNIQUE INDEX offers_code_uq ON offers (tenant_id, upper(code)) WHERE code IS NOT NULL;

CREATE TABLE bookings (
  booking_id    SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  branch_id     INT NOT NULL,
  customer_id   INT NOT NULL,
  barber_id     INT NOT NULL,
  created_by    INT,
  source        VARCHAR(10) NOT NULL CHECK (source IN ('online','walk_in')),
  assign_mode   VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (assign_mode IN ('manual','auto')),
  start_time    TIMESTAMPTZ NOT NULL,
  end_time      TIMESTAMPTZ NOT NULL,
  status        VARCHAR(15) NOT NULL CHECK (status IN ('Pending Payment','Confirmed','Waiting','In Progress','Completed','Cancelled','No-show')),
  total_amount  NUMERIC(10,2) NOT NULL DEFAULT 0,
  advance_paid  NUMERIC(10,2) NOT NULL DEFAULT 0,
  membership_id INT,
  offer_id      INT,
  hold_expires_at TIMESTAMPTZ,
  policy_snapshot JSONB,                      -- salon policies at booking time (FR-TEN-05)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, booking_id),
  CHECK (end_time > start_time),
  FOREIGN KEY (tenant_id, branch_id)   REFERENCES branches(tenant_id, branch_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES users(tenant_id, user_id),
  FOREIGN KEY (tenant_id, barber_id)   REFERENCES users(tenant_id, user_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES customer_memberships(tenant_id, membership_id),
  FOREIGN KEY (tenant_id, offer_id)      REFERENCES offers(tenant_id, offer_id),
  -- a barber can never have two live bookings that overlap (FR-AVL-04)
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    barber_id WITH =, tstzrange(start_time, end_time, '[)') WITH &&
  ) WHERE (status NOT IN ('Cancelled','No-show'))
);
CREATE INDEX bookings_tenant_start_idx ON bookings (tenant_id, start_time);
CREATE INDEX bookings_barber_start_idx ON bookings (barber_id, start_time);
CREATE INDEX bookings_branch_start_idx ON bookings (branch_id, start_time);

CREATE TABLE booking_items (
  item_id     SERIAL PRIMARY KEY,
  tenant_id   INT NOT NULL,
  booking_id  INT NOT NULL,
  service_id  INT NOT NULL,
  price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  covered_by_package BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, booking_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, service_id)
);

CREATE TABLE membership_usage (
  usage_id      SERIAL PRIMARY KEY,
  tenant_id     INT NOT NULL,
  membership_id INT NOT NULL,
  booking_id    INT NOT NULL,
  used_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES customer_memberships(tenant_id, membership_id),
  FOREIGN KEY (tenant_id, booking_id)    REFERENCES bookings(tenant_id, booking_id)
);

CREATE TABLE payments (
  payment_id SERIAL PRIMARY KEY,
  tenant_id  INT NOT NULL,
  booking_id INT NOT NULL,
  amount     NUMERIC(10,2) NOT NULL,
  method     VARCHAR(10) NOT NULL CHECK (method IN ('cash','card','online')),
  type       VARCHAR(10) NOT NULL CHECK (type IN ('advance','final','refund')),
  status     VARCHAR(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Paid','Failed')),
  reference  VARCHAR(60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, booking_id) ON DELETE CASCADE
);

CREATE TABLE invoices (
  invoice_id SERIAL PRIMARY KEY,
  tenant_id  INT NOT NULL,
  booking_id INT NOT NULL,
  subtotal   NUMERIC(10,2) NOT NULL,
  discount   NUMERIC(10,2) NOT NULL DEFAULT 0,
  total      NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, booking_id) ON DELETE CASCADE
);

CREATE TABLE notifications (
  notification_id SERIAL PRIMARY KEY,
  tenant_id  INT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  user_id    INT,
  channel    VARCHAR(10) NOT NULL CHECK (channel IN ('email','in_app','sms')),
  type       VARCHAR(30) NOT NULL,
  message    TEXT NOT NULL,
  status     VARCHAR(10) NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued','Sent','Failed')),
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE attendance_logs (
  log_id    SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL,
  staff_id  INT NOT NULL,
  log_date  DATE NOT NULL,
  check_in  TIMESTAMPTZ,
  check_out TIMESTAMPTZ,
  source    VARCHAR(10) NOT NULL DEFAULT 'device' CHECK (source IN ('device','manual')),
  note      VARCHAR(200),
  UNIQUE (staff_id, log_date),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES users(tenant_id, user_id) ON DELETE CASCADE
);

CREATE TABLE feedback (
  feedback_id    SERIAL PRIMARY KEY,
  tenant_id      INT NOT NULL,
  booking_id     INT NOT NULL,
  service_rating INT NOT NULL CHECK (service_rating BETWEEN 1 AND 5),
  barber_rating  INT NOT NULL CHECK (barber_rating BETWEEN 1 AND 5),
  comment        VARCHAR(500),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, booking_id) ON DELETE CASCADE
);
