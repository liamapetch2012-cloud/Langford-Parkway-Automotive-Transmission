# Langford Parkway Automotive & Transmission

Two websites that share one private database:

| Who | Address | What it does |
| --- | --- | --- |
| Customers | `/` and `/book/` | Shop information, online booking, and changing or cancelling a booking from a private link |
| Owner | `/owner/` | Password-protected schedule, bookings, customers, vehicles, opening hours and time slots |

Customer details are never stored in this repository. They live in the Cloudflare database.

## Put it online

You need a free Cloudflare account. It should belong to the shop, since it will hold the customer details.

1. In Cloudflare, open **Workers & Pages**, choose **Create**, then **Import a repository**, and pick this one.
2. Keep the project name `langford-parkway` and the deploy command `npx wrangler deploy`, then deploy. The database is created on the first deploy.
3. In the project, open **Settings**, then **Variables and Secrets**. Add one with type **Secret**, named `SETUP_CODE`. Make up a long value (12 characters or more) and keep it private.
4. Open the site address followed by `/owner/`, enter the setup code and choose the owner's password.
5. Open **Hours** and check the opening hours, holidays, cars at the same time and the length of each service before sharing the site.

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

`npm test` checks the scheduling rules. `npm run test:api` checks bookings, sign-in and settings against a running local server with an empty database (delete `.wrangler` while the server is stopped to empty it).

## Where things are

- `src/slots.js`: which times are free, and the starting settings
- `src/worker.js`: bookings, sign-in and settings
- `public/`: the customer pages; `public/owner/`: the owner page
- The street address, phone number and review figures are typed into `public/index.html`
