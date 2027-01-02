// Mafia rules engine. Pure state, no DOM and no network. It runs only in the narrator's browser.
// House rules follow the Founders Fund show: Jacks are mafia, the Ace is the angel, the King is the
// sheriff; two names go on trial by secret ballot; 15 seconds each; a public vote; the dead
// keep their cards to themselves.
import { NARRATOR, QUESTIONS, fill, isBot } from './lines.js';

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 16;
export const mafiaCount = (n) => (n < 7 ? 1 : n < 11 ? 2 : n < 15 ? 3 : 4);

const S = 1000;
export const T = { deal: 45 * S, night: 30 * S, nominate: 60 * S, defence: 15 * S, vote: 30 * S, verdict: 12 * S };
export const MAX_QUESTIONS = 6;                     // per person per day
const NIGHT = ['mafia', 'angel', 'sheriff'];

// Every legal phase change. Anything else is a bug and throws instead of limping on.
// A trial goes straight to night when a defendant leaves town.
const NEXT = {
  '': ['deal'],
  deal: ['night', 'over'],
  night: ['night', 'day', 'over'],           // mafia, angel, sheriff, then morning
  day: ['nominate', 'over'],
  nominate: ['defence', 'verdict', 'over'],
  defence: ['defence', 'vote', 'night', 'over'],
  vote: ['vote', 'verdict', 'night', 'over'],
  verdict: ['night', 'over'],
  over: [],
};

export class Engine {
  constructor(state, rng = Math.random) { this.g = state; this.rng = rng; }

  static deal(players, { now, rng = Math.random, dayMs = 5 * 60 * S, step = 0, auto = false }) {
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) throw new Error(`Needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players`);
    const e = new Engine({
      order: players.map((p) => p.id), names: {}, roles: {}, cards: {}, dead: {},
      step, rev: 0, phase: '', night: 0, dayMs, last: now, paused: false,
      inputs: {}, pick: {}, lastSaved: null, notes: [], nights: [], log: [], trial: [], winner: null, revote: false,
      auto, told: {}, talk: [], talkN: 0, asks: [], asked: {}, lastAsk: {}, bots: {},
    }, rng);
    const g = e.g;
    for (const p of players) g.names[p.id] = p.name;
    const m = mafiaCount(players.length);
    const deck = players.map((_, i) => (i < m ? 'mafia' : i === m ? 'angel' : i === m + 1 ? 'sheriff' : 'town'));
    e.shuffle(deck);
    g.order.forEach((id, i) => {
      g.roles[id] = deck[i];
      g.cards[id] = { mafia: 'J', angel: 'A', sheriff: 'K', town: String(2 + e.int(9)) }[deck[i]];
    });
    e.enter('deal', T.deal, now, e.tell('deal'));
    return e;
  }

  // Pick a saved game back up. `seen` is the last moment the host's device knows it was running, which
  // is later than the save. While paused the saved pair of clock and deadline is already exact.
  static resume(state, { seen = 0, now, rng = Math.random }) {
    const e = new Engine(state, rng);
    if (!state.paused && seen > state.last) state.last = seen;
    e.tick(now);
    return e;
  }

  int(n) { return Math.floor(this.rng() * n); }
  any(a) { return a[this.int(a.length)]; }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = this.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  alive(role) { return this.g.order.filter((id) => !this.g.dead[id] && (!role || this.g.roles[id] === role)); }
  isAlive(id) { return Object.hasOwn(this.g.roles, id) && !this.g.dead[id]; }
  name(id) { return this.g.names[id]; }
  humans() { return this.alive().filter((id) => !isBot(id)); }
  // A narrator line with names filled in. Each pool is used up before anything repeats.
  tell(key, names = {}) {
    const pool = NARRATOR[key], g = this.g;
    let told = g.told[key] || [];
    if (told.length >= pool.length) told = told.slice(-1).filter(() => pool.length > 1);
    const i = this.any(pool.map((_, n) => n).filter((n) => !told.includes(n)));
    g.told[key] = [...told, i];
    const n = {};
    for (const k of Object.keys(names)) n[k] = this.name(names[k]);
    const extras = this.shuffle(this.alive().filter((id) => !Object.values(names).includes(id)));
    for (const k of ['a', 'b']) if (!n[k]) n[k] = extras.length ? this.name(extras.pop()) : 'somebody';
    return fill(pool[i], n);
  }

  // ---------- table talk: bots answer, people ask from a fixed list ----------
  speak(from, text, names = {}, tag, to) {
    const g = this.g, n = {};
    for (const k of Object.keys(names)) if (names[k]) n[k] = this.name(names[k]);
    g.talk.push({ i: ++g.talkN, from, text: fill(text, n), ...(tag ? { tag } : {}), ...(to ? { to } : {}) });
    g.talk = g.talk.slice(-60);
    g.rev++;
  }
  // v is "ask|bot|question|about|nonce"
  ask(id, v, now) {
    const g = this.g;
    const [, bot, q, about] = v.split('|');
    if (g.lastAsk[id] === v || !this.isAlive(id) || isBot(id) || (g.asked[id] || 0) >= MAX_QUESTIONS) return false;
    if (!isBot(bot) || !this.isAlive(bot) || !Object.hasOwn(QUESTIONS, q)) return false;
    if (QUESTIONS[q].about && (!this.isAlive(about) || about === bot)) return false;
    g.lastAsk[id] = v; g.asked[id] = (g.asked[id] || 0) + 1;
    this.speak(id, QUESTIONS[q].text, { a: QUESTIONS[q].about && about }, null, bot);
    g.asks.push({ bot, from: id, q, about, at: now + (1 + this.rng() * 1.5) * S });
    return true;
  }
  takeQuestion(bot, now) {
    const i = this.g.asks.findIndex((x) => x.bot === bot && x.at <= now);
    return i < 0 ? null : this.g.asks.splice(i, 1)[0];
  }

  log(text) { this.g.log.push(text); }

  // The only way to change phase. `own` holds the fields that exist only within that phase.
  enter(phase, ms, now, say, own = {}) {
    const g = this.g;
    if (!NEXT[g.phase].includes(phase)) throw new Error(`Illegal phase change: ${g.phase} -> ${phase}`);
    Object.assign(g, { role: null, speaker: null, revote: false, asideAt: null }, own,
      { phase, entered: now, deadline: ms ? now + ms : null, minEnd: now, inputs: {}, say });
    if (phase === 'over') g.paused = false;
    g.step++; g.rev++;
  }

  // ---------- who may act, and is this input legal ----------
  actors() {
    const g = this.g;
    switch (g.phase) {
      case 'night': return this.alive(g.role);
      case 'defence': return [g.trial[g.speaker]];
      case 'vote': return this.alive().filter((id) => !g.trial.includes(id));
      case 'day': return this.humans();             // bots never cut a discussion short
      case 'deal': case 'nominate': return this.alive();
      default: return [];
    }
  }
  legal(id, v) {
    const g = this.g;
    switch (g.phase) {
      case 'deal': case 'defence': return v === 'ready';
      case 'day': return v === 'ready' || v === 'wait';
      case 'night':
        if (!this.isAlive(v)) return false;
        if (g.role === 'mafia') return g.roles[v] !== 'mafia';
        if (g.role === 'angel') return v !== g.lastSaved;
        return v !== id;
      case 'nominate': {
        const two = v.split(',');
        return two.length === 2 && two[0] !== two[1] && two.every((x) => this.isAlive(x));
      }
      case 'vote': return g.trial.includes(v);
      default: return false;
    }
  }

  // A player's input cell: { k: step it answers, v: choice }. Stale or illegal input is ignored.
  input(id, cell, now) {
    const g = this.g;
    if (g.paused || !cell || cell.k !== g.step || typeof cell.v !== 'string') return false;
    if (g.phase === 'day' && cell.v.startsWith('ask|')) return this.ask(id, cell.v, now);
    if (!this.actors().includes(id) || g.inputs[id] === cell.v || !this.legal(id, cell.v)) return false;
    const final = g.phase === 'nominate' || (g.phase === 'night' && g.role !== 'mafia');
    if (final && g.inputs[id]) return false;
    g.inputs[id] = cell.v;
    if (g.phase === 'night' && g.role === 'sheriff') {
      g.notes.push({ night: g.night, id: cell.v, role: g.roles[cell.v] });
      g.minEnd = Math.max(g.minEnd, now + 5 * S);       // time to read the answer
    }
    g.rev++;
    return true;
  }

  done() {
    const g = this.g;
    const who = this.actors();
    const given = who.map((id) => g.inputs[id]);
    if (g.phase === 'verdict') return false;
    if (g.phase === 'day') return !who.length || given.filter((v) => v === 'ready').length * 2 > who.length;
    if (g.phase === 'night' && g.role === 'mafia') return !!given[0] && given.every((v) => v === given[0]);
    return given.every(Boolean);                        // true when a dead angel or sheriff is called
  }

  tick(now) {
    const g = this.g;
    const gap = now - g.last;
    g.last = now;
    if (g.phase === 'over') return;
    // Paused, or the host's device slept, reloaded or had its clock changed: nobody loses or gains time.
    if (g.paused || Math.abs(gap) > 5 * S) {
      this.shift(gap);
      if (!g.paused) g.rev++;
    }
    if (g.paused) return;
    if (g.auto && g.phase === 'day' && now >= g.asideAt && g.deadline - now > 10 * S) {
      g.asideAt = now + (40 + this.rng() * 30) * S;
      this.speak('narrator', this.tell('aside'));
    }
    if ((g.deadline && now >= g.deadline) || (now >= g.minEnd && this.done())) this.advance(now);
  }

  // Every stored time moves together.
  shift(by) {
    const g = this.g;
    for (const k of ['deadline', 'minEnd', 'entered', 'asideAt']) if (g[k]) g[k] += by;
    for (const x of [...g.asks, ...Object.values(g.bots)]) x.at += by;
  }

  // ---------- narrator controls ----------
  // A second tap within a second was meant for the phase that just ended.
  next(now) { if (this.g.phase !== 'over' && !this.g.paused && now - this.g.entered >= S) this.advance(now); }
  addTime(ms) { if (this.g.deadline) { this.g.deadline += ms; this.g.rev++; } }
  pause(on, now) {
    this.tick(now);
    if (this.g.phase === 'over') return;
    this.g.paused = on;
    this.g.rev++;
  }
  remove(id, now) {
    const g = this.g;
    if (!this.isAlive(id) || g.phase === 'over') return;
    g.dead[id] = 'left';
    delete g.inputs[id];
    for (const k of Object.keys(g.inputs)) if (g.inputs[k].split(',').includes(id)) delete g.inputs[k];
    this.log(`${this.name(id)} left town.`);
    g.rev++;
    if (this.checkWin(now, `${this.name(id)} left town.`)) return;
    if (g.trial.includes(id) && (g.phase === 'defence' || g.phase === 'vote')) this.startNight(now);
  }

  // ---------- phase changes ----------
  advance(now) {
    const g = this.g;
    switch (g.phase) {
      case 'deal': case 'verdict': return this.startNight(now);
      case 'night': {
        g.pick[g.role] = this.nightChoice();
        const i = NIGHT.indexOf(g.role) + 1;
        return i < 3 ? this.callRole(NIGHT[i], now) : this.dawn(now);
      }
      case 'day':
        return this.enter('nominate', T.nominate, now, this.tell('nominate'));
      case 'nominate': return this.countBallots(now);
      case 'defence':
        if (g.speaker === 0) return this.defend(1, now);
        return this.enter('vote', T.vote, now, this.tell('vote', { a: g.trial[0], b: g.trial[1] }));
      case 'vote': return this.countVotes(now);
    }
  }

  startNight(now) {
    const g = this.g;
    g.night++; g.pick = {}; g.talk = []; g.asks = []; g.asked = {}; g.trial = []; g.votes = null;
    this.callRole('mafia', now);
  }
  callRole(role, now) {
    const g = this.g;
    this.enter('night', T.night, now, this.tell(role), { role });
    // A dead angel or sheriff is still called, for a believable while, so silence gives nothing away.
    g.minEnd = now + (role === 'mafia' ? 4 * S : (7 + this.rng() * 8) * S);
  }
  nightChoice() {
    const votes = this.actors().map((id) => this.g.inputs[id]).filter(Boolean);
    return this.ranked(votes)[0] || null;
  }
  // Most-named first; ties are drawn by lot.
  ranked(list) {
    const n = {};
    for (const v of list) n[v] = (n[v] || 0) + 1;
    return this.shuffle(Object.keys(n)).sort((a, b) => n[b] - n[a]);
  }

  dawn(now) {
    const g = this.g;
    const { mafia: kill = null, angel: save = null, sheriff: check = null } = g.pick;
    g.nights.push({ kill, save, check });
    g.lastSaved = save;
    const dies = kill && kill !== save && this.isAlive(kill);
    if (dies) g.dead[kill] = 'night';
    const text = dies ? this.tell('murder', { n: kill }) : this.tell('quiet');
    this.log(`Night ${g.night}: ${dies ? `${this.name(kill)} was murdered` : 'nobody died'}.`);
    if (this.checkWin(now, text)) return;
    this.enter('day', g.dayMs, now, text, { asideAt: now + (15 + this.rng() * 15) * S });
    if (!this.humans().length) g.minEnd = now + 35 * S;  // only bots left: long enough to watch
  }

  countBallots(now) {
    const g = this.g;
    const names = Object.values(g.inputs).flatMap((v) => v.split(','));
    g.trial = this.ranked(names).slice(0, 2);
    if (g.trial.length < 2) {
      g.trial = [];
      this.log(`Day ${g.night}: no ballots, no trial.`);
      return this.enter('verdict', T.verdict, now, this.tell('noballots'));
    }
    this.defend(0, now);
  }
  defend(i, now) {
    const g = this.g;
    this.enter('defence', T.defence, now, this.tell(i ? 'defence2' : 'defence1', { a: g.trial[0], b: g.trial[1] }), { speaker: i });
  }

  countVotes(now) {
    const g = this.g;
    const [a, b] = g.trial;
    const forIt = (t) => Object.keys(g.inputs).filter((v) => g.inputs[v] === t);
    const va = forIt(a), vb = forIt(b);
    const list = (t, v) => `${this.name(t)} ${v.length}${v.length ? ` (${v.map((x) => this.name(x)).join(', ')})` : ''}`;
    if (va.length === vb.length && !g.revote) {
      this.log(`Day ${g.night}: tied vote. ${list(a, va)}; ${list(b, vb)}.`);
      return this.enter('vote', T.vote, now, this.tell('tie', { a, b }), { revote: true });
    }
    g.votes = { ...g.inputs };
    const out = va.length === vb.length ? null : va.length > vb.length ? a : b;
    this.log(`Day ${g.night}: ${out ? `${this.name(out)} was executed` : 'still tied, nobody was executed'}. ${list(a, va)}; ${list(b, vb)}.`);
    if (out) g.dead[out] = 'vote';
    const text = out ? this.tell('execution', { n: out }) : this.tell('stilltied', { a, b });
    if (this.checkWin(now, text)) return;
    this.enter('verdict', T.verdict, now, text);
  }

  checkWin(now, text) {
    const bad = this.alive('mafia').length;
    const good = this.alive().length - bad;
    if (bad && bad < good) return false;
    this.g.winner = bad ? 'mafia' : 'town';
    this.enter('over', 0, now, `${text} ${this.tell(bad ? 'mafiaWin' : 'townWin')}`);
    return true;
  }

  // ---------- what each audience may see ----------
  publicView() {
    const g = this.g;
    const v = {
      step: g.step, phase: g.phase, night: g.night, say: g.say, deadline: g.deadline, paused: g.paused ? g.last : false,
      players: g.order.map((id) => ({ id, name: g.names[id], dead: g.dead[id] || null })),
      mafia: mafiaCount(g.order.length), log: g.log, trial: g.trial, talk: g.talk, auto: g.auto,
    };
    if (g.phase === 'night') v.role = g.role;
    if (g.phase === 'defence') v.speaker = g.speaker;
    if (g.phase === 'deal' || g.phase === 'nominate') v.in = Object.keys(g.inputs);
    if (g.phase === 'day') v.in = Object.keys(g.inputs).filter((id) => g.inputs[id] === 'ready');
    if (g.phase === 'vote') v.votes = g.inputs;
    if (g.phase === 'verdict' || g.phase === 'over') v.votes = g.votes || {};
    if (g.phase === 'over') Object.assign(v, { winner: g.winner, ...this.secrets() });
    return v;
  }
  secrets() { return { roles: this.g.roles, cards: this.g.cards, nights: this.g.nights }; }
  privateView(id) {
    const g = this.g;
    const role = g.roles[id];
    const v = { step: g.step, role, card: g.cards[id] };
    if (role === 'mafia') v.partners = g.order.filter((x) => x !== id && g.roles[x] === 'mafia');
    if (role === 'angel') v.lastSaved = g.lastSaved;
    if (role === 'sheriff') v.notes = g.notes;
    if (g.phase === 'night' && g.role === role && !g.dead[id]) v.picks = role === 'mafia' ? g.inputs : { [id]: g.inputs[id] || null };
    else if (g.inputs[id]) v.mine = g.inputs[id];
    // The dead get to watch. Someone who left does not, or leaving and rejoining would show every card.
    if (g.dead[id] && g.dead[id] !== 'left') Object.assign(v, this.secrets());
    return v;
  }
}
