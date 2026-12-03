# Deployment: Neon + Render + Vercel

| Part | Host | Notes |
|---|---|---|
| Database | Neon (PostgreSQL, eu-west-2) | project "Saloon booking management" |
| API | Render web service (`render.yaml`) | runs migrations on start |
| Client | Vercel | needs `VITE_API_URL` = Render URL |

## Two connection strings
- `ADMIN_DATABASE_URL`: Neon **direct** host (the pooled host without `-pooler`), user `neondb_owner`. Used only by `db:bootstrap` (schema, policies, demo data).
- `DATABASE_URL`: Neon **pooled** host, user `groomslot_app`, password = `APP_DB_PASSWORD`. Used by the API. This role has no BYPASSRLS, so tenant isolation stays enforced.

Because every request sets the tenant with `set_config(..., true)` inside one transaction, the API works through Neon's transaction pooler.

Example: `postgresql://groomslot_app:<APP_DB_PASSWORD>@ep-xxxx-pooler.c-3.eu-west-2.aws.neon.tech/neondb?sslmode=require`

## Render environment
`NODE_ENV=production`, `DATABASE_URL`, `ADMIN_DATABASE_URL`, `APP_DB_PASSWORD`, `JWT_SECRET` (auto), `CORS_ORIGIN` (Vercel URL), `SEED_DEMO=true` for the first deploy only.

Never commit connection strings; `.env` is git-ignored.
