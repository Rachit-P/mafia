// Used by the "Game offline" and "Game online" buttons in the Actions tab.
//   node scripts/rtdb-power.mjs offline|online
// Reads the database's current rules and changes them only if they differ from what is wanted.
// Key: a Firebase service-account JSON in env FIREBASE_SERVICE_ACCOUNT (a GitHub secret). Never printed.
// Inside the Firebase emulator (tests) it needs no key.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { firebaseConfig } from '../public/firebase-config.js';

const FILES = { offline: 'database.offline.rules.json', online: 'database.rules.json' };

export function readKey(text, projectId) {
  if (!text) throw new Error('The secret FIREBASE_SERVICE_ACCOUNT is missing. See "Run it from GitHub" in the README.');
  let key;
  try { key = JSON.parse(text); } catch { key = null; }          // the parser's own message would quote the key
  if (!key || !key.client_email || !key.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT is not a complete service-account file. Paste the whole JSON file.');
  if (key.project_id !== projectId) throw new Error(`FIREBASE_SERVICE_ACCOUNT belongs to project "${key.project_id}", but this game uses "${projectId}". Nothing was changed.`);
  return key;
}
export function databaseHost(config) {
  const url = new URL(config.databaseURL);
  if (url.protocol !== 'https:' || !/\.(firebasedatabase\.app|firebaseio\.com)$/.test(url.hostname)) throw new Error('databaseURL in public/firebase-config.js is not a Firebase database address.');
  return url.origin;
}
async function accessToken(key) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000), aud = 'https://oauth2.googleapis.com/token';
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email, aud, iat: now, exp: now + 600,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
  })}`;
  const assertion = `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}`;
  const r = await fetch(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  if (!r.ok) throw new Error(`Google refused the service-account key (HTTP ${r.status}). It may have been deleted; create a new one.`);
  return (await r.json()).access_token;
}

// Where the database is, and the headers that open it. Null when there is no project yet.
export async function connect() {
  const emulator = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (emulator) return { url: (path) => `http://${emulator}/${path}.json?ns=${process.env.EMULATOR_NS || 'demo-mafia-default-rtdb'}`, headers: { authorization: 'Bearer owner' } };
  if (!firebaseConfig.apiKey) return null;
  const origin = databaseHost(firebaseConfig), token = await accessToken(readKey(process.env.FIREBASE_SERVICE_ACCOUNT, firebaseConfig.projectId));
  return { url: (path) => `${origin}/${path}.json`, headers: { authorization: `Bearer ${token}` } };
}

async function main(mode) {
  if (!Object.hasOwn(FILES, mode || '')) throw new Error('Usage: rtdb-power.mjs offline|online');
  const db = await connect();
  if (!db) {
    console.log('No Firebase project in public/firebase-config.js yet, so there is no database to switch. Only the website will change.');
    return;
  }
  const url = db.url('.settings/rules'), headers = db.headers;
  const wanted = JSON.parse(readFileSync(new URL('../' + FILES[mode], import.meta.url), 'utf8'));
  const read = async () => {
    const r = await fetch(url, { headers });
    if (!r.ok) throw new Error(`Could not read the current rules (HTTP ${r.status}). The service account needs the "Firebase Realtime Database Admin" role.`);
    try { return JSON.parse(await r.text()); } catch { return null; }   // hand-edited rules may hold comments
  };
  if (isDeepStrictEqual(await read(), wanted)) return console.log(`The database is already ${mode}, with the current rules. Nothing to change.`);
  const put = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(wanted) });
  if (!put.ok) throw new Error(`Could not publish the rules (HTTP ${put.status}): ${(await put.text()).slice(0, 300)}`);
  if (!isDeepStrictEqual(await read(), wanted)) throw new Error('The rules were sent but the database does not show them. Check the Rules tab in Firebase.');
  console.log(`The database is now ${mode}.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
