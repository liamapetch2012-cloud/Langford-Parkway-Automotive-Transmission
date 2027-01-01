# Langford Parkway Automotive & Transmission

Two websites that share one private database:

| Who | Address | What it does |
| --- | --- | --- |
| Customers | `/` and `/book/` | Shop information, online booking, and changing or cancelling a booking from a private link |
| Owner | `/owner/` | Password-protected schedule, bookings, customers, vehicles, opening hours and time slots |

Customer details are never stored in this repository. They live in the private database of the host you choose. The site runs on Vercel (with a Turso database) or on Cloudflare. Use one, not both, because each has its own bookings.

## Put it online with Vercel

A business website needs Vercel's paid Pro plan. Their free Hobby plan is for personal, non-commercial use only.

1. At [vercel.com/new](https://vercel.com/new), sign in with GitHub and import this repository. Leave the build settings alone and deploy.
2. In the project, open **Storage**, choose **Turso**, create a database in the western US (Oregon) if offered, and connect it to the project. This adds `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for you. Leave any "prefix" box empty.
3. Open **Settings**, then **Environment Variables**, and add `SETUP_CODE` for Production: a private value you make up, 12 characters or more.
4. Open **Deployments** and redeploy the latest one, so it picks up the new values.
5. Do the owner steps below.

## Or put it online with Cloudflare

1. In **Workers & Pages**, create an application from this GitHub repository.
2. Keep the project name `langford-parkway` and the deploy command `npx wrangler deploy`. The database is created on the first deploy.
3. In **Settings**, then **Variables & Secrets**, add a **Secret** named `SETUP_CODE` (12 characters or more).
4. Do the owner steps below.

## Owner steps

1. Open the site address followed by `/owner/`, enter the setup code and choose the owner's password.
2. Open **Hours** and check the opening hours, holidays, cars at the same time and the length of each service before sharing the site.

After that, every push to `main` updates the site. Bookings are not affected.

**Forgot the password?** Choose "Forgot password" on the sign-in page and use the setup code.

## Backups (Cloudflare only)

Every Monday a separate small job, `langford-parkway-backup`, saves a copy of all bookings and settings to the Cloudflare KV store `langford-parkway-backups`. It is set up in `wrangler.backup.jsonc`, and `npm run deploy:backup` updates it. Copies are deleted after 91 days. The Bookings page shows the date of the last one. Passwords are never in a copy.

To restore one, download it from **Storage & databases**, **KV** in Cloudflare, then run these. This adds missing bookings and never overwrites existing ones:

```bash
node scripts/restore.js bookings-2027-01-04.json > restore.sql
```

```bash
npx wrangler d1 execute langford-parkway-bookings --remote --file restore.sql
```

Backup copies and `restore.sql` hold customer details. Never commit them, and delete them when you are done.

## Booking emails (Cloudflare only, off until set up)

The shop gets an email when a customer books, moves or cancels online. Customers can also get a confirmation with their private link.

1. Add a domain to Cloudflare and set it up as a sending domain in **Email Service**.
2. In Email Service, add the shop's address as a destination address. The shop must click the link Cloudflare emails them.
3. Uncomment `send_email` in `wrangler.jsonc`.
4. In **Settings**, then **Variables & Secrets**, add these as **Secrets**: `FROM_EMAIL` (an address on your domain) and `SHOP_EMAIL` (the address from step 2).
5. To email customers too, which needs the Workers Paid plan, add `CUSTOMER_EMAILS` with the value `on`.

## Work on it

```bash
npm install
```

Create a file named `.dev.vars` containing `SETUP_CODE=local-test-code-123`, then start it at http://localhost:8787:

```bash
npm run dev
```

`npm run dev:vercel` runs the Vercel version instead, at http://localhost:3000, with a throwaway database.

`npm test` checks the scheduling rules, emails and backups. `npm run test:api` checks bookings, sign-in and settings against a running local server with an empty database (delete `.wrangler` while the server is stopped to empty it).

## Where things are

- `src/slots.js`: which times are free, and the starting settings
- `src/worker.js`: bookings, sign-in and settings
- `src/mail.js`, `src/backup.js`, `src/backup-worker.js`, `scripts/restore.js`: booking emails, weekly backups, and restoring one
- `api/index.js`, `src/turso.js`, `vercel.json`: what Vercel needs
- `wrangler.jsonc`, `public/_headers`: what Cloudflare needs
- `public/`: the customer pages; `public/owner/`: the owner page
- The street address, phone number and review figures are typed into `public/index.html`
