// Usage: node scripts/restore.js bookings-YYYY-MM-DD.json > restore.sql
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const value = v => v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
export function restoreSql(copy) {
  if (copy.version !== 1 || copy.bookings.length !== copy.count) throw new Error('This file is not a complete backup.');
  const rows = copy.bookings.map(b => {
    const cols = Object.keys(b);
    if (!cols.every(c => /^[a-z_]+$/.test(c))) throw new Error('This file is not a backup from this site.');
    return `INSERT OR IGNORE INTO bookings(${cols.join(',')}) VALUES(${cols.map(c => value(b[c])).join(',')});`;
  });
  if (copy.settings) rows.push(`INSERT OR IGNORE INTO kv(k,v) VALUES('settings',${value(JSON.stringify(copy.settings))});`);
  return rows.join('\n') + '\n';
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.stdout.write(restoreSql(JSON.parse(readFileSync(process.argv[2], 'utf8'))));
