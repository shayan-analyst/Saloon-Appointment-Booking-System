# GroomSlot client (React + Vite)

Customer booking UI. Staff screens (reception, barber, owner, admin) follow in the next sprint.

## Run locally
```
cd client
cp .env.example .env      # set VITE_API_URL to the API address
npm install
npm run dev
```

## Hosting (Vercel)
Root Directory `client`, framework Vite, build `npm run build`, output `dist`.
Set `VITE_API_URL` (Production) to the deployed API address, then redeploy. The API must list this site in `CORS_ORIGIN`.
