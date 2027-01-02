// Who can read and write what. Runs inside the Firebase emulator (npm run test:emu).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails as no, assertSucceeds as yes } from '@firebase/rules-unit-testing';

const TS = { '.sv': 'timestamp' };
const R = 'rooms/ABCDE';
let env;
const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).database();
const read = (uid, path) => db(uid).ref(path).once('value');
const put = (uid, path, v) => db(uid).ref(path).set(v);
const upd = (uid, u) => db(uid).ref().update(u);
const create = (uid, code) => ({ [`rooms/${code}/meta`]: { host: uid, name: 'Nan', createdAt: TS }, [`rooms/${code}/pin`]: '1234', [`hostOf/${uid}`]: code, [`limits/${uid}/room`]: TS });
const guess = (uid, pin = '1234', room = 'ABCDE') => put(uid, `limits/${uid}/join`, { at: TS, room, pin });
const ask = (uid, name = 'Zed', as = uid) => upd(uid, { [`${R}/requests/${as}`]: name, [`${R}/lastRequest`]: TS });
const admin = (path, v) => env.withSecurityRulesDisabled((c) => c.database().ref(path).set(v));

before(async () => {
  const [host, port] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000').split(':');
  env = await initializeTestEnvironment({ projectId: 'demo-mafia', database: { host, port: Number(port), rules: readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8') } });
});
after(() => env.cleanup());
const seed = (createdAt = Date.now()) => env.withSecurityRulesDisabled((c) => c.database().ref().set({
  hostOf: { nan: 'ABCDE' },
  rooms: { ABCDE: {
    pin: '1234', meta: { host: 'nan', name: 'Nan', createdAt }, players: { ann: 'Ann', bob: 'Bob' }, requests: { cat: 'Cat' }, banned: { dan: true },
    public: '{}', engine: '{"roles":1}', private: { ann: '{"role":"mafia"}', bob: '{"role":"town"}' }, input: { ann: { k: 1, v: 'bob' } },
  } },
}));
beforeEach(() => seed());

test('your card is yours: no other player, stranger or anonymous visitor can read it', async () => {
  await yes(read('ann', `${R}/private/ann`));
  for (const who of ['bob', 'cat', 'zed', null]) await no(read(who, `${R}/private/ann`));
  await no(read('ann', `${R}/private`));
});
test('only the narrator can read the engine state, ballots and night picks', async () => {
  for (const path of ['engine', 'input', 'input/ann']) {
    await yes(read('nan', `${R}/${path}`));
    await no(read('bob', `${R}/${path}`));
  }
  for (const who of ['ann', 'zed', null]) for (const path of ['/', 'rooms', R, `${R}/engine`]) await no(read(who, path));
});
test('players read the table; outsiders do not', async () => {
  for (const path of ['public', 'players', 'presence']) { await yes(read('ann', `${R}/${path}`)); await no(read('cat', `${R}/${path}`)); }
});
test('players write only their own choice and cannot touch the game', async () => {
  await yes(put('ann', `${R}/input/ann`, { k: 2, v: 'bob' }));
  await no(put('ann', `${R}/input/bob`, { k: 2, v: 'ann' }));
  await no(put('ann', `${R}/input/ann`, { k: 2, v: 'x'.repeat(301) }));
  await no(put('zed', `${R}/input/zed`, { k: 2, v: 'ann' }));
  for (const path of ['public', 'engine', 'private/ann', 'private/bob']) await no(put('ann', `${R}/${path}`, '{}'));
  await no(put('ann', `${R}/meta/host`, 'ann')); await no(put('ann', R, null));
  await no(put('ann', `${R}/players/bob`, null)); await no(put('ann', `${R}/presence/bob`, false));
  await yes(put('ann', `${R}/presence/ann`, true));
});
test('joining needs the narrator: ask, be admitted, be banned', async () => {
  await yes(guess('zed')); await yes(ask('zed'));
  await no(put('zed', `${R}/players/zed`, 'Zed')); await no(put('cat', `${R}/players/cat`, 'Cat'));
  await admin(`${R}/lastRequest`, null);
  await yes(guess('dan')); await no(ask('dan')); await no(ask('zed', 'Yan', 'yan'));
  await no(put('nan', `${R}/players/yan`, 'Yan'));
  await yes(upd('nan', { [`${R}/players/cat`]: 'Cat', [`${R}/requests/cat`]: null }));
  await yes(upd('ann', { [`${R}/players/ann`]: null, [`${R}/presence/ann`]: null }));
  await no(read('ann', `${R}/public`));
});
test('one open room per narrator, and nobody can take over a room', async () => {
  await no(upd('nan', create('nan', 'FGHJK')));
  await no(upd('zed', create('zed', 'ABCDE'))); await no(upd('zed', create('ann', 'FGHJK'))); await no(upd('zed', create('zed', 'abc')));
  await yes(upd('zed', create('zed', 'FGHJK')));
  await yes(put('nan', R, null)); await admin('limits', null); await yes(upd('nan', create('nan', 'KKKKK')));
});
test('rooms go dark after 24 hours', async () => {
  await seed(Date.now() - 25 * 3600e3);
  await no(read('ann', `${R}/public`)); await yes(guess('zed')); await no(ask('zed')); await no(read('zed', `${R}/meta`));
});
test('the PIN is secret, required, and guessed at most once per 5 seconds', async () => {
  await yes(read('nan', `${R}/pin`)); for (const who of ['ann', 'zed', null]) await no(read(who, `${R}/pin`));
  await no(ask('zed'));                                                   // no guess on record
  await yes(guess('zed', '9999')); await no(ask('zed'));                  // wrong
  await no(guess('zed')); await no(put('zed', 'limits/zed/join', null)); await no(put('zed', 'limits/zed', null)); // too soon, no reset
  await yes(guess('yan', '1234', 'FGHJK')); await no(ask('yan'));         // right PIN, another room
  await admin('limits/zed/join/at', Date.now() - 6000);
  await yes(guess('zed')); await yes(ask('zed'));
  await no(put('ann', `${R}/pin`, '0000'));
});
test('requests to one room are spaced out, and cannot be blocked by someone already waiting', async () => {
  await yes(guess('zed')); await yes(guess('yan')); await yes(ask('zed')); await no(ask('yan'));
  await admin(`${R}/lastRequest`, Date.now() - 2000);
  await no(put('zed', `${R}/lastRequest`, TS)); await yes(ask('yan'));
});
test('new rooms: one per 30 seconds, and none while locked', async () => {
  await yes(upd('zed', create('zed', 'FGHJK'))); await yes(put('zed', 'rooms/FGHJK', null));
  await no(upd('zed', create('zed', 'KKKKK')));
  await admin('config/creationLocked', true); await no(upd('yan', create('yan', 'KKKKK'))); await no(put('yan', 'config/creationLocked', false));
  await admin('config', null); await yes(upd('yan', create('yan', 'KKKKK')));
});
test('names cannot hide invisible or reversing characters; real scripts are fine', async () => {
  await yes(guess('zed'));
  for (const bad of ['Ann\u200b', '\u202ennA', 'A\nB', 'A\u0085B', '\ufeffA', 'A\u2066B', '', 'x'.repeat(21)]) await no(ask('zed', bad));
  await yes(ask('zed', 'प्रिया 🎩 José'));
});
test('only the host can seat bots and themself, and a bot id cannot be a person', async () => {
  await yes(put('nan', `${R}/players/bot-1`, 'Domino')); await yes(put('nan', `${R}/players/nan`, 'Nan'));
  await yes(put('nan', `${R}/input/nan`, { k: 1, v: 'ready' })); await yes(read('nan', `${R}/private/nan`));
  await no(put('ann', `${R}/players/bot-2`, 'Domino')); await no(put('nan', `${R}/players/bot-x`, 'Domino')); await no(put('nan', `${R}/players/yan`, 'Yan'));
  await no(put('ann', `${R}/input/bot-1`, { k: 1, v: 'ready' }));
});
test('the offline and online switches really lock and reopen the database', async () => {
  const { execFileSync } = await import('node:child_process');
  const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000', ns = 'power-test';
  const run = (mode) => execFileSync('node', ['scripts/rtdb-power.mjs', mode], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, FIREBASE_DATABASE_EMULATOR_HOST: host, EMULATOR_NS: ns } });
  const status = async () => (await fetch(`http://${host}/config/creationLocked.json?ns=${ns}&auth=${token}`)).status;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'zed', user_id: 'zed', aud: ns, iss: `https://securetoken.google.com/${ns}`, iat: 1, exp: 9e9 })}.`;
  const has = (text, part) => { if (!text.includes(part)) throw new Error(text); };
  has(run('online'), 'now online'); has(run('online'), 'already online'); const open = await status();
  has(run('offline'), 'now offline'); has(run('offline'), 'already offline'); const shut = await status();
  has(run('online'), 'now online'); const again = await status();
  if (open !== 200 || shut !== 401 || again !== 200) throw new Error(JSON.stringify({ open, shut, again }));
});
test('a host cannot use a room as free storage', async () => {
  for (const id of ['made-up', 'x'.repeat(200)]) {
    await no(put('nan', `${R}/private/${id}`, 'x'.repeat(20000)));
    await no(put('nan', `${R}/banned/${id}`, true));
  }
  await yes(put('nan', `${R}/private/ann`, '{}'));
  await yes(upd('nan', { [`${R}/players/ann`]: null, [`${R}/banned/ann`]: true }));
  await yes(put('nan', `${R}/private/ann`, '{"dead":1}'));            // someone who left is still in that game
  await yes(put('nan', `${R}/private`, null));
});
test('the host can change the PIN, which shuts out anyone holding the old one', async () => {
  for (const who of ['ann', 'zed', null]) await no(put(who, `${R}/pin`, '9999'));
  await no(put('nan', `${R}/pin`, 'abcd')); await no(put('nan', `${R}/pin`, null));
  await yes(upd('nan', { [`${R}/players/ann`]: null, [`${R}/banned/ann`]: true, [`${R}/pin`]: '9999', [`${R}/requests/cat`]: null }));
  await yes(guess('zed', '1234')); await no(ask('zed'));
  await admin('limits', null); await yes(guess('zed', '9999')); await yes(ask('zed'));
});
test('after a day a table can only be closed: no writes, no cards, even for its host', async () => {
  await seed(Date.now() - 25 * 3600e3);
  for (const [p, v] of [['public', '{}'], ['engine', '{}'], ['private/ann', '{}'], ['players/bot-1', 'Lucky'], ['banned/ann', true], ['pin', '123456']]) await no(put('nan', `${R}/${p}`, v));
  await no(read('ann', `${R}/private/ann`));
  await yes(put('nan', R, null));
});
test('names are visible characters only, and PINs are 4 or 6 digits', async () => {
  for (const n of ['   ', ' Cat', 'Cat ', 'C\u00adat', 'Cat\u3164', 'Cat\u00a0', '\u2800']) await no(put('nan', `${R}/players/cat`, n));
  for (const n of ['C', 'Cat Two', '\u0930\u091a\u093f\u0924', 'Zo\u00eb']) await yes(put('nan', `${R}/players/cat`, n));
  for (const p of ['12345', '1234567', '12345a']) await no(put('nan', `${R}/pin`, p));
  await yes(put('nan', `${R}/pin`, '123456'));
  await no(put('ann', `${R}/input/ann`, { k: 1e300, v: 'x' })); await yes(put('ann', `${R}/input/ann`, { k: Date.now(), v: 'x' }));
});
test('tidying deletes only old tables and what pointed at them', async () => {
  const { execFileSync } = await import('node:child_process');
  const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000', ns = 'tidy-test', url = `http://${host}/.json?ns=${ns}`, h = { authorization: 'Bearer owner' }, t = Date.now(), H = 3600e3;
  const table = (age) => ({ meta: { host: 'x', name: 'X', createdAt: t - age * H } });
  await fetch(url, { method: 'PUT', headers: h, body: JSON.stringify({ rooms: { AAAAA: table(1), BBBBB: table(47), CCCCC: table(49) }, hostOf: { a: 'AAAAA', c: 'CCCCC', d: 'DDDDD' }, limits: { a: { room: t }, c: { room: t - 49 * H, join: { at: t - 30 * H } } }, config: { creationLocked: false } }) });
  const out = execFileSync('node', ['scripts/rtdb-tidy.mjs'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, FIREBASE_DATABASE_EMULATOR_HOST: host, EMULATOR_NS: ns } });
  const left = await (await fetch(url, { headers: h })).json(), keys = (o) => Object.keys(o).join();
  const got = [keys(left.rooms), keys(left.hostOf), keys(left.limits), keys(left)].join('|');
  if (got !== 'AAAAA,BBBBB|a|a|config,hostOf,limits,rooms') throw new Error(got + out);
});
