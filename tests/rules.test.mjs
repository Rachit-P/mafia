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
const create = (uid, code) => ({ [`rooms/${code}/meta`]: { host: uid, name: 'Nan', createdAt: TS }, [`hostOf/${uid}`]: code });

before(async () => {
  const [host, port] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000').split(':');
  env = await initializeTestEnvironment({ projectId: 'demo-mafia', database: { host, port: Number(port), rules: readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8') } });
});
after(() => env.cleanup());
const seed = (createdAt = Date.now()) => env.withSecurityRulesDisabled((c) => c.database().ref().set({
  hostOf: { nan: 'ABCDE' },
  rooms: { ABCDE: {
    meta: { host: 'nan', name: 'Nan', createdAt }, players: { ann: 'Ann', bob: 'Bob' }, requests: { cat: 'Cat' }, banned: { dan: true },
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
  await yes(put('zed', `${R}/requests/zed`, 'Zed'));
  await no(put('zed', `${R}/players/zed`, 'Zed')); await no(put('cat', `${R}/players/cat`, 'Cat'));
  await no(put('dan', `${R}/requests/dan`, 'Dan')); await no(put('zed', `${R}/requests/yan`, 'Yan'));
  await no(put('nan', `${R}/players/yan`, 'Yan'));
  await yes(upd('nan', { [`${R}/players/cat`]: 'Cat', [`${R}/requests/cat`]: null }));
  await yes(upd('ann', { [`${R}/players/ann`]: null, [`${R}/presence/ann`]: null }));
  await no(read('ann', `${R}/public`));
});
test('one open room per narrator, and nobody can take over a room', async () => {
  await no(upd('nan', create('nan', 'FGHJK')));
  await no(upd('zed', create('zed', 'ABCDE'))); await no(upd('zed', create('ann', 'FGHJK'))); await no(upd('zed', create('zed', 'abc')));
  await yes(upd('zed', create('zed', 'FGHJK')));
  await yes(put('nan', R, null)); await yes(upd('nan', create('nan', 'KKKKK')));
});
test('rooms go dark after 24 hours', async () => {
  await seed(Date.now() - 25 * 3600e3);
  await no(read('ann', `${R}/public`)); await no(put('zed', `${R}/requests/zed`, 'Zed'));
});
