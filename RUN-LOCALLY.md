# Running the site on your own computer

## What you need

- **Node.js 20 or newer** (the LTS installer from nodejs.org is fine). Check with `node -v`.
- About 1 GB of free disk space for the installed packages.
- Nothing else: the site brings its own database, which is stored in the `.data` folder.

## First time

Open a terminal in the unzipped folder and run these one at a time.

1. Install the packages (a few minutes):

   ```bash
   npm install
   ```

2. Make a settings file for running on your own computer:

   ```bash
   cp .env.example .env.local
   ```

   Open `.env.local` in a text editor and set these three lines:

   ```
   COOKIE_SECURE=0
   PAYMENT_PROVIDER=fake
   APP_URL=http://localhost:3000
   ```

   - `COOKIE_SECURE=0` lets sign-in work over plain `http://localhost`. Put it back to `1` on a real server.
   - `PAYMENT_PROVIDER=fake` uses a built-in stand-in payment page, so you can try the whole booking. No card is charged.

3. Create your owner account (use your own email, a long password of your choice, and your name). The built-in database can only be open in one program at a time, so do this while the site is **not** running:

   ```bash
   npm run create-admin -- you@example.com "choose-a-long-password" "Your Name"
   ```

4. Start the site:

   ```bash
   npm run dev
   ```

   Open **http://localhost:3000**. Sign in at **http://localhost:3000/sign-in** with the account from step 3 to reach the admin dashboard.

## Every time after that

```bash
npm run dev
```

Stop it with Ctrl+C in the terminal.

## The site starts empty

A new database has no services, prices, hours or photos, so the homepage is mostly the film. Fill it in from the admin dashboard:

- **Business settings**: business name, logo, phone, email, address, deposit, tax and cancellation terms.
- **Availability**: the hours and days customers can book.
- **Site content**: homepage headline and promise, film chapter text, FAQ, policies, opening hours shown on the site.
- **Services** and **Add-ons**: what you offer, prices per vehicle size, and photos.
- **Gallery**: before and after photos.

The site already carries the MV Mobile Detailing name and lion-shield logo. Until you change them, it shows built-in placeholders for the headline ("Professional car detailing") and the film chapter text. Your tagline, "Your ride. Our pride.", can go in as the headline under Site content, and your phone number goes in Business settings. Uploading a different logo in Business settings replaces the built-in one.

The demo you saw also had test data from the automated tests (the +1 555 0100 number, the test services and FAQ). That data is not in the zip.

## Faster version (closer to the real thing)

`npm run dev` rebuilds pages as you open them, so the first visit to each page is slow. For a quick run like the live site:

```bash
npm run build
```

```bash
npm start
```

## Checks (optional)

```bash
npm run typecheck
```

```bash
npm test
```

The browser tests (`npm run test:e2e`) also need Playwright's Chromium and Google Chrome installed. Run `npx playwright install chromium` once before them. They take about 5 minutes.

## Going live

Don't put the `.env.local` above on a real server. The "Production checklist" in [README.md](README.md) covers HTTPS, a PostgreSQL database, backups, email and Stripe payments.

## If something goes wrong

- **`npm install` fails on `sharp` or `argon2`:** update Node.js to the current LTS and run it again.
- **Sign-in seems to do nothing:** check that `COOKIE_SECURE=0` is in `.env.local`, then restart `npm run dev`.
- **Port 3000 is busy:** run `npm run dev -- -p 3001`, then open http://localhost:3001 and set `APP_URL` to match.
- **To start over with an empty site:** stop the site, delete the `.data` folder, and repeat step 3.
