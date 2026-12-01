# GroomSlot: Salon Appointment Booking System

Multi-tenant SaaS platform for men's grooming salons. Each salon (tenant) manages its own services,
barbers, working hours and appointment policies, and no salon can see another salon's data.

The full analysis and design is in [`docs/GroomSlot_Report_v1.docx`](docs/GroomSlot_Report_v1.docx).
That report is the blueprint for this code (requirement IDs such as `FR-AUTH-01` are used in comments and tests).

## Stack (Chapter 11)
Node.js + Express, PostgreSQL (row-level security), JWT + bcrypt, React + Vite (client, Sprint 3), Socket.IO (Sprint 3), Docker.

## Run it
```bash
docker compose up --build        # PostgreSQL + API on http://localhost:4000
# or without Docker:
cd server && cp .env.example .env && npm install
npm run db:reset                 # schema + row-level security + demo data
npm run dev
```
Demo logins (password `Password@123`), send the salon in an `X-Tenant` header or use `salon-a.localhost`:

| Salon | Role | Login |
|---|---|---|
| salon-a (Premium, advance 30%) | Owner / Receptionist / Barber / Customer | owner.a@salon-a.test / sana@salon-a.test / ali@salon-a.test / salon-a.customer.a@example.test |
| salon-b (Basic, no advance, closed Sunday) | Owner / Barber | owner.b@salon-b.test / imran@salon-b.test |
| platform | Admin (`POST /api/auth/admin/login`) | admin@groomslot.test |

## Tests
```bash
# needs a PostgreSQL server; the test database is dropped and rebuilt on every run
TEST_ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/groomslot_test npm test
```

## Progress
| Sprint | Scope | State |
|---|---|---|
| 2 | Schema, tenant resolver, auth + roles, salon settings, services, staff and schedules, platform admin | done |
| 3 | Availability engine, online + walk-in booking, billing, notifications, barber dashboard, React client | next |
| 4 | Advance payment (mock), attendance simulator, memberships, feedback, deployment | planned |

Deviations from the report are listed in [`docs/CHANGES_FOR_REPORT.md`](docs/CHANGES_FOR_REPORT.md) and will be folded into the final report.
