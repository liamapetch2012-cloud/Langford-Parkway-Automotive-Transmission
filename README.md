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

## Work on it

```bash
npm install
```

Create a file named `.dev.vars` containing `SETUP_CODE=local-test-code-123`, then start it at http://localhost:8787:

```bash
npm run dev
```

`npm run dev:vercel` runs the Vercel version instead, at http://localhost:3000, with a throwaway database.

`npm test` checks the scheduling rules. `npm run test:api` checks bookings, sign-in and settings against a running local server with an empty database (delete `.wrangler` while the server is stopped to empty it).

## Where things are

- `src/slots.js`: which times are free, and the starting settings
- `src/worker.js`: bookings, sign-in and settings
- `api/index.js`, `src/turso.js`, `vercel.json`: what Vercel needs
- `wrangler.jsonc`, `public/_headers`: what Cloudflare needs
- `public/`: the customer pages; `public/owner/`: the owner page
- The street address, phone number and review figures are typed into `public/index.html`
