# Tablestand POS

Point of sale for a few restaurants: floor plan, eat-here and takeaway orders, PromptPay bills, reports, in Thai and English.
One Next.js app (TypeScript) serves both the tablet screens and the API. Everything here is free and open source.

## What works today
- **Sign-in** with mobile number + 6-digit PIN only. New owners get a one-time temporary PIN from you (the admin) and choose their own at first sign-in.
  Lockouts after wrong PINs, rate limits, refresh-token rotation, an audit trail, and the same answer for unknown numbers as for wrong PINs.
- **Owners and restaurants**: create a restaurant (it starts with four tables), list your restaurants, Lock / Sign out, 10-minute auto-lock.
- **Floor plan**: drag tables to match the room (snaps to a grid, saved in one go on Done), add, rename, resize, turn and remove tables, group them into areas. Each table shows its seats, and once orders exist, its running total and how long it's been open.
- **Menu**: dishes with English and optional Thai names, prices in baht, categories, a sold-out switch. Edits save as you type; removed dishes are archived so old bills keep them.
- **Orders**: tap a table to take its order, or start a takeaway (numbered T-001, T-002 … each day; eat-here orders are D-001 …). Tap dishes to add them, change quantities, add notes ("no chilli"), set guests or the customer's name, cancel an order. Prices come from the menu at the moment a dish is added. Quick taps are sent in order, a retried request can't open a second order, and two tablets changing the same order don't overwrite each other. Tables show their running total; the floor plan and takeaway list refresh every 15 seconds.
- **Bills and payment**: "Summarize bill" freezes the order and shows a receipt (service charge, VAT added or included, optional discount, bill number like 20261129-0001) next to a real Thai QR Payment / PromptPay code for the exact amount. Then "Paid by PromptPay" or "Paid in cash" (with change worked out); "Back to order" if something needs changing. Paying frees the table. The QR text matches the open-source `promptpay-qr` library byte for byte (checked in the tests). Tablestand can't see your bank account, so staff confirm a QR payment by checking the bank app or the customer's slip.
- **Settings**: restaurant name, PromptPay ID (with a ฿1 test QR to scan with your own banking app), service charge, VAT, "prices include VAT".
- **Reports** (owners and managers): sales, bills, average bill, PromptPay share and today; a chart of sales per day for the last 30 trading days (point at a bar for the numbers, tap it to see that day's bills); a table by day split into PromptPay and cash; dishes ordered, most first; bill history with each bill's dishes. Only paid bills count; cancelled orders and voided dishes are left out. A trading day starts at 05:00, so late-night bills count for the evening before.
- **Next**: instant live updates between tablets, staff accounts — see `docs/api/openapi.yaml`.

## Run it on your computer
Needs Node 20.9+ (24 recommended). No database to install: development uses PGlite, real PostgreSQL that runs inside Node and stores its data in `./.data`.

```bash
npm install
npm run admin -- create-owner "Somchai" 0811111111 "Krua Somchai"   # prints a temporary PIN
npm run dev                                                          # http://localhost:3000
```

Sign in with that phone number and the temporary PIN, then choose your own PIN.

Don't run `npm run build` while `npm run dev` is running: they share the `.next` folder and the dev server can end up serving old styles (if it happens, stop it, delete `.next`, start again).

The development database can only be open in one program at a time, so **stop `npm run dev` before running an admin command**, then start it again. The admin command tells you if you forget. Production uses PostgreSQL, where admin commands work while the app is running.

## Using Neon (hosted Postgres)
1. In the Neon dashboard choose **Connect**, turn on **Connection pooling**, and copy the connection string.
2. Create `.env.local` in the project folder (Git ignores it) with:
   ```
   DATABASE_URL=postgresql://…-pooler….neon.tech/neondb?sslmode=require&channel_binding=require
   PIN_PEPPER=…   # openssl rand -base64 48 — the same value everywhere this database is used, never changed
   JWT_SECRET=…   # openssl rand -base64 48
   ```
3. `npm run admin -- list` — the first line says which database it reached; tables are created on first use.
4. `npm run admin -- create-owner …` to create owners there, then `npm run dev`.

Neon's free plan sleeps after a few minutes without use; the first request afterwards takes a moment longer. Neon keeps a short restore history, but run `deploy/backup.sh`-style `pg_dump` backups too if the data matters.

## Admin console (/admin)
A web page for the Tablestand team: create owners (with an optional first restaurant), give a new temporary PIN to someone who forgot theirs or is locked out, sign every device out (lost tablet), turn an account off or on, change a name or phone number, and read an owner's sign-in history. Temporary PINs appear once in large type, with a ready-made message to paste into LINE.

Sign-in is email + password + a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password …). Admin accounts can only be made on the server:

```bash
npm run admin -- create-admin you@example.com "Your name"   # prints a password and a QR code to scan
```

Then open `/admin`. 5 failed sign-ins lock the admin account for 15 minutes; each code works once; the session lasts 8 hours in a cookie page scripts can't read. Lost your phone or password: `npm run admin -- reset-admin you@example.com`.

## Admin commands
You are the admin, so there is no admin website — just commands on the server.

| Command | What it does |
|---|---|
| `npm run admin -- create-owner "<name>" <phone> ["<restaurant>"]` | New owner (+ optional first restaurant). Prints a temporary PIN: works once, 72 hours. |
| `npm run admin -- new-pin <phone>` | Forgotten PIN or locked account: new temporary PIN, signs them out everywhere. |
| `npm run admin -- list` | Owners and their PIN status. |
| `npm run admin -- create-admin <email> "<name>"` | An account for the admin console. Prints a password and a 2FA QR code, once. |
| `npm run admin -- reset-admin <email>` | Lost password or phone: new password and new 2FA code; the old ones stop working. |
| `npm run admin -- list-admins` | Admin accounts and when they last signed in. |

In Docker: `docker compose run --rm admin <command>`.

## Checks
```bash
npm test            # Vitest: migrations + every sign-in path, against in-memory Postgres
npm run typecheck
npm run lint
npm run build
```

## Deploy on Vercel + Neon
No server to look after: Vercel runs the app (pinned to Singapore in `vercel.json`), Neon holds the data, and every `git push` deploys.
Step by step (Thai): **[docs/deploy-vercel.md](docs/deploy-vercel.md)**. Set `DATABASE_URL` (Neon, pooled), `PIN_PEPPER` and `JWT_SECRET` in the Vercel project, using the same values as your `.env.local`.

- Migrations run in one transaction behind a Postgres advisory lock, so many copies starting at once apply them exactly once.
- Rate limits are counted in Postgres (`rate_limits`), shared by every copy.
- Admin commands (`npm run admin -- …`) run from your own computer against the same Neon database.
- `.github/workflows/backup.yml` makes an encrypted nightly `pg_dump` kept 90 days as a GitHub Actions artifact (needs the `NEON_DATABASE_URL` and `BACKUP_PASSPHRASE` repository secrets).
- Vercel's free Hobby plan is for personal, non-commercial use.

## Deploy for free (one server)
Runs on any machine with Docker — Oracle Cloud's Always Free server or a computer you own.

**Oracle Cloud step by step (Thai): [docs/deploy-oracle.md](docs/deploy-oracle.md).** On the server it's one command, which also updates to the latest code when run again:
```bash
curl -fsSL https://raw.githubusercontent.com/tewpanuwich/tablestand-pos/main/deploy/oracle-setup.sh | bash -s -- myshop.duckdns.org
```

Or by hand:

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
