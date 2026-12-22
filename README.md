# Auto detailing web system

Public site, customer dashboard and admin dashboard for an auto detailing business. Plan and traceability: [docs/phase-0-plan.md](docs/phase-0-plan.md). Phase reports: [docs/phase-1-report.md](docs/phase-1-report.md).

## Run it

Step-by-step for your own computer: [RUN-LOCALLY.md](RUN-LOCALLY.md).

```bash
npm install
npm run create-admin -- owner@example.com "a-long-password" "Owner"
npm run dev
```

Without `DATABASE_URL`, the app uses an embedded PostgreSQL (PGlite) in `.data/pglite`. Settings are listed in [.env.example](.env.example).

## Tests

```bash
npm run typecheck
npm test          # Vitest: services and policy on an in-memory database
npm run test:e2e  # Playwright: production build, fresh database, real pages
```

The browser tests turn on test hooks (`TEST_HOOKS=1`) for clock control and mailbox reads. The hooks answer 404 unless that flag is set **and** the embedded database is in use.

The browser suite also starts a second server on port 3101 from the same build with `HTTPS_ONLY=1`, for the HTTPS checks (TC-013 s2). A second Playwright project runs the booking-flow browser test (TC-079) in the installed Google Chrome (`channel: "chrome"`).

## Production checklist

- **HTTPS (NFR-5).**
  - Put the app behind a reverse proxy that ends TLS, for example Caddy, nginx or the host's load balancer.
  - Set `HTTPS_ONLY=1`, `TRUSTED_PROXY_HOPS=1` (one proxy) and `APP_URL=https://your-domain`. Keep `COOKIE_SECURE` at its default.
  - Plain-HTTP requests then get a 308 redirect to https:// with no page content. HTTPS responses carry `Strict-Transport-Security: max-age=63072000; includeSubDomains`.
  - The proxy must set `X-Forwarded-Proto`. Without `TRUSTED_PROXY_HOPS` the header is ignored.
- **Database.** Set `DATABASE_URL` to PostgreSQL for production; the embedded database is for development.
- **Backups (NFR-9).**
  - The app's background worker makes one backup per shop day in `BACKUP_DIR` (if the app was down when the day began, it makes that day's backup as soon as it is back up; a day it is down throughout gets none) and deletes those older than `BACKUP_RETAIN_DAYS` (default 35, never under 30).
  - On PostgreSQL this runs `pg_dump`, so the PostgreSQL client tools must be on the server.
  - Keep `BACKUP_DIR` on other storage, or copy it off the machine.
  - To back up now: `npm run backup`. On the embedded database, stop the app first.
  - To restore into a separate copy:
    - embedded database: `npm run restore-backup -- .data/backups/backup-YYYY-MM-DD.tar.gz .data/restored`
    - PostgreSQL: `pg_restore --dbname=<new database URL> --no-owner backup-YYYY-MM-DD.dump`
  - Run a restore drill now and then.
- **Email.**
  - Set `MAIL_TRANSPORT=postmark` or `resend`, `MAIL_API_KEY` and `MAIL_FROM` (a sender the provider has verified).
  - A send the provider refuses is kept in the outbox as `failed` with the reason, and logged.
  - With the default `outbox`, nothing leaves the server.
- **Payments.** Set `PAYMENT_PROVIDER=stripe` and `STRIPE_SECRET_KEY` in the host's secret store.
- **Never set** `TEST_HOOKS` in production.
