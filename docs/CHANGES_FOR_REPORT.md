# Changes to carry into the final report

Collected while building so the updated report matches the real system.

## Project facts
- Single developer, no group and no named supervisor: update the title page, Chapter 3 (Scrum roles table, "review with the supervisor"), Chapter 5 purpose text, Appendix wording.

## Design decisions made during Sprint 2
- `bcryptjs` (pure JavaScript bcrypt) instead of native `bcrypt`: same hashing, no build tools needed in Docker/CI.
- Tenant context for row-level security is set per transaction (`set_config(..., true)` inside `BEGIN`), not per query as in the Chapter 11 sketch, because pooled connections would otherwise leak or lose the setting. See `server/src/db/pool.js`.
- Added `resolve_tenant(slug)` (SECURITY DEFINER) so an unauthenticated request can find its salon without opening the `tenants` table.
- Added tables not in the Chapter 8 list: `holidays` (FR-TEN-01), `barber_days_off` (FR-STF-02).
- `work_schedules` gets `break_start/break_end` (availability uses breaks, FR-AVL-01); `tenant_id` added to `barber_services`, `booking_items`, `payments`, `invoices`, `membership_usage`, `custom_package_items` so row-level security applies to every table.
- Composite foreign keys `(tenant_id, id)` on bookings, schedules, services etc. so a row cannot point to another salon (stronger than the "application layer" check in Section 8.5).
- `bookings.policy_snapshot` (JSONB) added so policy changes affect only later bookings (FR-TEN-05); `bookings.hold_expires_at` and `assign_mode` added for slot hold and auto/manual.
- Users: `failed_attempts`, `locked_until` (FR-AUTH-06); `password_hash` nullable for walk-in profiles without a portal; unique phone per salon.
- Timestamps are `timestamptz` (UTC) rather than plain `timestamp`.
- Plan `features` stored as JSON per plan (Table 9.2 feature matrix); Premium "unlimited" barbers stored as 9999.
- API paths: `/api/auth`, `/api/salons/register`, `/api/admin/*`, `/api/settings`, `/api/services`, `/api/staff`, `/api/staff/barbers`, `/api/public/salon`.
- Platform Admin login is a separate endpoint (`/api/auth/admin/login`).

## Test evidence for Chapter 12 (Sprint 2)
- 35 automated tests pass (auth, lockout, cross-tenant isolation at API and database level, RBAC, price hiding for barbers, plan limits, salon approval flow, settings, staff enrollment, double-booking constraint).

## Sprint 3 (booking core) - deviations and additions
- Added `tenant_settings.timezone` (default Asia/Karachi); all slot maths run in salon-local minutes.
- Availability engine, online + walk-in booking, advance hold with expiry, mock payment gateway (`tok_fail` fails), bill/invoice, cancellation refund rules, no-show, status flow, barber 5-minute alert feed (HTTP polling first; Socket.IO planned), in-app and email notifications (nodemailer, JSON transport by default).
- Walk-in customers get a profile without a password; matched by phone or email.
- Tests: 63 passing (28 new booking tests).
