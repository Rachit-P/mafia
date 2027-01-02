// Regressions for state that used to be implied rather than checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../public/engine.js';
import { runBots } from '../public/bots.js';

const seeded = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function game(n, { seed = 1, bots = 0 } = {}) {
  const c = { now: 1e6 };
  const list = Array.from({ length: n }, (_, i) => ({ id: i < n - bots ? 'p' + i : 'bot-' + i, name: 'P' + i }));
  const e = Engine.deal(list, { now: c.now, rng: seeded(seed), auto: bots > 0 });
  const run = (ms) => { for (let t = 0; t < ms; t += 500) { c.now += 500; e.tick(c.now); runBots(e, c.now); } };
  const until = (f) => { for (let i = 0; i < 5000 && !f(); i++) run(500); assert.ok(f(), 'stuck in ' + e.g.phase); };
  const put = (id, v) => e.input(id, { k: e.g.step, v }, c.now);
  const toDay = () => { until(() => e.g.role === 'mafia'); const v = e.alive('town')[0]; e.alive('mafia').forEach((m) => put(m, v)); until(() => e.g.phase === 'day'); };
  const toVote = (a, b) => { c.now += 2000; e.next(c.now); e.alive().forEach((id) => put(id, `${a},${b}`)); until(() => e.g.phase === 'vote'); };
  return { e, g: e.g, c, run, until, put, toDay, toVote };
}

test('a double tap on the narrator button moves one phase, not two', () => {
  const t = game(8); t.toDay(); t.c.now += 5000; t.e.tick(t.c.now);
  t.e.next(t.c.now); t.e.next(t.c.now + 150);
  assert.equal(t.g.phase, 'nominate');
});
test('a game that ends while paused is not left paused', () => {
  const t = game(8); t.toDay(); t.e.pause(true, t.c.now);
  for (const m of t.e.alive('mafia')) t.e.remove(m, t.c.now);
  assert.equal(t.g.phase, 'over'); assert.equal(t.e.publicView().paused, false);
  t.e.pause(true, t.c.now); assert.equal(t.e.publicView().paused, false);
});
test('pausing holds every timer, not just the phase clock', () => {
  const t = game(8, { bots: 6, seed: 3 }); t.until(() => t.g.phase === 'day'); t.run(1000);
  const left = () => [t.g.deadline, t.g.asideAt, ...Object.values(t.g.bots).filter((b) => b.step === t.g.step).map((b) => b.at)].map((x) => x - t.c.now);
  const before = left(); t.e.pause(true, t.c.now); t.run(60000); t.e.pause(false, t.c.now);
  assert.deepEqual(left(), before);
});
test('the host clock jumping backwards neither freezes nor stretches the phase', () => {
  const t = game(8); t.toDay(); const left = t.g.deadline - t.c.now;
  t.c.now -= 3600e3; t.e.tick(t.c.now); assert.equal(t.g.deadline - t.c.now, left);
});
test('fields that belong to one phase do not outlive it', () => {
  const t = game(8); t.toDay(); assert.equal(t.g.role, null);
  const [a, b] = t.e.alive('town'); t.toVote(a, b); assert.equal(t.g.speaker, null);
});
test('a phase change that is not in the table is refused', () => {
  const t = game(8); assert.throws(() => t.e.enter('vote', 1000, t.c.now, 'x'), /deal -> vote/);
});
test('a bot whose ballot is voided by someone leaving writes another', () => {
  for (let s = 0; s < 40; s++) {
    const t = game(9, { bots: 6, seed: s }); t.until(() => t.g.phase === 'nominate' || t.g.phase === 'over'); if (t.g.phase === 'over') continue;
    t.run(14500); if (t.g.phase !== 'nominate') continue;
    const named = t.e.alive().find((x) => !x.startsWith('bot') && Object.values(t.g.inputs).some((v) => v.split(',').includes(x)));
    if (!named) continue;
    t.e.remove(named, t.c.now); if (t.g.phase !== 'nominate') continue;
    t.run(1000); assert.deepEqual(t.e.alive().filter((x) => x.startsWith('bot') && !t.g.inputs[x]), []); return;
  }
  assert.fail('no case found');
});
test('input sent while paused counts once the game resumes', () => {
  const t = game(8); t.toDay(); const id = t.e.alive()[0], cell = { k: t.g.step, v: 'ready' };
  t.e.pause(true, t.c.now); assert.equal(t.e.input(id, cell, t.c.now), false);
  t.e.pause(false, t.c.now); assert.equal(t.e.input(id, cell, t.c.now), true);
});
test('400 games with random pauses, exits, clock jumps, reloads and stray taps never break the rules', () => {
  const seen = new Set();
  for (let s = 0; s < 400; s++) {
    const r = seeded(s + 7000), c = { now: 1e6 }, n = 5 + s % 12, humans = s % 6;
    const list = Array.from({ length: n }, (_, i) => ({ id: i < humans ? 'p' + i : 'bot-' + i, name: 'P' + i }));
    let e = Engine.deal(list, { now: c.now, rng: seeded(s), auto: true }), from = 'deal', i = 0;
    for (; i < 30000 && e.g.phase !== 'over'; i++) {
      c.now += 500; const x = r();
      if (x < 0.002) e.pause(true, c.now); else if (e.g.paused && x < 0.1) e.pause(false, c.now);
      else if (x < 0.004) c.now += (r() - 0.3) * 1e6;
      else if (x < 0.0045) e.remove(e.alive()[Math.floor(r() * e.alive().length)], c.now);
      else if (x < 0.01) e = new Engine(JSON.parse(JSON.stringify(e.g)), seeded(s + i));
      else if (x < 0.02) { e.next(c.now); e.next(c.now); }
      for (const id of e.actors()) if (id[0] === 'p' && r() < 0.05) { const a = e.alive(); e.input(id, { k: e.g.step, v: ['ready', a[0], `${a[0]},${a[1]}`, a[a.length - 1]][Math.floor(r() * 4)] }, c.now); }
      e.tick(c.now); runBots(e, c.now);
      const g = e.g, left = g.deadline - c.now;
      if (g.phase !== from) { seen.add(`${from}>${g.phase}`); from = g.phase; }
      assert.equal(g.role !== null, g.phase === 'night'); assert.equal(g.speaker !== null, g.phase === 'defence');
      if (g.phase !== 'over') assert.ok(left >= -500 && left <= 301000, `${g.phase} clock ${left}`);
      if (g.phase === 'defence' || g.phase === 'vote') assert.ok(g.trial.length === 2 && g.trial.every((t) => e.isAlive(t)));
      for (const id of Object.keys(g.inputs)) assert.ok(e.isAlive(id));
    }
    assert.equal(e.g.phase, 'over', `seed ${s} stuck in ${e.g.phase}`); assert.equal(e.g.paused, false);
    const bad = e.alive('mafia').length, good = e.alive().length - bad;
    assert.equal(e.g.winner, bad ? 'mafia' : 'town'); if (bad) assert.ok(bad >= good);
  }
  console.log('transitions seen:', [...seen].sort().join(' '));
});
test('reloading, paused or not, gives back exactly the time the host was away', () => {
  for (const paused of [false, true]) {
    const t = game(8); t.toDay(); if (paused) t.e.pause(true, t.c.now);
    const saved = JSON.stringify(t.g);                       // nothing changes after this, so nothing is saved
    t.run(40000); const left = t.g.deadline - t.c.now, seen = t.g.last;
    const now = t.c.now + 90000;                             // away for a minute and a half
    const e = Engine.resume(JSON.parse(saved), { seen, now, rng: seeded(1) });
    assert.equal(e.g.deadline - now, left, `paused ${paused}`);
  }
});
test('leaving and coming back does not show you everyone\'s cards', () => {
  const t = game(8); t.toDay();
  const [gone, killed] = t.e.alive('town');
  t.e.remove(gone, t.c.now);
  const v = t.e.privateView(gone);
  assert.equal(v.roles, undefined); assert.equal(v.cards, undefined); assert.equal(v.nights, undefined);
  t.g.dead[killed] = 'vote'; assert.ok(t.e.privateView(killed).roles);            // the properly dead still watch
});
