# Where the data lives

There is no cloud SQL Server for this project right now, so the storage plan is:

| Purpose | Where | Why |
|---|---|---|
| Live data (bookings, payments, users) | **PostgreSQL**, run locally with Docker (`docker compose up`). Later: any free managed PostgreSQL | Booking needs real transactions. The no-double-booking rule is a database constraint, and tenant isolation uses row-level security. Neither can be done in a spreadsheet |
| Demo / seed data | **Excel**: `data/demo-data.xlsx` on GitHub | Easy to read and edit in Excel; `npm run db:reset` loads it (Appendix A of the report) |
| Exports and backups | **Excel**: `npm run db:export` writes `data/export.xlsx` (no password hashes) | Hand data to Power BI or Fabric, or keep a snapshot |
| Reporting (optional, later) | **Microsoft Fabric** Warehouse or Lakehouse | Fabric is read-only analytics here, fed from PostgreSQL by an export or sync job. The booking system never depends on it being online |

## Why not Excel on GitHub as the live database
- Two receptionists saving at the same time would overwrite each other, and a booking race is exactly the failure the system exists to prevent.
- Every change would be a Git commit, so bookings would be slow and the history would be full of customers' phone numbers and emails (a privacy problem in a public repo).
- No transactions, no constraints, no row-level security.

## Fabric connection (planned, Sprint 4 if time allows)
Fabric Warehouse speaks the SQL Server protocol, so a small job can copy report tables (bookings, payments, attendance) into it using the `mssql` package, or the Excel export can be dropped into a Lakehouse. Needs: Fabric workspace, a service principal, and the Warehouse connection string.
