// Mafia rules engine. Pure state, no DOM and no network. It runs only in the narrator's browser.
// House rules follow the Founders Fund show: Jacks are mafia, the Ace is the angel, the King is the
// sheriff; two names go on trial by secret ballot; 15 seconds each; a public vote; the dead
// keep their cards to themselves.
export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 16;
export const mafiaCount = (n) => (n < 7 ? 1 : n < 11 ? 2 : n < 15 ? 3 : 4);

const S = 1000;
const T = { deal: 45 * S, night: 30 * S, nominate: 60 * S, defence: 15 * S, vote: 30 * S, verdict: 12 * S };
const NIGHT = ['mafia', 'angel', 'sheriff'];

const MURDERS = [
  '{n} was found in the basement, riddled with bullets.',
  '{n} was found in five separate shipping containers.',
  '{n} took a long walk off a short pier.',
  '{n} got into a self-driving car. It had other plans.',
  '{n} ordered the clams. Nobody at this table ordered the clams.',
  '{n} was discovered at the bottom of the data center cooling pond.',
  '{n} was last seen getting into the trunk of a very nice car.',
  'They found {n}\u2019s shoes by the bay. Just the shoes.',
];
const EXECUTIONS = [
  '{n} was strapped into cement boots and kicked into the town lake.',
  '{n} was dragged to the town square and given the electric chair.',
  '{n} was stoned by the neighbors, who brought folding chairs.',
  '{n} was drawn and quartered by the town.',
  '{n} was kicked into a vat of piranhas.',
  '{n} was fired out of the town cannon. It was not a short flight.',
];

export class Engine {
  constructor(state, rng = Math.random) { this.g = state; this.rng = rng; }

  static deal(players, { now, rng = Math.random, dayMs = 5 * 60 * S, step = 0 }) {
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) throw new Error(`Needs ${MIN_PLAYERS} to ${MAX_PLAYERS} players`);
    const e = new Engine({
      order: players.map((p) => p.id), names: {}, roles: {}, cards: {}, dead: {},
      step, rev: 0, phase: '', night: 0, dayMs, last: now, paused: false,
      inputs: {}, pick: {}, lastSaved: null, notes: [], nights: [], log: [], trial: [], winner: null, revote: false,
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
    e.enter('deal', T.deal, now, 'Take your card. Look at it, and keep it to yourself. Remember, you can lie about your role.');
    return e;
  }

  int(n) { return Math.floor(this.rng() * n); }
  any(a) { return a[this.int(a.length)]; }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = this.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  alive(role) { return this.g.order.filter((id) => !this.g.dead[id] && (!role || this.g.roles[id] === role)); }
  isAlive(id) { return this.g.roles[id] !== undefined && !this.g.dead[id]; }
  name(id) { return this.g.names[id]; }
  log(text) { this.g.log.push(text); }

  enter(phase, ms, now, say) {
    const g = this.g;
    Object.assign(g, { phase, deadline: ms ? now + ms : null, minEnd: now, inputs: {}, say });
    g.step++; g.rev++;
  }

  // ---------- who may act, and is this input legal ----------
  actors() {
    const g = this.g;
    switch (g.phase) {
      case 'night': return this.alive(g.role);
      case 'defence': return [g.trial[g.speaker]];
      case 'vote': return this.alive().filter((id) => !g.trial.includes(id));
      case 'deal': case 'day': case 'nominate': return this.alive();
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
    if (g.phase === 'day') return given.filter((v) => v === 'ready').length * 2 > who.length;
    if (g.phase === 'night' && g.role === 'mafia') return !!given[0] && given.every((v) => v === given[0]);
    return given.every(Boolean);                        // true when a dead angel or sheriff is called
  }

  tick(now) {
    const g = this.g;
    const gap = now - g.last;
    g.last = now;
    if (g.phase === 'over') return;
    // The narrator's device slept or reloaded: give everybody the lost time back.
    if ((g.paused || gap > 5 * S) && gap > 0) {
      if (g.deadline) g.deadline += gap;
      g.minEnd += gap;
      if (!g.paused) g.rev++;
    }
    if (g.paused) return;
    if ((g.deadline && now >= g.deadline) || (now >= g.minEnd && this.done())) this.advance(now);
  }

  // ---------- narrator controls ----------
  next(now) { if (this.g.phase !== 'over' && !this.g.paused) this.advance(now); }
  addTime(ms) { if (this.g.deadline) { this.g.deadline += ms; this.g.rev++; } }
  pause(on, now) { this.tick(now); this.g.paused = on; this.g.rev++; }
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
        return this.enter('nominate', T.nominate, now, 'I need two people on trial. Write two names on your card. Ballots are secret.');
      case 'nominate': return this.countBallots(now);
      case 'defence':
        if (g.speaker === 0) return this.defend(1, now);
        g.revote = false;
        return this.enter('vote', T.vote, now, `The trial is concluded. ${this.name(g.trial[0])} or ${this.name(g.trial[1])}? Votes are public.`);
      case 'vote': return this.countVotes(now);
    }
  }

  startNight(now) {
    const g = this.g;
    g.night++; g.pick = {}; g.trial = []; g.votes = null;
    this.callRole('mafia', now);
  }
  callRole(role, now) {
    const g = this.g;
    g.role = role;
    this.enter('night', T.night, now, {
      mafia: 'Everybody go to sleep. Will the mafia please wake up? Point out who you\u2019d like to kill.',
      angel: 'Mafia, go to sleep. Will the angel please wake up? Select somebody to save.',
      sheriff: 'Angel, go to sleep. Will the sheriff please wake up? Who would you like to know about?',
    }[role]);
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
    const text = dies ? this.any(MURDERS).replace('{n}', this.name(kill)) : 'It was a quiet night.';
    if (dies) g.dead[kill] = 'night';
    this.log(`Night ${g.night}: ${dies ? `${this.name(kill)} was murdered` : 'nobody died'}.`);
    if (this.checkWin(now, text)) return;
    this.enter('day', g.dayMs, now, `Everybody wake up. ${text} ${dies ? 'Who did it?' : ''}`.trim());
  }

  countBallots(now) {
    const g = this.g;
    const names = Object.values(g.inputs).flatMap((v) => v.split(','));
    g.trial = this.ranked(names).slice(0, 2);
    if (g.trial.length < 2) {
      g.trial = [];
      this.log(`Day ${g.night}: no ballots, no trial.`);
      return this.enter('verdict', T.verdict, now, 'Not one ballot. There will be no trial today.');
    }
    this.defend(0, now);
  }
  defend(i, now) {
    const g = this.g;
    g.speaker = i;
    const a = this.name(g.trial[0]), b = this.name(g.trial[1]);
    this.enter('defence', T.defence, now, i === 0
      ? `${a} and ${b} are on trial. ${a}, you have 15 seconds to defend yourself. No interruptions.`
      : `${b}, you\u2019re up. 15 seconds. No interruptions.`);
  }

  countVotes(now) {
    const g = this.g;
    const [a, b] = g.trial;
    const forIt = (t) => Object.keys(g.inputs).filter((v) => g.inputs[v] === t);
    const va = forIt(a), vb = forIt(b);
    const list = (t, v) => `${this.name(t)} ${v.length}${v.length ? ` (${v.map((x) => this.name(x)).join(', ')})` : ''}`;
    if (va.length === vb.length && !g.revote) {
      g.revote = true;
      this.log(`Day ${g.night}: tied vote. ${list(a, va)}; ${list(b, vb)}.`);
      return this.enter('vote', T.vote, now, 'It\u2019s a tie. We need votes. One more time.');
    }
    g.votes = { ...g.inputs };
    const out = va.length === vb.length ? null : va.length > vb.length ? a : b;
    this.log(`Day ${g.night}: ${out ? `${this.name(out)} was executed` : 'still tied, nobody was executed'}. ${list(a, va)}; ${list(b, vb)}.`);
    const text = out ? this.any(EXECUTIONS).replace('{n}', this.name(out)) : 'Still tied. The town can\u2019t make up its mind, and nobody hangs today.';
    if (out) g.dead[out] = 'vote';
    if (this.checkWin(now, text)) return;
    this.enter('verdict', T.verdict, now, text);
  }

  checkWin(now, text) {
    const bad = this.alive('mafia').length;
    const good = this.alive().length - bad;
    if (bad && bad < good) return false;
    this.g.winner = bad ? 'mafia' : 'town';
    this.enter('over', 0, now, `${text} ${bad ? 'The mafia win.' : 'The last of the mafia is gone. The town wins.'}`);
    return true;
  }

  // ---------- what each audience may see ----------
  publicView() {
    const g = this.g;
    const v = {
      step: g.step, phase: g.phase, night: g.night, say: g.say, deadline: g.deadline, paused: g.paused ? g.last : false,
      players: g.order.map((id) => ({ id, name: g.names[id], dead: g.dead[id] || null })),
      mafia: mafiaCount(g.order.length), log: g.log, trial: g.trial,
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
    if (g.dead[id]) Object.assign(v, this.secrets());   // the dead get to watch
    return v;
  }
}
