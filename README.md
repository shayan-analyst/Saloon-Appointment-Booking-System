# GroomSlots: Salon Appointment Booking SaaS

Multi-tenant SaaS for men's grooming salons (Software Engineering Project 12). Salons run bookings, branches, staff, shifts,
memberships and reports from one platform; customers discover salons and book slots online. Built from
*GroomSlots Final Academic Project Report*.

## What is in the box
- **Multi-tenant, shared schema**: `tenant_id` on every tenant table, composite foreign keys, PostgreSQL **row-level security**
  forced for the app role (`groomslot_app`). The tenant comes from the `X-Tenant` header and the user's membership.
- **Seven user classes**: Super Admin, Salon Owner, Branch Manager, Receptionist, Service Professional, Cleaner, Customer.
  Job designation is stored separately from the application role. System role templates + custom roles built from 37 permission keys,
  with branch-scoped assignments and a **permission-safety rule** (you can only grant permissions you hold).
- **Plans enforced on the server**: Free (1 branch, 5 staff/branch), Standard (2, 5), Premium (4, 10), plus plan features
  (custom roles, memberships, audit depth, report export).
- **Booking engine**: slots from shifts − breaks − time off − blocks + extra hours − existing bookings (+ buffer); auto or manual professional;
  slot hold with advance payment (mock gateway); cancel/reschedule with the branch policy; no-show policy; status history;
  database exclusion constraint prevents double booking; walk-in and checkout with invoice.
- Customer memberships (percent discount or session packs), reviews, notifications, attendance (kiosk/manual), cleaning tasks,
  reports, audit log, Super Admin console.

## Demo data (live demo)
3 salons / 7 branches / 39 employees (+3 owners) / 280 customers / ~2,600 bookings with payments, invoices, reviews and 14 days of attendance:
Xypex Studio (Premium, 4 branches, 24 staff), Glow Theory (Standard, 2, 10), Evolve (Free, 1, 5).
All passwords: `@12345678`.

| Role | Login |
|---|---|
| Super Admin | superadmin@groomslots.com |
| Owner (Xypex / Glow / Evolve) | owner@xypexstudio.com / owner@glowtheory.com / owner@evolvesalon.com |
| Branch Manager | manager.xyp01@xypexstudio.com |
| Receptionist | reception.xyp01@xypexstudio.com |
| Barber / Hair Stylist / Spa | barber1.xyp01@… / stylist1.xyp01@… / spa1.xyp02@xypexstudio.com |
| Cleaner | cleaner.xyp01@xypexstudio.com |
| Customer | customer1@xypexstudio.com (also customer2..5, per salon) |

## Run locally
```bash
cd server && npm install
ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/groomslots npm run db:reset   # schema + RLS + demo data
DATABASE_URL=postgres://groomslot_app:groomslot_app@localhost:5432/groomslots npm run dev      # API on :4000
cd ../client && npm install && npm run dev                                                    # UI on :5173 (proxies /api)
```
Or `docker compose up --build` for PostgreSQL + API.

## Tests
`cd server && npm test` rebuilds a `groomslots_test` database (schema, policies, reference data, demo structure) and runs 27 API tests:
auth lockout, role scope, tenant isolation (API and database level), booking conflicts, hold expiry, cancel policy, plan limits,
permission safety, reports, attendance, Super Admin.

## Layout
- `server/src/db`: `schema.sql`, `policies.sql` (RLS), `reference.sql`, `demo_structure.sql`, `demo_activity.sql`, `setup.js`
- `server/src/modules`: `auth`, `public`, `bookings`, `org` (branches, services, plans), `people` (employees, roles, shifts), `customers`, `ops`, `admin`
- `client/src`: React + Vite (hash router); `pages/` for public, customer, staff and Super Admin screens

## Hosting
API on Vercel (`server/`, `vercel.json` routes everything to `api/index.js`) or Render (`render.yaml`); database on Neon.
Env: `DATABASE_URL` (pooled URL, role `groomslot_app`), `JWT_SECRET`, `CORS_ORIGIN`, `NODE_ENV=production`.
Client on Vercel (`client/`): set `VITE_API_URL` to the API address. See `docs/DEPLOY.md`.
