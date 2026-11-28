# Tablestand POS

Point of sale for a few restaurants: floor plan, eat-here and takeaway orders, PromptPay bills, reports, in Thai and English.
One Next.js app (TypeScript) serves both the tablet screens and the API. Everything here is free and open source.

## What works today
- **Sign-in** with mobile number + 6-digit PIN only. New owners get a one-time temporary PIN from you (the admin) and choose their own at first sign-in.
  Lockouts after wrong PINs, rate limits, refresh-token rotation, an audit trail, and the same answer for unknown numbers as for wrong PINs.
- **Owners and restaurants**: create a restaurant (it starts with four tables), list your restaurants, Lock / Sign out, 10-minute auto-lock.
- **Next**: floor plan, menu, orders, bills and payments, reports, live updates — see `docs/api/openapi.yaml`.

## Run it on your computer
Needs Node 20.9+ (24 recommended). No database to install: development uses PGlite, real PostgreSQL that runs inside Node and stores its data in `./.data`.

```bash
npm install
npm run admin -- create-owner "Somchai" 0811111111 "Krua Somchai"   # prints a temporary PIN
npm run dev                                                          # http://localhost:3000
```

Sign in with that phone number and the temporary PIN, then choose your own PIN.

## Admin commands
You are the admin, so there is no admin website — just commands on the server.

| Command | What it does |
|---|---|
| `npm run admin -- create-owner "<name>" <phone> ["<restaurant>"]` | New owner (+ optional first restaurant). Prints a temporary PIN: works once, 72 hours. |
| `npm run admin -- new-pin <phone>` | Forgotten PIN or locked account: new temporary PIN, signs them out everywhere. |
| `npm run admin -- list` | Owners and their PIN status. |

In Docker: `docker compose run --rm admin <command>`.

## Checks
```bash
npm test            # Vitest: migrations + every sign-in path, against in-memory Postgres
npm run typecheck
npm run lint
npm run build
```

## Deploy for free (one server)
Runs on any machine with Docker — Oracle Cloud's Always Free server or a computer you own.

1. Point a free domain (e.g. from duckdns.org) at the server's public IP. Open ports 80 and 443.
2. `cp .env.example .env` and fill it in (`openssl rand -base64 48` for each secret). **Never change `PIN_PEPPER` after the first owner is created** — every PIN would stop working.
3. `docker compose up -d --build` — starts Postgres, the app, and Caddy, which gets a free HTTPS certificate automatically.
4. `docker compose run --rm admin create-owner "Malee" 0899999999 "Krua Malee"`
5. Backups: add `./deploy/backup.sh` to cron (nightly `pg_dump`, optional copy to Google Drive with rclone). No free host backs up your data for you.

## Layout
```
src/app/            screens (page.tsx) and API route handlers (api/v1/...)
src/components/     tablet UI: sign-in, app shell
src/lib/            browser-side API client, EN/TH strings
src/server/         database, auth, accounts — server only
db/migrations/      SQL migrations (run automatically on start-up)
scripts/admin.ts    admin commands
tests/              Vitest tests
docs/               API spec (openapi.yaml) and the clickable prototype (prototype/pos.html)
deploy/             Caddyfile, backup script
tools/              fix-ai-slop-design skill package
```
