// Safety checks on what gets published. No install needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const file = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const own = ['app.js', 'engine.js', 'bots.js', 'lines.js', 'guide.js', 'ticker.js', 'firebase-config.js', 'index.html'].map((f) => 'public/' + f);

test('no HTML injection or eval in our code', () => {
  for (const f of own) assert.doesNotMatch(file(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/, f);
});
test('the content policy is strict and the page has nothing inline', () => {
  const html = file('public/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /^default-src 'none'/); assert.doesNotMatch(csp, /unsafe-/);
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=|<script(?![^>]*src=)/i);
});
test('the offline page runs no scripts', () => {
  const html = file('offline-page/index.html');
  assert.match(html, /default-src 'none'; style-src 'self'/); assert.doesNotMatch(html, /<script|<style|\sstyle=/i);
  assert.deepEqual(JSON.parse(file('database.offline.rules.json')), { rules: { '.read': false, '.write': false } });
});
test('the online/offline script refuses a wrong or broken key without showing it', async () => {
  const { readKey, databaseHost } = await import('../scripts/rtdb-power.mjs');
  const key = { project_id: 'mafia-x', client_email: 'a@b', private_key: 'hush-hush' };
  assert.equal(readKey(JSON.stringify(key), 'mafia-x').client_email, 'a@b');
  for (const bad of [undefined, 'hush-hush', '{"private_key":"hush-hush"}', JSON.stringify({ ...key, project_id: 'concur' })]) {
    assert.throws(() => readKey(bad, 'mafia-x'), (e) => !e.message.includes('hush'));
  }
  assert.equal(databaseHost({ databaseURL: 'https://x-default-rtdb.asia-southeast1.firebasedatabase.app/' }), 'https://x-default-rtdb.asia-southeast1.firebasedatabase.app');
  for (const u of ['http://x.firebaseio.com', 'https://firebaseio.com.evil.test']) assert.throws(() => databaseHost({ databaseURL: u }));
});
test('workflows are pinned, and the Firebase key is only used from its own environment', () => {
  for (const f of ['pages', 'checks', 'game-online', 'game-offline', 'tidy']) {
    const y = file(`.github/workflows/${f}.yml`);
    for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /^actions\/[a-z-]+@[0-9a-f]{40}$/, f);
    assert.doesNotMatch(y, /pull_request_target|\bworkflow_run\b|write-all/); assert.match(y, /^permissions:/m);
    if (/secrets\./.test(y)) assert.match(y, /^    environment: firebase\b/m, f);
  }
});
test('a name cannot be made to look like somebody else', async () => {
  const { freeName, cleanName } = await import('../public/lines.js');
  for (const n of ['Ann', 'ANN', 'Ann\u00a0', ' Ann', 'An\u00adn', 'An\u200cn', 'Ann\u3164', '\uff21nn', 'A\u061cnn', 'Ann\u{e0041}']) assert.match(freeName(n, ['Ann']), / 2$/, JSON.stringify(n));
  for (const n of ['\u3164', ' ', '\u200d', '\u00ad']) assert.equal(cleanName(n), 'Guest');
  for (const n of ['Zo\u00eb', '\u0930\u091a\u093f\u0924', 'O\u2019Neil', '\u{1f468}\u200d\u{1f4bb} Sam']) assert.equal(freeName(n, ['Ann']), n);
  assert.ok(freeName('\u{1f600}'.repeat(10), ['\u{1f600}'.repeat(10)]).length <= 20);
});
test('every button the guide mentions is really in the game', () => {
  const labels = [...file('public/guide.js').replace(/^\/\/.*$/gm, '').matchAll(/\[\[([^'[\]]+)\]\]/g)].map((m) => m[1]), app = file('public/app.js');
  assert.ok(labels.length > 12);
  for (const l of labels) assert.ok(app.includes(`'${l}'`), l);
});
test('a push keeps the site offline if it was last switched offline', () => {
  const y = file('.github/workflows/pages.yml');
  const script = y.match(/MODE="\$ASKED"[\s\S]*?\n {10}fi\n/)[0].replace(/^ {10}/gm, '');
  const run = (asked, last) => execFileSync('bash', ['-eo', 'pipefail', '-c', `gh() { ${last === null ? 'return 1' : `echo '${last}'`}; }\n${script}echo "$MODE"`], { encoding: 'utf8', env: { PATH: process.env.PATH, ASKED: asked, GITHUB_REPOSITORY: 'a/b' } }).trim();
  assert.match(y, /format\('Website -> \{0\}', inputs\.mode\)/);
  assert.equal(run('', 'Website -> offline'), 'offline'); assert.equal(run('', 'Website -> online'), 'online'); assert.equal(run('', 'Deploy to GitHub Pages'), 'online');
  assert.equal(run('online', 'Website -> offline'), 'online'); assert.equal(run('offline', 'Website -> online'), 'offline');
  assert.throws(() => run('', null));
});
test('the Firebase library is the exact reviewed build', () => {
  assert.equal(createHash('sha256').update(file('public/vendor/firebase.bundle.js')).digest('hex'), 'af1862a095677492adf35c6642e717fad7fe71a6acf6ae81e8b38a7275b717cc');
});
test('no private keys in the repository', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).split('\n').filter((f) => f && !/static\.test|bundle|lock/.test(f));
  for (const f of files) assert.doesNotMatch(file(f), /BEGIN (RSA |EC )?PRIVATE KEY|"private_key"\s*:/, f);
});
test('database.rules.json matches its generator', () => {
  const before = file('database.rules.json');
  execFileSync('node', ['scripts/build-rules.mjs'], { cwd: new URL('..', import.meta.url) });
  assert.equal(file('database.rules.json'), before, 'run node scripts/build-rules.mjs and commit the result');
});
