// Gives a Turso (libSQL) database the few D1 methods that worker.js uses.
const shape = r => ({
  results: r.rows.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))),
  meta: { changes: r.rowsAffected, last_row_id: Number(r.lastInsertRowid ?? 0) },
});
class Statement {
  constructor(client, sql, args = []) { Object.assign(this, { client, sql, args }); }
  bind(...args) { return new Statement(this.client, this.sql, args); }
  async all() { return shape(await this.client.execute({ sql: this.sql, args: this.args })); }
  run() { return this.all(); }
  async first() { return (await this.all()).results[0] ?? null; }
}
export const tursoDb = client => ({
  prepare: sql => new Statement(client, sql),
  batch: async list => (await client.batch(list.map(({ sql, args }) => ({ sql, args })), 'write')).map(shape),
});
