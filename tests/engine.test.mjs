import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine, mafiaCount } from '../public/engine.js';

// seeded rng (mulberry32)
const seeded = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const people = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Player' + i }));
function game(n, seed = 1) {
  const clock = { now: 1000 };
  const e = Engine.deal(people(n), { now: clock.now, rng: seeded(seed) });
  const run = (ms) => { for (let t = 0; t < ms; t += 500) { clock.now += 500; e.tick(clock.now); } };
  const put = (id, v) => e.input(id, { k: e.g.step, v }, clock.now);
  const until = (f) => { for (let i = 0; i < 5000 && !f(); i++) run(500); assert.ok(f(), 'never reached; stuck in ' + e.g.phase); };
  const night = ({ kill, save, check }) => {
    until(() => e.g.phase === 'night' && e.g.role === 'mafia');
    for (const m of e.alive('mafia')) put(m, kill);
    until(() => e.g.role === 'angel'); if (save) put(e.alive('angel')[0], save);
    until(() => e.g.role === 'sheriff'); if (check) put(e.alive('sheriff')[0], check);
    until(() => e.g.phase !== 'night');
  };
  const trial = (a, b, votesFor) => {
    run(1000); e.next(clock.now); assert.equal(e.g.phase, 'nominate');
    for (const id of e.alive()) put(id, `${a},${b}`);
    until(() => e.g.phase === 'vote');
    for (const id of e.actors()) put(id, votesFor);
  };
  return { e, g: e.g, clock, run, put, until, night, trial, of: (r) => e.alive(r) };
}

test('12 players get the deck from the show', () => {
  const { g } = game(12);
  const cards = Object.values(g.cards);
  assert.equal(cards.filter((c) => c === 'J').length, 3);
  assert.equal(cards.filter((c) => c === 'A').length, 1);
  assert.equal(cards.filter((c) => c === 'K').length, 1);
  for (let n = 5; n <= 16; n++) assert.ok(mafiaCount(n) * 2 < n);
  assert.throws(() => game(4)); assert.throws(() => game(17));
});

test('a kill lands, a save makes a quiet night', () => {
  const t = game(12);
  const [v1, v2] = t.of('town');
  t.night({ kill: v1, save: v2 });
  assert.equal(t.g.dead[v1], 'night'); assert.equal(t.g.phase, 'day');
  t.run(1000); t.e.next(t.clock.now); t.until(() => t.g.phase === 'night');
  t.night({ kill: v2, save: t.of('angel')[0] });
  assert.ok(t.g.dead[v2]);
  const t2 = game(12); const v = t2.of('town')[0];
  t2.night({ kill: v, save: v });
  assert.equal(t2.g.dead[v], undefined); assert.match(t2.g.say, /quiet night/);
});

test('the angel can save themself but nobody twice in a row', () => {
  const t = game(12); const angel = t.of('angel')[0]; const [a, b] = t.of('town');
  t.night({ kill: a, save: angel });
  assert.equal(t.g.lastSaved, angel);
  t.run(1000); t.e.next(t.clock.now); t.until(() => t.g.phase === 'night' && t.g.role === 'angel');
  assert.equal(t.put(angel, angel), false); assert.equal(t.put(angel, b), true);
});

test('the mafia must agree, cannot hit their own, and timeouts go to the most-picked', () => {
  const t = game(12); const [m1, m2, m3] = t.of('mafia'); const [a, b] = t.of('town');
  t.until(() => t.g.role === 'mafia');
  assert.equal(t.put(m1, m2), false); assert.equal(t.put(a, b), false);
  t.put(m1, a); t.put(m2, a); t.put(m3, b); t.run(10000);
  assert.equal(t.g.role, 'mafia', 'no agreement yet');
  t.run(21000); assert.equal(t.g.pick.mafia, a);
});

test('the sheriff learns the exact role, privately', () => {
  const t = game(12); const s = t.of('sheriff')[0], angel = t.of('angel')[0];
  t.night({ kill: t.of('town')[0], check: angel });
  assert.deepEqual(t.e.privateView(s).notes, [{ night: 1, id: angel, role: 'angel' }]);
});

test('a dead sheriff is still called for at least as long as a live minimum', () => {
  const t = game(12); const s = t.of('sheriff')[0];
  t.night({ kill: s }); t.run(1000); t.e.next(t.clock.now);
  t.until(() => t.g.phase === 'night' && t.g.role === 'sheriff');
  const from = t.clock.now; t.until(() => t.g.phase !== 'night');
  assert.ok(t.clock.now - from >= 7000 && t.clock.now - from <= 15500);
});

test('trial: accused do not vote, majority executes, role is not announced', () => {
  const t = game(12); const [a, b, c] = t.of('town'); const m = t.of('mafia')[0];
  t.night({ kill: a }); t.trial(m, b, m);
  t.run(500);
  assert.equal(t.g.dead[m], 'vote'); assert.equal(t.g.phase, 'verdict');
  assert.equal(t.g.votes[b], undefined); assert.ok(t.g.votes[c]);
  assert.equal(t.e.publicView().roles, undefined);
});

test('ballots stay secret; only who has handed one in is public', () => {
  const t = game(12); const [a, b, c] = t.of('town');
  t.night({ kill: a }); t.run(1000); t.e.next(t.clock.now); t.put(c, `${b},${c}`);
  assert.deepEqual(t.e.publicView().in, [c]); assert.equal(t.e.publicView().votes, undefined);
  assert.equal(t.put(b, `${b},${b}`), false); assert.equal(t.put(b, `${a},${b}`), false);
});

test('a tie is revoted once, then nobody dies', () => {
  const t = game(12); const [a, b, c] = t.of('town');
  t.night({ kill: a }); t.trial(b, c, 'nobody');
  t.run(31000); assert.equal(t.g.phase, 'vote'); assert.ok(t.g.revote);
  t.run(31000); assert.equal(t.g.phase, 'verdict'); assert.equal(t.e.alive().length, 11);
});

test('public and living private views never leak roles before the end', () => {
  const t = game(12); const victim = t.of('town')[0];
  const check = () => {
    if (t.g.phase === 'over') return;
    const pub = JSON.stringify(t.e.publicView());
    assert.ok(!/"roles"|"cards"|"nights"|"partners"|"picks"|"notes"/.test(pub), pub);
    for (const id of t.e.alive()) {
      const v = t.e.privateView(id);
      assert.equal(v.roles, undefined); assert.equal(v.nights, undefined);
      if (v.role !== 'mafia') assert.equal(v.partners, undefined);
      if (v.role === 'town') assert.equal(v.picks, undefined);
    }
  };
  check(); t.until(() => t.g.role === 'mafia'); t.put(t.of('mafia')[0], victim); check();
  t.night({ kill: victim }); check();
  assert.ok(t.e.privateView(victim).roles, 'the dead see everything');
});

test('stale inputs are ignored and a long sleep does not eat the clock', () => {
  const t = game(5); const old = t.g.step;
  t.until(() => t.g.phase === 'night');
  const m = t.of('mafia')[0];
  assert.equal(t.e.input(m, { k: old, v: t.of('town')[0] }, t.clock.now), false);
  t.night({ kill: t.of('town')[0] });
  const left = t.g.deadline - t.clock.now;
  t.clock.now += 600000; t.e.tick(t.clock.now);
  assert.equal(t.g.phase, 'day'); assert.equal(t.g.deadline - t.clock.now, left);
  t.e.pause(true, t.clock.now); t.run(20000); assert.equal(t.g.deadline - t.clock.now, left);
  t.e.pause(false, t.clock.now); t.run(1000); assert.equal(t.g.deadline - t.clock.now, left - 1000);
});

test('a player quitting mid-trial sends everyone to sleep, and can end the game', () => {
  const t = game(12); const [a, b, c] = t.of('town');
  t.night({ kill: a }); t.trial(b, c, 'x'); t.e.remove(b, t.clock.now);
  assert.equal(t.g.phase, 'night');
  for (const m of t.of('mafia')) t.e.remove(m, t.clock.now);
  assert.equal(t.g.winner, 'town'); assert.ok(t.e.publicView().roles);
});

test('300 random games of every size all finish with a correct winner', () => {
  const wins = { mafia: 0, town: 0 };
  for (let s = 0; s < 300; s++) {
    const t = game(5 + s % 12, s); const r = seeded(s + 999);
    for (let i = 0; i < 20000 && t.g.phase !== 'over'; i++) {
      const live = t.e.alive(); const any = () => live[Math.floor(r() * live.length)];
      const first = any();
      for (const id of t.e.actors()) {
        if (r() < 0.03) continue; // some people never answer
        const v = { deal: 'ready', day: 'ready', defence: 'ready', night: first, vote: t.g.trial[Math.floor(r() * 2)], nominate: `${any()},${any()}` }[t.g.phase];
        t.put(id, v);
      }
      t.run(4000);
    }
    const bad = t.of('mafia').length, good = t.e.alive().length - bad;
    assert.equal(t.g.winner, bad === 0 ? 'town' : 'mafia'); if (bad) assert.ok(bad >= good);
    wins[t.g.winner]++;
    assert.doesNotMatch(JSON.stringify(t.g.log) + t.g.say, /\{\w\}/);
    Engine.prototype.publicView.call(new Engine(JSON.parse(JSON.stringify(t.g)))); // survives a save
  }
  assert.ok(wins.mafia > 20 && wins.town > 5, JSON.stringify(wins));
});
