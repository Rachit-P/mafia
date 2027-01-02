// Safety checks on what gets published. No install needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const file = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const own = ['app.js', 'engine.js', 'bots.js', 'lines.js', 'ticker.js', 'firebase-config.js', 'index.html'].map((f) => 'public/' + f);

test('no HTML injection or eval in our code', () => {
  for (const f of own) assert.doesNotMatch(file(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/, f);
});
test('the content policy is strict and the page has nothing inline', () => {
  const html = file('public/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /^default-src 'none'/); assert.doesNotMatch(csp, /unsafe-/);
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=|<script(?![^>]*src=)/i);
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
