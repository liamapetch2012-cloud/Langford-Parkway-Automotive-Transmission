// Runs by itself on a timer and has no web address. Deployed apart from the site: wrangler.backup.jsonc.
import { backUp } from './backup.js';
import { shopNow } from './slots.js';

export default {
  // If a backup fails this throws, so Cloudflare records the run as failed.
  async scheduled(event, env) {
    const { key, count } = await backUp(env, shopNow(new Date(event.scheduledTime)).date);
    console.log(`Saved ${key} with ${count} bookings`);
  },
};
