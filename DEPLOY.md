# Putting MV Mobile Detailing online

This guide puts the site on one rented Linux server (a "VPS") with its own PostgreSQL database,
automatic HTTPS, daily backups and a restart if the server reboots.

**Not yet proven:** the automated tests use a built-in database and stand-ins for Stripe and email.
The site has never run against a real PostgreSQL server, a real Stripe account or a real email
provider, and these server commands have not been run end to end. So go live in two stages: set
everything up with Stripe's **test** key, work through step 10, and only then switch to the live key.

## Pick the right kind of hosting

The site needs a server that keeps files on a permanent disk and runs all the time:

- Uploaded photos (gallery, logo, before and after) are saved as files on disk.
- A background worker inside the app checks every 30 seconds for reminder emails to send and expired
  booking holds to clear. It also makes one database backup a day.

So **Vercel, Netlify and other "serverless" hosts won't work**: their disks are wiped between
requests and nothing runs in the background. Use a plain VPS (DigitalOcean, Hetzner, Linode,
Vultr, AWS Lightsail and so on). The smallest plan with **2 GB of memory** is enough to start.
Choose **Ubuntu 24.04**.

A host with a persistent disk, such as Render or Railway with a volume attached, also works. The
settings in step 5 are the same, but the setup commands differ.

## What you need before you start

| Item | Where to get it | Used for |
|---|---|---|
| A domain, for example mvmobiledetailing.com | Any registrar (Cloudflare, Namecheap, Porkbun) | The site's address |
| A VPS running Ubuntu 24.04 | The hosting company | Runs the site |
| A Stripe account, fully activated | stripe.com | Deposits and payments |
| A Postmark or Resend account, with your domain verified | postmarkapp.com or resend.com | Booking emails, password resets |
| The real business details | You | See step 9 |

## 1. Point the domain at the server

At your domain registrar, add two DNS records using the server's IP address from your host:

- `A` record, name `@`, value `<server IP>`
- `A` record, name `www`, value `<server IP>`

DNS can take up to an hour to work. Check it with `ping yourdomain.com`.

## 2. Prepare the server

Sign in to the server with SSH as root. Your host shows the command, usually
`ssh root@<server IP>`. Then:

```bash
apt update && apt upgrade -y
apt install -y curl rsync ufw nano postgresql postgresql-client caddy
curl -fsSL https://deb.nodesource.com/setup_26.x | bash - && apt install -y nodejs
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
adduser --disabled-password --gecos "" mvsite
```

- **Node 26** runs the site. It's the version the project was tested on.
- **PostgreSQL** is the database. The client tools in `postgresql-client` make the daily backups.
- **Caddy** handles HTTPS. It gets and renews the certificate on its own.
- **The firewall (`ufw`)** lets in only SSH and web traffic.
- **The `mvsite` user** runs the site, so it doesn't run as root.

## 3. Create the database

```bash
sudo -u postgres psql -c "CREATE USER mvsite WITH PASSWORD 'CHOOSE-A-LONG-RANDOM-PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE mvsite OWNER mvsite;"
```

Use a long password made only of **letters and numbers**, because symbols can break the database
address in step 5. `openssl rand -hex 24` prints a good one. Keep it for step 5.
The site creates its own tables the first time it starts.

## 4. Copy the project to the server

On your Mac, in a new Terminal window, copy the project without the local database, build output,
installed packages or project notes:

```bash
rsync -av --exclude node_modules --exclude .next --exclude .data --exclude '.env*' --exclude test-results --exclude docs --exclude .impeccable ~/mv-mobile-detailing/ root@<server IP>:/srv/mv-mobile-detailing/
```

Back on the server:

```bash
mkdir -p /srv/mv-data/media /srv/mv-data/backups
chown -R mvsite:mvsite /srv/mv-mobile-detailing /srv/mv-data
```

## 5. The settings file

On the server, create `/srv/mv-mobile-detailing/.env.production`:

```bash
sudo -u mvsite nano /srv/mv-mobile-detailing/.env.production
```

Paste this in and fill in your values:

```ini
NODE_ENV=production
APP_URL=https://yourdomain.com
DATABASE_URL=postgres://mvsite:THE-DATABASE-PASSWORD@localhost:5432/mvsite

# Security: all three are required in production.
COOKIE_SECURE=1
HTTPS_ONLY=1
TRUSTED_PROXY_HOPS=1
TEST_HOOKS=0

# Files on the permanent disk.
MEDIA_DIR=/srv/mv-data/media
BACKUP_DIR=/srv/mv-data/backups
BACKUP_RETAIN_DAYS=35

# Payments. Start with the TEST secret key (sk_test_...). Step 10 switches to the live one.
PAYMENT_PROVIDER=stripe
STRIPE_SECRET_KEY=sk_test_...

# Email. "postmark" or "resend", that provider's API key, and an address on your verified domain.
MAIL_TRANSPORT=postmark
MAIL_API_KEY=...
# Keep the quotation marks: the commands in step 6 fail without them.
MAIL_FROM="MV Mobile Detailing <bookings@yourdomain.com>"
```

Then lock the file so only the site's user can read it:

```bash
chmod 600 /srv/mv-mobile-detailing/.env.production
```

This file holds your secrets. Never commit it, email it or paste it into chat.

What the security settings do:

- **`TRUSTED_PROXY_HOPS=1`:** Caddy sits in front of the app. With this set, the app sees each
  visitor's real address, which the sign-in attempt limit needs, and knows the visit came over
  HTTPS.
- **`TEST_HOOKS=0`:** keeps the testing shortcuts switched off. They also refuse to run on
  PostgreSQL.
- **Without `PAYMENT_PROVIDER=stripe`:** the live site takes no online payments.

## 6. Install, build and create your admin account

```bash
cd /srv/mv-mobile-detailing
sudo -u mvsite npm ci
sudo -u mvsite bash -c 'set -a; . ./.env.production; set +a; npm run build'
sudo -u mvsite bash -c 'set -a; . ./.env.production; set +a; npm run create-admin -- you@yourdomain.com "A-LONG-PASSWORD" "Owner Name"'
```

The build downloads the site's fonts from Google Fonts, so the server needs internet access while
it builds. Use a long password for the admin account, made of letters and
numbers (quotation marks and `$` would confuse the command). You can add staff accounts later under
**Staff** in the dashboard.

The project's `package.json` already approves the one package that needs an install script
(esbuild). If `npm ci` still stops with an install-scripts message, run
`sudo -u mvsite npm install-scripts ls`, then `sudo -u mvsite npm install-scripts approve esbuild`.

## 7. Keep the site running

Create `/etc/systemd/system/mvsite.service`:

```ini
[Unit]
Description=MV Mobile Detailing website
After=network.target postgresql.service

[Service]
User=mvsite
WorkingDirectory=/srv/mv-mobile-detailing
EnvironmentFile=/srv/mv-mobile-detailing/.env.production
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Then turn it on and check it started:

```bash
systemctl daemon-reload
systemctl enable --now mvsite
systemctl status mvsite
```

`-H 127.0.0.1` means only Caddy can reach the app; visitors always come in through HTTPS. Run
only one copy of the site, because the background worker must not run twice.

## 8. Turn on HTTPS

Replace everything in `/etc/caddy/Caddyfile` with:

```
yourdomain.com {
    reverse_proxy 127.0.0.1:3000
}

www.yourdomain.com {
    redir https://yourdomain.com{uri} permanent
}
```

Then reload Caddy:

```bash
systemctl reload caddy
```

Caddy gets the certificate within a minute of DNS pointing at the server, and renews it on its
own. Open `https://yourdomain.com` to check.

## 9. Set the business up in the dashboard

Sign in at `https://yourdomain.com/sign-in` with the admin account from step 6.

A new site starts **empty and closed for bookings** until you fill these in:

1. **Business settings:**
   - Phone, email, address and map pin.
   - Opening hours (every day starts closed).
   - Whether you offer mobile service, and the zip codes you cover.
   - **Check the deposit, the cancellation fee and cutoff, and the tax rate.** They start at
     $50, $25 within 24 hours, and 0%. Those are placeholder numbers, not your prices.
2. **Services** and **Add-ons:** your real services, prices and durations. Customers can't book
   until at least one service exists.
3. **Site content:**
   - Headline.
   - Questions and answers.
   - The scrolling film's chapter text.
   - Instagram and Facebook links.
   - The cancellation, privacy and terms pages. You need a real privacy policy, because the site
     collects customers' names, phone numbers and addresses.
4. **Gallery:** real before-and-after photos.
5. **Availability:** your working times. Add staff under **Staff** if anyone else does jobs.

## 10. Test it, then switch to real payments

With the Stripe **test** key still in place, check the parts that have never run for real:

1. **Payment:** book a detail as a customer with Stripe's test card, `4242 4242 4242 4242`, any
   future date and any three digits. The payment should show in Stripe's test mode and on the
   booking in the dashboard.
2. **Cancellation and refund:** cancel that booking and check the refund in Stripe.
3. **Email:** the confirmation should reach a real inbox. Try "Forgot your password?" too.
4. **Double booking:** open the same time slot in two browsers and book both at once. Only one
   should succeed.
5. **Photos:** upload one, run `systemctl restart mvsite`, and check it's still there.
6. **Backup:** `ls -lh /srv/mv-data/backups` should show a `.dump` file bigger than zero within a
   few minutes of starting the site.

If anything fails, stop there and look at `journalctl -u mvsite -n 100`.

When all six pass, cancel any leftover test bookings, put your `sk_live_...` key in
`.env.production`, and run `systemctl restart mvsite`. Make one small real booking with your own
card and refund it. Then tell customers.

## 11. Backups

- **The database** is backed up once a day to `/srv/mv-data/backups`, and 35 days are kept.
- **Uploaded photos are not in that backup.** They are files in `/srv/mv-data/media`.
- **Keep a copy off the server too.** If the server is lost, backups kept only on it are lost
  with it. Turn on your host's weekly server snapshots, or copy `/srv/mv-data` to other storage
  every night, for example with `rclone` to Backblaze B2 or Google Drive.

To restore a database backup into an empty database:

```bash
pg_restore --dbname=postgres://mvsite:PASSWORD@localhost:5432/mvsite --no-owner /srv/mv-data/backups/backup-YYYY-MM-DD.dump
```

## 12. Updating the site later

Copy the new code across with the `rsync` command in step 4 (it leaves `.env.production` and
`/srv/mv-data` alone), then:

```bash
chown -R mvsite:mvsite /srv/mv-mobile-detailing
cd /srv/mv-mobile-detailing
sudo -u mvsite npm ci
sudo -u mvsite bash -c 'set -a; . ./.env.production; set +a; npm run build'
systemctl restart mvsite
```

Database changes are applied on their own when the site starts.

## If something goes wrong

| What you see | Where to look |
|---|---|
| The site doesn't load | `systemctl status mvsite`, then `journalctl -u mvsite -n 100` |
| Certificate or HTTPS errors | `journalctl -u caddy -n 50`; check the DNS records from step 1 |
| Emails don't arrive | Your mail provider's activity log; check `MAIL_FROM` is on the verified domain |
| "No online payments" on the booking page | `PAYMENT_PROVIDER` and `STRIPE_SECRET_KEY` in `.env.production`, then restart |
| Sign-in keeps refusing everyone after a few tries | `TRUSTED_PROXY_HOPS=1` is missing |
