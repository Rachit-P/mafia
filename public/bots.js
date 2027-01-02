// The bots. Each one decides from publicView() and its own privateView(), the same two things a
// person in that seat can see, plus its own memory. It never reads the engine's hidden state.
import { BOT, isBot } from './lines.js';

const S = 1000;
const SPEAKERS = 5;                          // roughly how many bots pipe up each day

export function runBots(e, now) {
  const g = e.g;
  if (g.paused || g.phase === 'over') return;
  const step = g.step;
  for (const id of g.order) {
    if (!isBot(id) || g.dead[id]) continue;
    new Brain(e, id, now).act();
    if (g.step !== step) return;
  }
}

class Brain {
  constructor(e, id, now) {
    this.e = e; this.id = id; this.now = now;
    this.pub = e.publicView(); this.priv = e.privateView(id);
    this.mem = e.g.bots[id] || (e.g.bots[id] = { step: 0, at: 0, sus: {}, heard: 0, claimed: {} });
    this.living = this.pub.players.filter((p) => !p.dead).map((p) => p.id);
    this.others = this.living.filter((x) => x !== id);
  }
  any(a) { return this.e.any(a); }
  chance(x) { return this.e.rng() < x; }
  send(v) { this.e.input(this.id, { k: this.pub.step, v }, this.now); }
  say(key, about, tag) { this.e.speak(this.id, this.any(BOT[key]), { a: about }, tag); }

  // ---------- opinions ----------
  partner(x) { return (this.priv.partners || []).includes(x); }
  sus(x) {
    if (this.partner(x)) return -9;
    const note = (this.priv.notes || []).find((n) => n.id === x);
    if (note) return note.role === 'mafia' ? 20 : -5;
    if (this.mem.sus[x] === undefined) this.mem.sus[x] = this.e.rng();
    return this.mem.sus[x];
  }
  nudge(x, by) { if (x && x !== this.id) { this.sus(x); this.mem.sus[x] = (this.mem.sus[x] || 0) + by; } }
  suspects() { return this.others.slice().sort((a, b) => this.sus(b) - this.sus(a)); }
  foundMafia() { const n = (this.priv.notes || []).find((x) => x.role === 'mafia' && this.living.includes(x.id)); return n && n.id; }
  listen() {
    for (const t of this.pub.talk) {
      if (t.i <= this.mem.heard) continue;
      this.mem.heard = t.i;
      if (!t.tag || t.from === this.id || this.sus(t.from) > 3) continue;   // nobody listens to a suspect
      if (t.tag.claim) {
        this.mem.claimed[t.tag.claim] ? this.nudge(t.from, 1.5) : this.mem.claimed[t.tag.claim] = t.from;
      }
      if (t.tag.accuse === this.id) this.nudge(t.from, t.tag.claim ? 4 : 0.7);
      else if (t.tag.accuse) this.nudge(t.tag.accuse, t.tag.claim ? 3 : 0.4);
    }
  }

  // ---------- timing ----------
  act() {
    const { mem, pub } = this;
    this.listen();
    if (mem.step !== pub.step) {
      mem.step = pub.step; mem.done = false;
      const [lo, hi] = { deal: [1, 3], night: [2, 7], day: [3, 30], nominate: [4, 14], defence: [3, 6], vote: [3, 11] }[pub.phase] || [1, 2];
      mem.at = this.now + (lo + this.e.rng() * (hi - lo)) * S;
      const bots = this.living.filter(isBot).length;
      if (pub.phase === 'day') mem.talks = !!this.foundMafia() || this.chance(SPEAKERS / bots);
      if (pub.phase === 'verdict') for (const [who, whom] of Object.entries(pub.votes)) if (whom === this.id) this.nudge(who, 1);
    }
    if (pub.phase === 'day') this.answer();
    if (this.now < mem.at) return;
    if (pub.phase === 'night') return this.night();        // may change its mind to match its partners
    // For anything with a recorded answer, the table is the truth: a voided ballot is written again.
    const given = pub.phase === 'vote' ? pub.votes[this.id] : pub.phase !== 'day' && (pub.in || []).includes(this.id);
    if (given || mem.done) return;
    mem.done = pub.phase === 'day';
    if (pub.phase === 'deal') this.send('ready');
    if (pub.phase === 'day' && mem.talks) this.openUp();
    if (pub.phase === 'nominate') this.send(this.suspects().slice(0, 2).join(','));
    if (pub.phase === 'vote' && !pub.trial.includes(this.id)) this.send(pub.trial.slice().sort((a, b) => this.sus(b) - this.sus(a))[0]);
    if (pub.phase === 'defence' && pub.trial[pub.speaker] === this.id) { 
      if (mem.spoke === pub.step) return this.send('ready');
      this.defend();
      mem.spoke = pub.step; mem.at = this.now + 4 * S;
    }
  }

  // ---------- night ----------
  night() {
    const { priv, pub, mem } = this;
    if (pub.role !== priv.role || !priv.picks) return;
    if (priv.role === 'mafia') {
      const friends = priv.partners.filter((x) => this.living.includes(x));
      const human = friends.filter((x) => !isBot(x));
      const lead = [...human, ...friends].map((x) => priv.picks[x]).find(Boolean);
      // People lead. Wait for them until the clock is nearly out.
      if (!lead && human.length && pub.deadline - this.now > 8 * S) return;
      if (!human.length && priv.picks[this.id]) return;
      const marks = this.others.filter((x) => !this.partner(x));
      const claimer = [mem.claimed.sheriff, mem.claimed.angel].find((x) => marks.includes(x));
      const pick = lead || priv.picks[this.id] || (claimer && this.chance(0.7) ? claimer : this.any(marks));
      if (pick !== priv.picks[this.id]) this.send(pick);
    } else if (!priv.picks[this.id]) {
      if (priv.role === 'angel') {
        const can = this.living.filter((x) => x !== priv.lastSaved);
        const vip = mem.claimed.sheriff;
        this.send(can.includes(vip) ? vip : can.includes(this.id) && this.chance(0.35) ? this.id : this.any(can));
      } else {
        const known = priv.notes.map((n) => n.id);
        this.send(this.suspects().find((x) => !known.includes(x)) || this.any(this.others));
      }
    }
  }

  // ---------- talking ----------
  accuse(key = 'suspect') { const a = this.suspects()[0]; this.say(key, a, { accuse: a }); }
  reveal() {
    const a = this.foundMafia();
    if (a) this.say('sheriffFound', a, { claim: 'sheriff', accuse: a });
    return !!a;
  }
  openUp() {
    if (this.reveal()) return;
    if (this.priv.role === 'mafia' && this.pub.night > 1 && !this.mem.claimed.sheriff && this.chance(0.06)) {
      const a = this.suspects()[0];
      return this.say('sheriffFound', a, { claim: 'sheriff', accuse: a });       // a bluff
    }
    this.chance(0.6) ? this.accuse() : this.say('chatter');
  }
  defend() {
    if (this.reveal()) return;
    const role = this.priv.role;
    const claim = role === 'sheriff' || role === 'angel' ? role : role === 'mafia' && this.chance(0.3) ? this.any(['angel', 'sheriff']) : null;
    if (claim) return this.say(claim, null, { claim });
    this.say('defence', this.pub.trial.find((x) => x !== this.id));
  }
  answer() {
    const mine = this.e.takeQuestion(this.id, this.now);
    if (!mine) return;
    const { from, q, about } = mine;
    const top = this.suspects()[0];
    switch (q) {
      case 'role': return this.reveal() || this.say('town');
      case 'innocent': return this.say('innocent');
      case 'suspect': return this.reveal() || (this.sus(top) > 0.5 ? this.accuse() : this.say('unsure'));
      case 'night': return this.say('night', this.any(this.others));
      case 'trust': return this.say(this.sus(from) > 0.8 ? 'trustNo' : 'trustYes');
      case 'about': { const s = this.partner(about) ? 0.5 : this.sus(about); return this.say(s > 0.9 ? 'aboutBad' : s > 0.3 ? 'aboutMeh' : 'aboutGood', about, s > 0.9 ? { accuse: about } : undefined); }
      case 'push': {                                    // the one question that can sway a bot
        if (this.sus(from) < 2) this.nudge(about, 0.7);
        const s = this.partner(about) ? 0.2 : this.sus(about);
        return this.say(s > 1.2 ? 'pushYes' : s > 0.6 ? 'pushMaybe' : 'pushNo', about, s > 1.2 ? { accuse: about } : undefined);
      }
    }
  }
}
