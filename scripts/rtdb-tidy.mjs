// Used by the "Tidy database" workflow. Deletes tables older than 48 hours (the rules closed them to
// everyone after 24) and the leftovers that point at them. Prints counts only, never names.
import { connect } from './rtdb-power.mjs';

const HOUR = 3600e3;
async function main() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT && !process.env.FIREBASE_DATABASE_EMULATOR_HOST) return console.log('FIREBASE_SERVICE_ACCOUNT is not saved yet, so nothing was tidied. See the README.');
  const db = await connect();
  if (!db) return console.log('No Firebase project yet.');
  const call = async (path, method = 'GET', query = '') => {
    const u = db.url(path), r = await fetch(u + (query ? (u.includes('?') ? '&' : '?') + query : ''), { method, headers: db.headers });
    if (!r.ok) throw new Error(`${method} failed (HTTP ${r.status}). Nothing more was deleted.`);
    return r.json();
  };
  const now = Date.now(), gone = { tables: 0, pointers: 0, limits: 0 };
  const hostOf = (await call('hostOf')) || {};              // before the tables, so a new table is never missed
  const rooms = Object.keys((await call('rooms', 'GET', 'shallow=true')) || {}), kept = new Set(rooms);
  for (const c of rooms) {
    if (!/^[A-HJKMNP-Z]{5}$/.test(c)) continue;
    const made = await call(`rooms/${c}/meta/createdAt`);
    if (typeof made === 'number' && made < now - 48 * HOUR) { await call(`rooms/${c}`, 'DELETE'); kept.delete(c); gone.tables++; }
  }
  const safe = (id) => /^[A-Za-z0-9_-]+$/.test(id);
  for (const [id, c] of Object.entries(hostOf)) if (safe(id) && !kept.has(c)) { await call(`hostOf/${id}`, 'DELETE'); gone.pointers++; }
  for (const [id, x] of Object.entries((await call('limits')) || {})) {
    if (safe(id) && Math.max(x.room || 0, (x.join && x.join.at) || 0) < now - 24 * HOUR) { await call(`limits/${id}`, 'DELETE'); gone.limits++; }
  }
  console.log(`Deleted ${gone.tables} old tables, ${gone.pointers} pointers and ${gone.limits} limit records. ${kept.size} tables kept.`);
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
