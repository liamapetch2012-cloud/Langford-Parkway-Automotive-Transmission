// A weekly copy of every booking and the shop's settings, kept apart from the database for 13 weeks.
// Passwords and sign-ins are left out. `node scripts/restore.js` turns a copy back into SQL.
const KEEP_SECONDS = 91 * 86400;

export async function backUp(env, date) {
  const [bookings, settings] = await Promise.all([
    env.DB.prepare('SELECT * FROM bookings ORDER BY id').all(),
    env.DB.prepare(`SELECT v FROM kv WHERE k='settings'`).first(),
  ]);
  const count = bookings.results.length, key = `bookings-${date}.json`;
  await env.BACKUPS.put(key, JSON.stringify({ version: 1, date, count, settings: settings ? JSON.parse(settings.v) : null, bookings: bookings.results }),
    { expirationTtl: KEEP_SECONDS, metadata: { date, count } });
  return { key, count };
}

export async function lastBackup(env) {
  if (!env.BACKUPS) return null;
  const { keys } = await env.BACKUPS.list({ prefix: 'bookings-' }); // names sort by date
  return keys.at(-1)?.metadata ?? null;
}
