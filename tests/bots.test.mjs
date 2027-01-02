import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../public/engine.js';
import { runBots } from '../public/bots.js';
import { NARRATOR, BOT, BOT_NAMES, QUESTIONS, isBot } from '../public/lines.js';

const seeded = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function game(humans, bots, seed = 1) {
  const list = [...Array.from({ length: humans }, (_, i) => ({ id: 'h' + i, name: 'Human' + i })), ...Array.from({ length: bots }, (_, i) => ({ id: 'bot-' + (i + 1), name: BOT_NAMES[i] }))];
  const c = { now: 1000 };
  const e = Engine.deal(list, { now: c.now, rng: seeded(seed), auto: true, dayMs: 120000 });
  const step = () => { c.now += 500; e.tick(c.now); runBots(e, c.now); };
  const until = (f, max = 20000) => { for (let i = 0; i < max && !f(); i++) step(); assert.ok(f(), 'stuck in ' + e.g.phase); };
  return { e, g: e.g, c, step, until, put: (id, v) => e.input(id, { k: e.g.step, v }, c.now) };
}

test('bots finish games on their own at every size, and both sides win some', () => {
  const wins = { mafia: 0, town: 0 };
  for (let s = 0; s < 240; s++) {
    const t = game(0, 5 + s % 12, s);
    let steps = 0; const said = new Set();
    while (t.g.phase !== 'over' && steps++ < 20000) { t.step(); for (const x of t.g.talk) said.add(x.text); said.add(t.g.say); }
    assert.equal(t.g.phase, 'over');
    for (const x of said) assert.doesNotMatch(x, /\{\w\}|undefined|somebody\?|null/, x);
    assert.ok(t.g.nights.every((n) => n.kill), 'bot mafia always agree on a kill');
    wins[t.g.winner]++;
  }
  console.log('bot-only wins', wins);
  assert.ok(wins.mafia > 48 && wins.town > 48, JSON.stringify(wins));
});

test('a silent human never blocks a game', () => {
  for (let s = 0; s < 40; s++) { const t = game(1 + s % 3, 6, s); t.until(() => t.g.phase === 'over'); }
});

test('bots see only what their seat sees: swapping hidden roles changes nothing they do', () => {
  for (let s = 0; s < 30; s++) {
    const run = (swap) => {
      const t = game(3, 6, s);
      // two humans trade cards; no bot can know
      const [a, b] = ['h0', 'h1'];
      if (swap) [t.g.roles[a], t.g.roles[b]] = [t.g.roles[b], t.g.roles[a]];
      const out = [];
      const town = (x) => t.g.roles[x] === 'town' || t.g.roles[x] === 'angel' || t.g.roles[x] === 'sheriff';
      if (!town(a) || !town(b) || t.g.roles[a] !== 'town' && t.g.roles[b] !== 'town') return null;
      t.until(() => t.g.phase === 'day');
      if (t.g.notes.length && isBot(t.e.alive('sheriff')[0] || '')) return null;      // a bot sheriff may truly learn it
      t.until(() => t.g.phase !== 'day');
      out.push(t.g.nights[0].kill, ...t.g.talk.map((x) => x.text));
      return JSON.stringify(out);
    };
    const one = run(false), two = run(true);
    if (one && two) assert.equal(one, two);
  }
});

test('bot mafia wait for a human partner and follow their pick', () => {
  let tried = 0;
  for (let s = 0; s < 200 && tried < 10; s++) {
    const t = game(2, 7, s);
    if (t.g.roles.h0 !== 'mafia' || t.g.roles.h1 === 'mafia') continue;
    tried++;
    t.until(() => t.g.phase === 'night' && t.g.role === 'mafia');
    for (let i = 0; i < 30; i++) t.step();
    assert.equal(t.g.role, 'mafia'); assert.deepEqual(t.g.inputs, {});
    t.put('h0', 'h1'); t.until(() => t.g.role !== 'mafia'); assert.equal(t.g.pick.mafia, 'h1');
  }
  assert.ok(tried >= 10);
});

test('bots do not end a discussion; living humans do', () => {
  const t = game(2, 6, 4); t.until(() => t.g.phase === 'day');
  const humans = t.e.humans(); if (humans.length < 2) return;
  for (let i = 0; i < 120; i++) t.step();
  assert.equal(t.g.phase, 'day');
  for (const h of humans) t.put(h, 'ready');
  t.step(); assert.equal(t.g.phase, 'nominate');
});

test('every question gets a scripted answer, in public, with limits', () => {
  const scripted = (x) => Object.values(BOT).flat().some((l) => new RegExp('^' + l.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{a\}/g, '.+') + '$').test(x));
  let seen = 0;
  for (let s = 0; s < 20; s++) {
    const t = game(2, 6, s); t.until(() => t.g.phase === 'day');
    if (t.g.dead.h0) continue;
    const bot = t.e.alive().find(isBot), other = t.e.alive().find((x) => x !== bot && x !== 'h0');
    const qs = Object.keys(QUESTIONS); let n = 0;
    for (const q of qs) {
      const ok = t.put('h0', `ask|${bot}|${q}|${other}|${n}`);
      assert.equal(ok, n++ < 6, q);                                       // six a day
      if (!ok) continue;
      assert.equal(t.put('h0', `ask|${bot}|${q}|${other}|${n - 1}`), false); // a replay after a reload
      const mark = t.g.talkN; t.until(() => t.g.talk.some((x) => x.i > mark && x.from === bot), 20);
      const a = t.g.talk.find((x) => x.i > mark && x.from === bot); assert.ok(scripted(a.text), a.text); seen++;
    }
    for (const bad of [`ask|h1|role||x`, `ask|bot-99|role||x`, `ask|${bot}|nope||x`, `ask|${bot}|constructor||x`, `ask|${bot}|push|${bot}|x`, 'ask|']) assert.equal(t.put('h1', bad), false, bad);
  }
  assert.ok(seen > 40);
});

test('the automatic narrator speaks up during the day, by name', () => {
  const t = game(2, 6, 3); t.until(() => t.g.phase === 'day');
  for (let i = 0; i < 80; i++) t.step();
  const line = t.g.talk.find((x) => x.from === 'narrator');
  assert.ok(line && t.g.order.some((id) => line.text.includes(t.g.names[id])));
});

test('there are enough bot names for a full table, and no gendered narrator lines', () => {
  assert.ok(new Set(BOT_NAMES).size >= 16);
  for (const l of [...Object.values(NARRATOR), ...Object.values(BOT)].flat()) assert.doesNotMatch(l, /\b(he|she|his|her|him)\b/i, l);
});

test('a game with bots survives the host reloading', () => {
  const t = game(1, 7, 9); t.until(() => t.g.phase === 'day');
  const e = new Engine(JSON.parse(JSON.stringify(t.g)), seeded(5)); let now = t.c.now;
  for (let i = 0; i < 20000 && e.g.phase !== 'over'; i++) { now += 500; e.tick(now); runBots(e, now); }
  assert.equal(e.g.phase, 'over');
});
