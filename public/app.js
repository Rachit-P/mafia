// Mafia client. The host's browser runs engine.js (and the bots) and publishes what each person may
// see. Every other browser reads the table and its own card, and writes its own choice. The host
// either narrates, or plays and leaves the talking to the automatic narrator.
// Database text is only ever rendered as text nodes.
import {
  initializeApp, initializeAppCheck, ReCaptchaEnterpriseProvider, initializeAuth, indexedDBLocalPersistence,
  browserLocalPersistence, signInAnonymously, onAuthStateChanged, connectAuthEmulator,
  getDatabase, ref, get, set, update, remove, onValue, onDisconnect, serverTimestamp, connectDatabaseEmulator,
} from './vendor/firebase.bundle.js';
import { firebaseConfig, recaptchaSiteKey } from './firebase-config.js';
import { Engine, MIN_PLAYERS, MAX_PLAYERS, mafiaCount } from './engine.js';
import { runBots } from './bots.js';
import { guide, JUMPS } from './guide.js';
import { QUESTIONS, BOT_NAMES, isBot, cleanName, freeName, nameKey } from './lines.js';

const IS_LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const ROLE = { mafia: 'Mafia', angel: 'Angel', sheriff: 'Sheriff', town: 'Townsperson' };
const A_ROLE = { mafia: 'mafia', angel: 'the angel', sheriff: 'the sheriff', town: 'a townsperson' };
const GOAL = {
  mafia: 'Kill the town until the mafia match them in number.',
  angel: 'Save one person each night. Never the same person twice in a row.',
  sheriff: 'Learn one person\u2019s role each night.',
  town: 'Find the mafia and vote them out.',
};

// ---------- small helpers ----------
const $ = (id) => document.getElementById(id);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const p = (cls, ...t) => h('p', { class: cls }, ...t);
const btn = (text, onclick, cls, more) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}
const fail = (e) => { console.error(e); toast('That didn\u2019t go through. Check your connection and try again.'); };
const secure = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const store = { get: (k) => localStorage.getItem('mafia.' + k) || '', set: (k, v) => localStorage.setItem('mafia.' + k, v) };
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ---------- state ----------
let db, me, code = null, unsubs = [], offset = 0;
let screen = 'connecting';                 // connecting | home | wait | room | msg
let visit = 0;                             // goes up on every arrival or exit, so late replies to an old visit are dropped
let busy = false;                          // opening or joining a table
let shown = 0;                             // the step on screen, which can lag `pub` while a finger is down
let message = '';
let pin = '';                             // narrator only
let meta = null, players = {}, presence = {}, requests = {}, pub = null, priv = null;
let sent = {}, ballot = [], asking = null, peek = false;  // my latest choice, half-filled ballot, card held up
let engine = null, retryAt = 0, lastPublish = 0, lastRev = -1, lastPriv = {}, inputs = {}, releaseLock = null, hosting = false;
// What the database connection is doing. Everything that needs it asks these, rather than hoping.
let online = false;
let lost = false;                          // offline for long enough to tell people
let lostTimer, met = false;                // met: connected at least once since the page opened
let sending = 0, unsent = 0;               // the host's updates not yet confirmed, and since when
// The referee holds the game while nobody can hear it. Phones can take a minute to admit the signal has gone,
// so an update that isn't confirmed within five seconds counts too.
const cutOff = () => !online || (unsent > 0 && Date.now() - unsent > 5000);
let clockKnown;
const clockReady = new Promise((r) => { clockKnown = r; });
const now = () => Math.floor(Date.now() + offset);
const at = (path) => ref(db, `rooms/${code}/${path}`);
const isHost = () => !!meta && meta.host === me;
const nameOf = (id) => (pub && pub.players.find((x) => x.id === id) || {}).name || players[id] || 'Someone';
const ticker = new Worker(new URL('ticker.js', import.meta.url));

// ---------- connect ----------
function start() {
  // Never run inside someone else's page, where clicks could be hijacked.
  if (window.top !== window.self) { screen = 'msg'; message = 'Open Mafia in its own tab to play.'; return render(); }
  let config = firebaseConfig;
  if (IS_LOCAL) config = { apiKey: 'demo', projectId: 'demo-mafia', databaseURL: 'https://demo-mafia-default-rtdb.firebaseio.com' };   // the emulator, never the real game
  if (!config.apiKey) { screen = 'msg'; message = 'This copy of the game isn\u2019t connected to a database yet. Add the Firebase settings in firebase-config.js.'; return render(); }
  const app = initializeApp(config);
  if (recaptchaSiteKey && !IS_LOCAL) initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey), isTokenAutoRefreshEnabled: true });
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  db = getDatabase(app);
  if (IS_LOCAL) {
    connectAuthEmulator(auth, `http://${location.hostname}:9099`, { disableWarnings: true });
    connectDatabaseEmulator(db, location.hostname, 9000);
  }
  onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
  // The offset reads 0 until the first connection, so only trust the clock after that.
  onValue(ref(db, '.info/connected'), (s) => {
    online = s.val() === true;
    clearTimeout(lostTimer);
    if (online) { lost = false; met = true; clockKnown(); }
    else lostTimer = setTimeout(() => { lost = true; render(); }, met ? 1500 : 8000);   // the first time waits for reCAPTCHA too
    render();
  });
  onAuthStateChanged(auth, (u) => { if (u && u.uid !== me) { me = u.uid; boot(); } });
  signInAnonymously(auth).catch((e) => { console.error(e); screen = 'msg'; message = 'Couldn\u2019t connect. Check your connection, then reload.'; render(); });
}

const linkCode = () => { const c = (new URLSearchParams(location.search).get('room') || '').toUpperCase(); return /^[A-HJKMNP-Z]{5}$/.test(c) ? c : ''; };
const denied = (e) => /permission/i.test(String(e && (e.code || e.message)));
// A refusal can mean "not your table", or that Firebase turned this whole browser away (App Check).
// Anyone signed in may read this one setting, so being refused it too means it isn't about the table.
const BARRED = 'Google\u2019s security check didn\u2019t pass in this browser. Turn off any ad blocker or VPN, then reload.';
async function barred(e) {
  if (!denied(e)) return false;
  try { await get(ref(db, 'config/creationLocked')); return false; } catch (x) { return denied(x); }
}
function turnedAway() {                      // the seat stays remembered, so a reload can return to it
  cleanup();
  code = null; meta = null; screen = 'msg'; message = `${BARRED} Your place is kept.`;
  render();
}
async function boot() {
  const c = linkCode() || store.get('room');
  while (c) {                                // no answer isn't a "no": only a real answer sends anyone to the front page
    try {
      await clockReady;
      const m = (await get(ref(db, `rooms/${c}/meta`))).val();
      if (m && m.host === me) return enter(c, m);
      if (m && (await get(ref(db, `rooms/${c}/players/${me}`))).exists()) return enter(c, m);
      if (m && (await get(ref(db, `rooms/${c}/requests/${me}`))).exists()) return wait(c, m);
      break;
    } catch (e) {
      console.error(e);
      if (await barred(e)) return turnedAway();
      if (denied(e)) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  screen = 'home'; render();
}
// A tap that needs the database gets a few seconds' grace, then a straight answer.
async function reachable() {
  for (let i = 0; i < 25; i++) { if (online) return true; await new Promise((r) => setTimeout(r, 200)); }
  toast('No connection right now. Check your signal and turn off any ad blocker, then try again.');
  return false;
}

// ---------- rooms ----------
function myName() {
  const n = $('name').value.trim() && cleanName($('name').value);   // the database refuses anything less tidy
  if (!n) { toast('Enter your name first.'); $('name').focus(); return null; }
  store.set('name', n);
  return n;
}
// One of these at a time: two quick taps must not open two tables or join while opening.
const once = (f) => async () => {
  if (busy) return toast('Still working on that\u2026');
  busy = true;
  const slow = setTimeout(() => toast('This is taking a while. Check your signal and turn off any ad blocker.'), 8000);
  try { await f(); } finally { busy = false; clearTimeout(slow); }
};
const makePin = () => String(Math.floor(secure() * 1e6)).padStart(6, '0');
const createRoom = once(async () => {
  const name = myName(); if (!name || !(await reachable())) return;
  try {
    if ((await get(ref(db, 'config/creationLocked'))).val() === true) return toast('New tables are switched off right now.');
    const old = (await get(ref(db, `hostOf/${me}`))).val();
    if (old) await remove(ref(db, `rooms/${old}`)).catch(() => {});
    const newPin = makePin();
    for (let i = 0; ; i++) {
      const c = Array.from({ length: 5 }, () => LETTERS[Math.floor(secure() * LETTERS.length)]).join('');
      try {
        await update(ref(db), { [`rooms/${c}/meta`]: { host: me, name, createdAt: serverTimestamp() }, [`rooms/${c}/pin`]: newPin, [`hostOf/${me}`]: c, [`limits/${me}/room`]: serverTimestamp() });
      } catch (e) { if (i >= 3) throw e; continue; }
      // Playing by default. If this one write fails, the lobby can still seat them.
      await set(ref(db, `rooms/${c}/players/${me}`), name).catch(console.error);
      return enter(c, { host: me, name, createdAt: now() });
    }
  } catch (e) { console.error(e); toast(await barred(e) ? BARRED : 'Couldn\u2019t open a table. Wait half a minute and try again.'); }
});
const joinRoom = once(async () => {
  const name = myName(), c = $('code').value.trim().toUpperCase();
  if (!name || !(await reachable())) return;
  try {
    const m = /^[A-HJKMNP-Z]{5}$/.test(c) && (await get(ref(db, `rooms/${c}/meta`))).val();
    if (!m) return toast('No table with that code. Check it with the narrator.');
    if (m.host === me || (await get(ref(db, `rooms/${c}/players/${me}`))).exists()) return enter(c, m);
    const guess = $('pin').value.trim();
    if (!/^[0-9]{4}([0-9]{2})?$/.test(guess)) { toast('Enter the 6-digit PIN from the host.'); $('pin').focus(); return; }
    try { await set(ref(db, `limits/${me}/join`), { at: serverTimestamp(), room: c, pin: guess }); } catch { return toast('One try every 5 seconds. Wait a moment.'); }
    for (let i = 0; ; i++) {                  // the door takes one person a second, so a crowd may need a few goes
      try { await update(ref(db, `rooms/${c}`), { [`requests/${me}`]: name, lastRequest: serverTimestamp() }); break; } catch {
        if (i >= 3) return toast('That didn\u2019t work. Check the code and PIN with the narrator.');
        await new Promise((r) => setTimeout(r, 1000 + secure() * 900));
      }
    }
    wait(c, m);
  } catch (e) { if (await barred(e)) toast(BARRED); else fail(e); }
});
function wait(c, m) {
  cleanup();
  const v = visit;
  code = c; meta = m; screen = 'wait'; store.set('room', c); render();
  const closed = async (e) => {
    const away = await barred(e);
    if (visit === v) away ? turnedAway() : leaveTo('This table has closed.');
  };
  unsubs.push(onValue(at(`requests/${me}`), async (s) => {
    if (s.exists()) return;
    // A dropped connection here is not an answer, so ask again until there is one.
    while (visit === v) {
      try {
        const seated = (await get(ref(db, `rooms/${c}/players/${me}`))).exists();
        if (visit !== v) return;
        return seated ? enter(c, m) : leaveTo(`${m.name} didn\u2019t let you in this time.`);
      } catch (e) { console.error(e); await new Promise((r) => setTimeout(r, 2000)); }
    }
  }, closed));
}
// The database closes a table to everyone after a day. Say so, rather than let every write fail.
const DAY_OLD = 'This table is a day old, so it has closed. Open a new one to keep playing.';
const tooOld = () => online && !!meta && meta.createdAt < now() - 24 * 3600e3;
let lastReturn = 0;
function enter(c, m) {
  cleanup();
  const v = visit;
  code = c; meta = m; screen = 'room'; store.set('room', c);
  // Refused a read? Waking a phone can briefly look like that too, so ask before giving up the seat.
  const gone = async (refused) => {
    if (visit !== v) return;
    if (refused && !tooOld() && Date.now() - lastReturn > 20000) {
      try {
        const still = (await get(ref(db, isHost() ? `rooms/${c}/meta` : `rooms/${c}/players/${me}`))).exists();
        if (visit !== v) return;
        if (still) { lastReturn = Date.now(); return enter(c, meta); }
      } catch (e) { console.error(e); }
      if (visit !== v) return;
    }
    const away = await barred(refused);
    if (visit !== v) return;
    if (away) return turnedAway();
    leaveTo(tooOld() ? DAY_OLD : isHost() ? 'The table is closed.' : 'You\u2019re no longer at this table.');
  };
  const on = (path, cb) => unsubs.push(onValue(at(path), (s) => { cb(s.val()); render(); }, gone));
  unsubs.push(onValue(ref(db, '.info/connected'), (s) => {
    if (!s.val()) return;
    onDisconnect(at(`presence/${me}`)).set(false).then(() => visit === v && set(at(`presence/${me}`), true)).catch(() => {});
  }));
  unsubs.push(onValue(at('meta'), (s) => { if (s.exists()) meta = s.val(); else gone(); }, gone));
  on('presence', (v) => {
    presence = v || {};
    // A connection this phone dropped earlier can be tidied up late and mark us away. We're plainly here.
    if (presence[me] === false && online) set(at(`presence/${me}`), true).catch(() => {});
  });
  on('public', (v) => {
    const next = v ? parse(v) : null;
    if (!next || !pub || next.step !== pub.step) { ballot = []; sent = {}; asking = null; }
    pub = next;
    const here = (id) => pub.players.some((x) => x.id === id && !x.dead);
    ballot = ballot.filter(here);                         // they may have left since
    if (asking && !here(asking.bot)) asking = null;
  });
  if (isHost()) {
    on('pin', (v) => { pin = v || ''; });
    on('requests', (v) => { requests = v || {}; });
    on('players', (v) => {
      players = v || {};
      lastRev = -1;                           // who is seated decides who gets a private view
      if (engine) { for (const id of engine.alive()) if (!players[id]) engine.remove(id, now()); publish(); }
    });
    host(v);
  } else {
    on('players', (v) => { players = v || {}; });
    on(`private/${me}`, (v) => { priv = v ? parse(v) : null; settle(); });
  }
  render();
}
function cleanup() {
  visit++;
  for (const u of unsubs) u();
  unsubs = [];
  if (releaseLock) releaseLock();
  releaseLock = null; hosting = false; engine = null; retryAt = 0; lastRev = -1; lastPriv = {}; inputs = {};
  players = {}; presence = {}; requests = {}; pub = null; priv = null; sent = {}; ballot = []; asking = null; peek = false;
}
// Once you've left, the invite link goes from the address, and from the entry under an open guide.
let dropped = '';
function forgetLink() {
  if (!code && dropped && linkCode() === dropped) history.replaceState(history.state, '', location.pathname + location.hash);
}
function leaveTo(text) {
  cleanup();
  code = null; meta = null; store.set('room', '');
  dropped = linkCode(); forgetLink();
  message = text || ''; screen = text ? 'msg' : 'home';
  render();
}
function leave() {
  const c = code, h0 = isHost(), waiting = screen === 'wait';
  if (!waiting && !confirm(h0 ? 'Close this table for everyone?' : 'Leave this table? You can\u2019t rejoin a game in progress.')) return;
  // Go home at once; the writes finish in order behind us, even if the connection is down right now.
  leaveTo('');
  const done = (q) => q.catch((e) => console.error(e));
  if (h0) { done(remove(ref(db, `rooms/${c}`))); done(remove(ref(db, `hostOf/${me}`))); }
  else if (waiting) done(remove(ref(db, `rooms/${c}/requests/${me}`)));
  else {
    done(onDisconnect(ref(db, `rooms/${c}/presence/${me}`)).cancel());
    done(update(ref(db, `rooms/${c}`), { [`presence/${me}`]: null, [`players/${me}`]: null }));
  }
}

// ---------- narrator: run the game ----------
async function host(v) {
  const c = code;
  // Only one tab may referee. A second one waits here until the first is closed.
  if (navigator.locks) {
    const release = await new Promise((got) => navigator.locks.request('mafia-' + c, () => new Promise((r) => got(r))));
    if (visit !== v) return release();
    releaseLock = release;
  }
  // Load everything first, then start refereeing in one go. Half-loaded, the clock would run on guesses.
  let saved, seated;
  for (;;) {
    try {
      await clockReady;
      saved = (await get(at('engine'))).val();
      seated = (await get(at('players'))).val() || {};
      break;
    } catch (e) {
      if (visit !== v) return;
      fail(e);
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (visit !== v) return;
  }
  if (visit !== v) return;
  players = seated;
  if (saved) {
    const [room0, last] = store.get('last').split(' ');
    engine = Engine.resume(parse(saved), { seen: room0 === c ? Number(last) : 0, now: now(), rng: secure });
    for (const id of engine.alive()) if (!players[id]) engine.remove(id, now());   // left while we were away
  }
  hosting = true;
  unsubs.push(onValue(at('input'), (s) => { inputs = s.val() || {}; takeInputs(); }));
  wake();
  render();
}
function takeInputs() {
  if (!engine) return;
  for (const [id, cell] of Object.entries(inputs)) engine.input(id, cell, now());
  if (Date.now() - lastPublish >= 300) publish();   // the ticker sends the rest, so spamming taps can't flood the table
}
function publish() {
  if (!engine || engine.g.rev === lastRev || Date.now() < retryAt) return;
  lastRev = engine.g.rev; lastPublish = Date.now();
  const u = { public: JSON.stringify(engine.publicView()), engine: JSON.stringify(engine.g) };
  if (engine.g.order.includes(me)) { priv = parse(JSON.stringify(engine.privateView(me))); settle(); }
  for (const id of engine.g.order) {
    if (isBot(id) || id === me || !players[id]) continue;
    const s = JSON.stringify(engine.privateView(id));
    if (lastPriv[id] !== s) { lastPriv[id] = s; u[`private/${id}`] = s; }
  }
  const v = visit;
  sending++; unsent = unsent || Date.now();
  update(ref(db, `rooms/${code}`), u)
    .catch((e) => { if (visit === v) { lastRev = -1; lastPriv = {}; retryAt = Date.now() + 3000; fail(e); } })
    .finally(() => { sending--; unsent = sending ? Date.now() : 0; });
  render();                                   // private picks change the narrator's view only
}
let held = false;
ticker.onmessage = () => {
  if (screen === 'room' && tooOld()) {
    const c = code;
    if (isHost()) { remove(ref(db, `rooms/${c}`)).catch(console.error); remove(ref(db, `hostOf/${me}`)).catch(console.error); }
    return leaveTo(DAY_OLD);
  }
  if (held !== (hosting && !!engine && cutOff())) { held = !held; render(); }
  // While held nothing ticks. The engine sees the gap afterwards and gives everybody that time back.
  if (hosting && engine && !held) {
    engine.tick(now());
    takeInputs();                             // again: a choice made while paused or offline still counts
    runBots(engine, now());
    publish();
    store.set('last', `${code} ${engine.g.last}`);
  }
  drawClock();
};
const narrate = (f) => () => { if (!engine || shown !== engine.g.step) return; if (cutOff()) return toast('You\u2019re offline. The game waits until you\u2019re back.'); f(engine, now()); publish(); };
function deal() {
  if (!hosting || engine) return;
  const list = Object.entries(players).map(([id, name]) => ({ id, name }));
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(secure() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  lastRev = -1; lastPriv = {}; priv = null;
  engine = Engine.deal(list, { auto: !!players[me], now: now(), rng: secure, dayMs: Number(store.get('day') || 5) * 60000, step: now() });
  publish(); wake(); render();
}
function backToLobby() {
  if (!engine || engine.g.phase !== 'over') return;
  const old = engine, v = visit;
  engine = null; priv = null; lastRev = -1; lastPriv = {};
  update(ref(db, `rooms/${code}`), { public: null, engine: null, private: null })
    .catch((e) => { if (visit === v && !engine) engine = old; fail(e); });
}
function admit(id) {
  // A person takes a bot's seat when the table is full.
  const playing = engine && engine.g.phase !== 'over';                   // never out of a game in progress
  const spare = !playing && Object.keys(players).length >= MAX_PLAYERS ? Object.keys(players).filter(isBot).pop() : null;
  if (!spare && Object.keys(players).length >= MAX_PLAYERS) return toast(`The table is full at ${MAX_PLAYERS}.`);
  if (!requests[id]) return;                  // they cancelled just before the tap
  const name = freeName(requests[id], [...Object.values(players), meta.name]);
  update(ref(db, `rooms/${code}`), { [`players/${id}`]: name, [`requests/${id}`]: null, ...(spare ? { [`players/${spare}`]: null } : {}) }).catch(fail);
}
function addBots(total) {
  const ids = Object.keys(players), u = {};
  const taken = new Set([...Object.values(players), meta.name].map(nameKey));
  const names = BOT_NAMES.filter((n) => !taken.has(nameKey(n))).sort(() => secure() - 0.5);
  for (let i = 1; ids.length < Math.min(total, MAX_PLAYERS) && names.length; i++) {
    if (ids.includes(`bot-${i}`)) continue;
    ids.push(`bot-${i}`); u[`players/bot-${i}`] = names.pop();
  }
  update(ref(db, `rooms/${code}`), u).catch(fail);
}
function play(on) {
  if (on && !players[me] && Object.keys(players).length >= MAX_PLAYERS) return toast(`The table is full at ${MAX_PLAYERS}.`);
  (on ? set(at(`players/${me}`), meta.name) : remove(at(`players/${me}`))).catch(fail);
}
const turnAway = (id) => remove(at(`requests/${id}`)).catch(fail);
function kick(id, ban) {
  if (!(isBot(id) && !engine) && !confirm(`${ban ? 'Ban' : 'Remove'} ${nameOf(id)}${ban ? ' from this table' : ''}?`)) return;
  const u = { [`players/${id}`]: null };
  // A ban only covers one sign-in, and a private window gets a new one. So the PIN they know stops working too.
  if (ban) Object.assign(u, { [`banned/${id}`]: true, pin: differentPin() });
  update(ref(db, `rooms/${code}`), u).then(() => ban && toast(`Banned. The new PIN is ${u.pin}.`)).catch(fail);
}
function differentPin() { let n; do n = makePin(); while (n === pin); return n; }
function clearDoor() {
  if (!confirm('Turn everyone at the door away and change the PIN?')) return;
  const u = { pin: differentPin() };
  for (const id of Object.keys(requests)) u[`requests/${id}`] = null;
  update(ref(db, `rooms/${code}`), u).then(() => toast(`The new PIN is ${u.pin}.`)).catch(fail);
}
let lock;
async function wake() { try { lock = await navigator.wakeLock.request('screen'); } catch { lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && lock) wake(); });

// ---------- player: send a choice ----------
// `sent` is only a guess shown until the host confirms it in my private view. After that the host's
// record is the truth, so a choice the host refused or voided never stays lit on screen.
function current() {
  if (!pub || shown !== pub.step) { toast('Too late. The game has moved on.'); render(); return false; }
  if (!online) { toast('You\u2019re offline. Try again when you\u2019re back.'); return false; }
  if (pub.paused) { toast('The game is paused.'); return false; }
  return true;
}
function send(v) {
  if (!current()) return;
  const mine = { k: pub.step, v };
  sent = mine;
  set(at(`input/${me}`), mine).catch((e) => { if (sent === mine) sent = {}; fail(e); render(); });
  const check = () => {
    if (sent !== mine) return;
    if (!pub.paused && presence[meta.host] !== false) { sent = {}; render(); } else setTimeout(check, 4000);
  };
  setTimeout(check, 4000);
  settle(); render();
}
const recorded = () => (priv && pub && priv.step === pub.step && (priv.mine || (priv.picks || {})[me])) || null;
function settle() { if (sent.v && recorded() === sent.v) sent = {}; }
function ask(bot, q, about = '') {
  if (!current()) return;
  set(at(`input/${me}`), { k: pub.step, v: `ask|${bot}|${q}|${about}|${Math.floor(secure() * 1e9)}` }).catch(fail);
  asking = null; render();
}
const myChoice = () => (sent.k === pub.step && sent.v) || recorded();

// ---------- drawing ----------
// Never rebuild the page under a finger: the tap would be lost. Catch up on release.
let pressing = false, stale = false, drawn = '';
window.addEventListener('pointerdown', (e) => { pressing = e.target instanceof Element && !!e.target.closest('button'); }, true);
for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, () => {
  if (peek) flip(false);
  pressing = false;
  setTimeout(() => { if (stale && !pressing) render(); }, 80);   // after the click that follows a tap
});
const hostAway = () => screen === 'room' && !!meta && !isHost() && presence[meta.host] === false;
function render() {
  if (pressing || peek) { stale = true; return; }
  stale = false;
  shown = pub ? pub.step : 0;
  const time = screen === 'room' && pub && pub.phase === 'night' ? 'night' : 'day';
  document.body.dataset.time = time;
  document.body.dataset.uid = me || '';
  const away = hostAway();
  const mine = (screen === 'room' || screen === 'wait') && (lost || held);
  $('banner').hidden = !mine && !away && !(pub && pub.paused && screen === 'room');
  $('banner').textContent = mine ? `You\u2019re offline. ${meta && isHost() ? 'The game waits until you\u2019re back.' : 'Trying to reconnect\u2026'}` : away ? `${meta.name} stepped away. The game waits for them.` : 'The game is paused.';
  const typing = { name: $('name') && $('name').value, code: $('code') && $('code').value, pin: $('pin') && $('pin').value };
  const open = [...document.querySelectorAll('details[open]')].map((d) => d.id);
  const focus = document.activeElement && document.activeElement.dataset.f;
  const view = { connecting, home, wait: waiting, msg, room }[screen]();
  $('app').replaceChildren(...view.flat(9).filter(Boolean));
  for (const id of ['name', 'code', 'pin']) if ($(id) && typing[id]) $(id).value = typing[id];
  for (const id of open) if ($(id)) $(id).open = true;
  if (focus) { const f = [...document.querySelectorAll('[data-f]')].find((x) => x.dataset.f === focus); if (f) f.focus({ preventScroll: true }); }
  const talk = $('talk'); if (talk) talk.scrollTop = talk.scrollHeight;
  const key = screen + (pub ? pub.step : '');
  if (key !== drawn) { drawn = key; scrollTo(0, 0); }
  markGuide();
  drawClock();
}
function drawClock() {
  if (!pub || !pub.deadline) return;
  const left = Math.max(0, Math.ceil((pub.deadline - (pub.paused || now())) / 1000));
  for (const c of [$('clock'), $('guide-clock')]) if (c) {
    c.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    c.classList.toggle('low', left <= 10);
  }
}

const connecting = () => [p('lede', lost ? 'Connecting\u2026 This is taking a while, so check your signal and turn off any ad blocker.' : 'Shuffling\u2026')];
const home = () => [
  h('h1', {}, 'Mafia'),
  p('lede', 'A game of deception, and of figuring out who is deceiving you. Get everyone on a call, or around a table, with a browser each.'),
  h('label', {}, 'Your name', h('input', { id: 'name', maxlength: '20', autocomplete: 'nickname', value: store.get('name') })),
  h('div', { class: 'stack rule' },
    h('label', {}, 'Table code', h('input', { id: 'code', class: 'code', maxlength: '5', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', value: linkCode() })),
    h('label', {}, 'PIN', h('input', { id: 'pin', class: 'code', maxlength: '6', inputmode: 'numeric', autocomplete: 'off' })),
    btn('Join the table', joinRoom, 'main')),
  h('div', { class: 'stack rule' },
    h('h2', {}, 'Or open your own'),
    p('small', `A game takes ${MIN_PLAYERS} to ${MAX_PLAYERS} players. Short of people? Bots can fill the empty seats.`),
    btn('Open a new table', createRoom)),
  helpButton(),
];
const waiting = () => [
  h('h2', {}, `Table ${code}`),
  p('say', `Waiting for ${meta.name} to let you in.`),
  helpButton(),
  btn('Cancel', leave),
];
const msg = () => [p('say', message), btn('Back to the start', () => { screen = 'home'; render(); }, 'main')];

const room = () => {
  if (!pub) return lobby();
  if (!isHost()) return playing();
  if (!engine || !pub.auto || pub.phase === 'over') return table();
  return [...playing(), askers(), hostTools()];
};

function lobby() {
  const ids = Object.keys(players), n = ids.length, ok = n >= MIN_PLAYERS;
  return [
    h('div', {}, p('small', 'Table code'), p('roomcode', code), isHost() && p('lede', 'PIN ', h('strong', { id: 'room-pin' }, pin))),
    btn('Share the invite link', share, 'main'),
    isHost() && p('small', 'The PIN isn\u2019t in the link. Send it separately, only to people you\u2019re inviting.'),
    isHost() && askers(),
    h('div', { class: 'stack rule' },
      h('h2', {}, `At the table: ${n}`),
      h('ul', { class: 'list' },
        h('li', {}, h('span', { class: 'who' }, meta.name), h('span', { class: 'off' }, players[meta.host] ? 'Host' : 'Narrator')),
        ids.filter((id) => id !== meta.host).map((id) => h('li', {}, h('span', { class: 'who' }, players[id]),
          isBot(id) ? h('span', { class: 'off' }, 'Bot') : presence[id] === false && h('span', { class: 'off' }, 'Offline'),
          isHost() && [btn('Remove', () => kick(id), 'slim'), !isBot(id) && btn('Ban', () => kick(id, true), 'slim')])))),
    isHost() && n < MAX_PLAYERS && h('div', { class: 'stack' },
      h('div', { class: 'row' }, btn('Add a bot', () => addBots(n + 1), 'slim'), [8, 12, 16].filter((t) => t > n + 1).map((t) => btn(`Fill to ${t}`, () => addBots(t), 'slim'))),
      p('small', 'Bots can\u2019t hear your call. During the day, tap one to question it.')),
    isHost() && h('div', { class: 'stack rule' },
      h('h2', {}, 'Your seat'),
      h('div', { class: 'row' }, [[true, 'I\u2019m playing'], [false, 'I\u2019m narrating']].map(([on, t]) => btn(t, () => play(on), !!players[me] === on ? 'main' : '', { 'aria-pressed': String(!!players[me] === on) }))),
      p('small', players[me] ? 'The narrator is automatic. This device deals, so it holds everyone\u2019s cards out of sight.' : 'You\u2019ll read the lines, see every card and keep order.')),
    isHost() ? [
      h('label', {}, 'Time to argue each day', h('select', { id: 'day', onchange: (e) => store.set('day', e.target.value) },
        [2, 3, 5, 8, 12].map((m) => h('option', { value: String(m), selected: m === Number(store.get('day') || 5) }, `${m} minutes`)))),
      h('div', { class: 'stack' },
        btn('Deal the cards', deal, 'main', { disabled: !ok || !hosting }),
        p('small', ok ? `${mafiaCount(n)} mafia, 1 angel, 1 sheriff, ${n - mafiaCount(n) - 2} townspeople.` : `You need at least ${MIN_PLAYERS} players. ${MIN_PLAYERS - n} to go.`),
        btn('Close the table', leave)),
    ] : [p('lede', `${meta.name} will deal when everyone is here.`), btn('Leave the table', leave)],
    helpButton(),
  ];
}
const askers = () => {
  const ids = Object.keys(requests);
  return ids.length > 0 && h('div', { class: 'stack rule' }, h('h2', {}, 'At the door'),
    // Only a few at a time, so a crowd can't bury the game.
    h('ul', { class: 'list' }, ids.slice(0, 4).map((id) => h('li', {}, h('span', { class: 'who' }, cleanName(requests[id])),
      btn('Let in', () => admit(id), 'slim main'), btn('Turn away', () => turnAway(id), 'slim')))),
    ids.length > 4 && p('small', `And ${ids.length - 4} more.`),
    btn('Turn all away and change the PIN', clearDoor, 'slim'));
};
async function share() {
  const url = `${location.origin}${location.pathname}?room=${code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Mafia', text: 'You\u2019re invited to a game of Mafia.', url });
    else { await navigator.clipboard.writeText(url); toast('Link copied.'); }
  } catch (e) { if (e.name !== 'AbortError') toast(url); }
}

// name cards; pick(id) makes them tappable
function seats({ note = () => null, pick, can = () => true, chosen = [], only = () => true } = {}) {
  return h('div', { class: 'seats' }, pub.players.map(({ id, name, dead }) => {
    const on = chosen.includes(id);
    const body = [h('b', {}, name + (id === me ? ' (you)' : '')),
      h('small', {}, [isBot(id) && 'Bot', note(id), dead && { night: 'Murdered', vote: 'Executed', left: 'Left town' }[dead], !dead && presence[id] === false && 'Offline'].filter(Boolean).join('. ') || null)];
    const cls = `seat${dead ? ' dead' : ''}${on ? ' chosen' : ''}`;
    return pick && !dead && only(id)
      ? h('button', { type: 'button', class: cls, disabled: !can(id), 'aria-pressed': String(on), 'data-f': 's' + id, onclick: () => pick(id) }, body)
      : h('div', { class: cls }, body);
  }));
}
const title = () => ({ deal: 'The deal', night: `Night ${pub.night}`, over: pub.winner === 'mafia' ? 'The mafia win' : 'The town wins' }[pub.phase] || `Day ${pub.night}`);
const heading = () => h('div', { class: 'bar top' },
  h('h2', {}, title()),
  pub.deadline && h('span', { id: 'clock', class: 'clock', role: 'timer' }),
  btn('?', openGuide, 'help', { 'aria-label': 'How to play', title: 'How to play', 'data-f': 'help' }));
const logbook = () => pub.log.length > 0 && h('details', { class: 'rule', id: 'log' }, h('summary', {}, 'The record so far'),
  h('ul', { class: 'log' }, pub.log.map((t) => h('li', {}, t))));
const voteNote = (id) => {
  const v = Object.keys(pub.votes || {}).filter((x) => pub.votes[x] === id);
  return v.length > 0 && `${v.length}: ${v.map(nameOf).join(', ')}`;
};

// Hold to look, so nobody reads it over your shoulder. Flips in place, without a redraw.
function handCard(big) {
  const key = (on) => (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); flip(on); } };
  return h('button', { type: 'button', id: 'card', 'data-f': 'card', class: `playing${big ? ' big' : ''}`, 'aria-label': 'Hold to look at your card',
    onpointerdown: () => flip(true), onkeydown: key(true), onkeyup: key(false), onblur: () => peek && flip(false), oncontextmenu: (e) => e.preventDefault() },
  h('span', { class: 'back' }, 'Hold to look'));
}
function flip(on) {
  const c = $('card');
  peek = on && !!c;
  if (!c) return;
  on = on && !!priv;                          // the game may have ended under the finger
  peek = on;
  const red = on && (priv.role === 'angel' || (priv.role === 'town' && Number(priv.card) % 2 === 1));
  c.classList.toggle('up', on); c.classList.toggle('red', on && red);
  c.setAttribute('aria-label', on ? `Your card: ${ROLE[priv.role]}` : 'Hold to look at your card');
  c.replaceChildren(...(on ? [h('span', { class: 'rank' }, priv.card), h('span', { class: 'role' }, ROLE[priv.role])] : [h('span', { class: 'back' }, 'Hold to look')]));
  $('secret').textContent = on ? secrets().join(' ') : PROMPT;
  if (!on && stale) render();
}
const PROMPT = 'Hold your card to see your role and what you know.';
function secrets() {
  const bits = [GOAL[priv.role]];
  if (priv.partners) bits.push(priv.partners.length ? `With you: ${priv.partners.map(nameOf).join(', ')}.` : 'You work alone.');
  if (priv.notes) for (const n of priv.notes) bits.push(`Night ${n.night}: ${nameOf(n.id)} is ${A_ROLE[n.role]}.`);
  return bits;
}
const hand = () => h('div', { class: 'hand rule' }, handCard(), h('p', { id: 'secret', 'aria-live': 'polite' }, PROMPT));

function playing() {
  if (!priv && pub.players.some((x) => x.id === me)) return [heading(), p('say', 'Your card is on its way\u2026')];
  if (!pub.players.some((x) => x.id === me)) return [heading(), p('say', pub.say), p('', 'You\u2019ll be dealt in next game.'), btn('Leave the table', leave)];
  const dead = pub.players.find((x) => x.id === me).dead;
  const out = btn(isHost() ? 'Close the table' : 'Leave the table', leave);
  if (pub.phase === 'over') return [...ending(), out];
  if (dead === 'left') return [heading(), p('say', pub.say), p('', 'You left this game. You can watch, and you\u2019ll be dealt in next time.'), chat(), seats({ note: voteNote }), logbook(), out];
  if (dead) return [heading(), p('say', pub.say), p('', 'You\u2019re dead. Keep your mouth shut and enjoy the show: you can see every card now.'),
    chat(), seats({ note: (id) => [priv.roles && ROLE[priv.roles[id]], voteNote(id)].filter(Boolean).join('. ') }), logbook(), out];
  const mine = myChoice();
  return [heading(), p('say', pub.say), chat(), ...action(mine), pub.phase !== 'night' && pub.phase !== 'deal' && hand(), pub.phase !== 'night' && logbook(), out];
}

function action(mine) {
  switch (pub.phase) {
    case 'deal': return [handCard(true), h('p', { id: 'secret', class: 'lede', 'aria-live': 'polite' }, PROMPT),
      btn(mine ? 'Waiting for the others' : 'I\u2019ve seen my card', () => send('ready'), 'main', { disabled: !!mine }), p('small', `${pub.mafia} mafia at this table. ${pub.in.length} of ${pub.players.length} ready.`)];
    case 'night': {
      if (pub.role !== priv.role) return [p('lede', 'Eyes down. Heads down. Not a sound.')];
      const picks = (priv.step === pub.step && priv.picks) || {};
      if (priv.role === 'mafia') {
        const all = { ...picks, ...(mine ? { [me]: mine } : {}) };
        return [p('', priv.partners.length ? 'The kill goes ahead when every living mafia member picks the same person.' : 'Pick your target.'),
          seats({ pick: send, chosen: mine ? [mine] : [], can: (id) => id !== me && !priv.partners.includes(id),
            note: (id) => (priv.partners.includes(id) ? 'Mafia' : Object.keys(all).filter((x) => all[x] === id && x !== me).map((x) => `${nameOf(x)} wants this`).join('. ')) })];
      }
      if (mine) {
        const seen = priv.notes && priv.notes.filter((n) => n.night === pub.night).pop();
        return [p('say', priv.role === 'angel' ? `You\u2019re watching over ${nameOf(mine)} tonight.` : seen ? `${nameOf(seen.id)} is ${A_ROLE[seen.role]}.` : 'Checking\u2026'), p('lede', 'Go back to sleep.')];
      }
      return [priv.role === 'angel' && priv.lastSaved && p('', `You saved ${nameOf(priv.lastSaved)} last night, so not them again.`),
        seats({ pick: send, can: (id) => (priv.role === 'angel' ? id !== priv.lastSaved : id !== me) })];
    }
    case 'day': {
      const on = mine === 'ready';
      const alive = pub.players.filter((x) => !x.dead && !isBot(x.id)).length;
      return [seats({ only: isBot, chosen: asking ? [asking.bot] : [], pick: (id) => { asking = asking && asking.bot === id ? null : { bot: id }; render(); if ($('ask')) $('ask').scrollIntoView({ block: 'nearest' }); },
        note: (id) => (isBot(id) ? !pub.players.find((x) => x.id === id).dead && 'Tap to question' : pub.in.includes(id) && 'Ready for names') }),
        asking && questions(),
        btn(on ? 'Keep arguing' : 'I\u2019m ready to name names', () => send(on ? 'wait' : 'ready'), on ? '' : 'main'),
        p('small', `${pub.in.length} of ${alive} ready. A majority ends the argument early.`)];
    }
    case 'nominate':
      if (mine) return [p('lede', `Your ballot: ${mine.split(',').map(nameOf).join(' and ')}. ${pub.auto ? 'Nobody else sees it.' : 'Only the narrator sees it.'}`), seats({ note: (id) => pub.in.includes(id) && 'Ballot in' })];
      return [p('', 'Pick two people.'),
        seats({ chosen: ballot, note: (id) => pub.in.includes(id) && 'Ballot in', pick: (id) => { ballot = ballot.includes(id) ? ballot.filter((x) => x !== id) : [...ballot, id].slice(-2); render(); } }),
        btn('Hand in your ballot', () => send(ballot.join(',')), 'main', { disabled: ballot.length !== 2 })];
    case 'defence': return pub.trial[pub.speaker] === me
      ? [p('lede', 'You have the floor.'), btn('I rest my case', () => send('ready'), 'main', { disabled: !!mine })]
      : [onTrial()];
    case 'vote': {
      const t = pub.trial.includes(me);
      return [p('', t ? 'Your fate is in their hands.' : 'Tap the person you want dead. You can switch until everyone has voted.'), onTrial(!t && send, mine)];
    }
    case 'verdict': return [pub.trial.length > 0 && onTrial()];
  }
  return [];
}
function questions() {
  const { bot, q } = asking;
  const alive = pub.players.filter((x) => !x.dead && x.id !== bot);
  return h('div', { class: 'narrator', id: 'ask' },
    h('h2', {}, q ? `${QUESTIONS[q].menu}` : `Ask ${nameOf(bot)}`),
    h('div', { class: 'row' }, q
      ? alive.map((x) => btn(x.name, () => ask(bot, q, x.id), 'slim', { 'data-f': 'a' + x.id }))
      : Object.entries(QUESTIONS).map(([k, x]) => btn(x.menu || x.text, () => { if (x.about) { asking = { bot, q: k }; render(); } else ask(bot, k); }, 'slim', { 'data-f': 'q' + k }))),
    p('small', 'Everyone sees the question and the answer. You get 6 a day.'));
}
const chat = () => pub.talk && pub.talk.length > 0 && h('ul', { class: 'talk', id: 'talk', 'aria-live': 'polite', tabindex: '0', 'aria-label': 'Table talk' },
  pub.talk.map((t) => h('li', { class: t.from === 'narrator' ? 'aside' : null }, t.from !== 'narrator' && h('b', {}, nameOf(t.from), t.to ? ` to ${nameOf(t.to)}` : '', ' '), t.text)));
// Everyone in the room: living, dead or only watching.
const people = () => [h('ul', { class: 'list' }, Object.keys(players).filter((id) => id !== me).map((id) => h('li', {}, h('span', { class: 'who' }, nameOf(id)),
  btn('Remove', () => kick(id), 'slim'), !isBot(id) && btn('Ban', () => kick(id, true), 'slim')))), p('small', `Table ${code}, PIN ${pin}`)];
const hostTools = () => h('details', { class: 'rule', id: 'tools' }, h('summary', {}, 'Run the table'), h('div', { class: 'stack' },
  h('div', { class: 'row' },
    btn(engine.g.paused ? 'Resume' : 'Pause', narrate((e, t) => e.pause(!e.g.paused, t)), 'slim', { 'data-f': 'pause' }),
    btn('Add 15 seconds', narrate((e) => e.addTime(15000)), 'slim', { 'data-f': 'more' })),
  people()));
function onTrial(pick, mine) {
  return h('div', { class: 'seats' }, pub.trial.map((id) => {
    const body = [h('b', {}, nameOf(id)), h('small', {}, voteNote(id) || (pub.phase === 'defence' ? (pub.trial[pub.speaker] === id ? 'Speaking' : 'On trial') : 'No votes'))];
    return pick ? h('button', { type: 'button', class: `seat${mine === id ? ' chosen' : ''}`, 'aria-pressed': String(mine === id), 'data-f': 't' + id, onclick: () => pick(id) }, body)
      : h('div', { class: `seat${pub.phase === 'defence' && pub.trial[pub.speaker] === id ? ' chosen' : ''}` }, body);
  }));
}
function ending() {
  const who = (id) => (id ? nameOf(id) : 'nobody');
  return [heading(), p('say', pub.say), seats({ note: (id) => `${pub.cards[id]}, ${ROLE[pub.roles[id]].toLowerCase()}`, chosen: pub.players.filter((x) => pub.roles[x.id] === 'mafia').map((x) => x.id) }),
    h('div', { class: 'stack rule' }, h('h2', {}, 'What happened while you slept'),
      h('ul', { class: 'log' }, pub.nights.map((n, i) => h('li', {}, `Night ${i + 1}: the mafia went for ${who(n.kill)}, the angel saved ${who(n.save)}, the sheriff looked into ${who(n.check)}.`)))),
    logbook()];
}

// ---------- the narrator's table ----------
function table() {
  if (!engine) return [heading(), p('lede', hosting ? 'Picking up the game\u2026' : 'You have this table open in another tab. Close that one to narrate from here.')];
  const g = engine.g;
  if (pub.phase === 'over') return [...ending(), askers(), btn('Back to the lobby', backToLobby, 'main'), btn('Close the table', leave)];
  const given = Object.values(g.inputs).filter((v) => v !== 'wait').length, due = engine.actors().length;
  const acting = g.phase === 'night' ? (due ? engine.actors().map(nameOf).join(', ') : 'They\u2019re dead. Pretend otherwise; this moves on by itself.') : null;
  const next = { deal: 'Start the night', night: 'Move on now', day: 'Call for names', nominate: 'Count the ballots', defence: 'Time. Next', vote: 'Close the vote', verdict: 'Everybody go to sleep' }[g.phase];
  const pickNote = (id) => {
    const by = Object.keys(g.inputs).filter((x) => g.inputs[x] === id);
    if (g.phase === 'night' && by.length) return `${{ mafia: 'Target of', angel: 'Saved by', sheriff: 'Asked about by' }[g.role]} ${by.map(nameOf).join(', ')}`;
    if (g.phase === 'nominate' || g.phase === 'deal') return g.inputs[id] && (g.phase === 'deal' ? 'Ready' : `Wrote ${g.inputs[id].split(',').map(nameOf).join(' and ')}`);
    return (g.phase === 'vote' || g.phase === 'verdict') && voteNote(id);
  };
  const sawLast = g.notes[g.notes.length - 1];
  return [heading(),
    h('div', { class: 'stack' }, p('small', 'Read this out'), p('say', g.say)),
    chat(),
    h('div', { class: 'narrator' },
      acting && p('', `Awake: ${acting}`),
      g.phase === 'night' && g.role === 'sheriff' && sawLast && sawLast.night === g.night && p('', `${nameOf(sawLast.id)} is ${A_ROLE[sawLast.role]}. Their screen shows it.`),
      g.phase !== 'night' && g.phase !== 'verdict' && p('', `${given} of ${due} in.`),
      btn(next, narrate((e, t) => e.next(t)), 'main', { disabled: g.paused, 'data-f': 'next' }),
      h('div', { class: 'row' },
        btn('Add 15 seconds', narrate((e) => e.addTime(15000)), 'slim', { 'data-f': 'more' }),
        btn(g.paused ? 'Resume' : 'Pause', narrate((e, t) => e.pause(!g.paused, t)), 'slim', { 'data-f': 'pause' }))),
    seats({ note: (id) => [ROLE[g.roles[id]], g.trial.includes(id) && 'On trial', pickNote(id)].filter(Boolean).join('. ') }),
    askers(),
    logbook(),
    h('details', { class: 'rule', id: 'manage' }, h('summary', {}, 'Someone had to leave?'),
      people()),
    btn('Close the table', leave)];
}

// ---------- how to play ----------
// It opens over the game, which carries on underneath. The address gets #how-to-play, so the phone's
// back button closes it and the link can be sent to people before game night.
//
// closed -> open -> closing -> closed. The address decides: syncGuide() is the only place that shows or
// hides the guide, so the page, the address and the back button can't disagree.
const HASH = '#how-to-play';
let guideState = 'closed';
const helpButton = () => btn('How to play', openGuide, '', { 'data-f': 'help' });
function openGuide() {
  if (guideState !== 'closed') return;
  history.pushState({ guide: true }, '', HASH);
  syncGuide();
}
function closeGuide() {
  if (guideState !== 'open') return;         // a second tap must not go back twice
  guideState = 'closing';
  if (history.state && history.state.guide) return history.back();   // popstate finishes the job
  history.replaceState(null, '', location.pathname + location.search);   // they arrived by link
  syncGuide();
}
function syncGuide() {
  const d = $('guide'), want = location.hash === HASH;
  if (!want) forgetLink();
  if (want && !d.open) showGuide();
  if (!want && d.open) {
    d.close(); d.replaceChildren();
    const b = document.querySelector('[data-f=help]'); if (b) b.focus({ preventScroll: true });
  }
  guideState = want ? 'open' : 'closed';
}
function showGuide() {
  const d = $('guide');
  const go = (id) => { const s = d.querySelector(id); if (s) s.scrollIntoView({ block: 'start' }); };
  d.replaceChildren(
    h('div', { class: 'guide-head' }, h('h1', { id: 'guide-title', tabindex: '-1', autofocus: true }, 'How to play'),
      h('nav', { 'aria-label': 'Jump to' }, JUMPS.map(([id, t]) => btn(t, () => go(`#guide-${id}`), 'jump')))),
    h('div', { class: 'guide-body', tabindex: '0', role: 'region', 'aria-label': 'Guide' }, guide(h, { hosting: screen === 'room' && isHost() && !pub })),
    h('div', { class: 'guide-foot' }, h('p', { id: 'guide-now', 'aria-live': 'polite' }), h('span', { id: 'guide-clock', class: 'clock' }), btn('', closeGuide, 'main', { id: 'guide-close' })));
  for (const x of d.querySelectorAll('details')) x.addEventListener('toggle', () => { if (x.open && d.open && !x.querySelector('ol')) x.scrollIntoView({ block: 'nearest' }); });
  d.showModal();
  markGuide(); drawClock();
  go('[aria-current]');
}
$('guide').addEventListener('cancel', (e) => { e.preventDefault(); closeGuide(); });   // Escape
$('guide').addEventListener('close', () => { if (!$('guide').open && location.hash === HASH) closeGuide(); });   // the browser closed it itself
window.addEventListener('popstate', syncGuide);
// Marks the step the game is on, and says so if the game needs the reader.
function markGuide() {
  if (!$('guide').open) return;
  const game = screen === 'room' && pub, step = game && (pub.phase === 'verdict' ? 'vote' : pub.phase), turn = game && myTurn();
  for (const li of document.querySelectorAll('#guide [data-step]')) if (li.dataset.step === step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  const text = screen === 'msg' ? message : !game ? '' : lost || held ? 'You\u2019re offline.' : hostAway() ? 'The host stepped away.' : pub.paused ? 'The game is paused.' : turn ? 'It\u2019s your turn.' : title();
  if ($('guide-now').textContent !== text) $('guide-now').textContent = text;
  $('guide-now').classList.toggle('turn', !!turn);
  $('guide-clock').hidden = !game || !pub.deadline;
  $('guide-close').textContent = game ? 'Back to the game' : 'Close';
}
function myTurn() {
  const seat = pub.players.find((x) => x.id === me);
  if (!seat || seat.dead || !priv || myChoice()) return false;
  return { deal: true, nominate: true, night: pub.role === priv.role, defence: pub.trial[pub.speaker] === me, vote: !pub.trial.includes(me) }[pub.phase] || false;
}
syncGuide();

start();                                     // last, once everything above is defined
