// Everything the narrator and the bots can say. {n}, {a} and {b} become player names.
// Narrator colour must never hint at anyone's role: {a} and {b} are drawn at random from the living.
export const NARRATOR = {
  deal: [
    'Take your card. Look at it, and keep it to yourself. Remember, you can lie about your role.',
    'One card each. Don\u2019t show it to {a}, and especially don\u2019t show it to {b}. Lying is allowed. It\u2019s encouraged.',
    'Cards are out. Look at yours, then fix your face. {a}, that includes you.',
  ],
  mafia: [
    'Everybody go to sleep. Will the mafia please wake up? Point out who you\u2019d like to kill.',
    'Lights out in town. {a} checks the lock twice. Mafia, wake up and choose somebody to kill.',
    'The bar closes, and {a} walks home a little faster than usual. Mafia, wake up. Who dies tonight?',
    'Everybody go to sleep. Yes, {a}, you too. Mafia, wake up and pick your target.',
  ],
  angel: [
    'Mafia, go to sleep. Will the angel please wake up? Select somebody to save.',
    'Mafia, close your eyes. Angel, wake up. Somebody out there needs you. Who will you save?',
    'The mafia slip away. Angel, wake up and choose one person to watch over tonight.',
  ],
  sheriff: [
    'Angel, go to sleep. Will the sheriff please wake up? Who would you like to know about?',
    'Angel, rest your wings. Sheriff, wake up. Whose file do you want to open?',
    'The angel is gone. Sheriff, wake up, pour a coffee, and pick somebody to look into.',
  ],
  murder: [
    'Everybody wake up. {n} was found in the basement, riddled with bullets. Who did it?',
    'Everybody wake up. Except {n}, who was found in five separate shipping containers. Who did it?',
    'Good morning. {n} took a long walk off a short pier. {a} says it was windy. Was it?',
    'Everybody wake up. {n} got into a self-driving car last night. It had other plans. Who sent it?',
    'Good morning. {n} ordered the clams. Nobody at this table ordered the clams. Who did it?',
    'Everybody wake up. {n} is at the bottom of the data center cooling pond. {a} and {b}, where were you?',
    'Good morning. {n} was last seen getting into the trunk of a very nice car. Who was driving?',
    'They found {n}\u2019s shoes by the bay. Just the shoes. {a}, you\u2019ve gone quiet. Who did it?',
    'Everybody wake up. {n} didn\u2019t. {a} brought flowers suspiciously fast. Who did it?',
    'Good morning. {n} owed somebody money, and somebody collected. Who did it?',
  ],
  quiet: [
    'Everybody wake up. It was a quiet night. Nobody died.',
    'Good morning. Count yourselves. All here? {a} looks surprised. Nobody died last night.',
    'Everybody wake up. Shots were fired and nobody was hit. It was a quiet night, and {a} is taking credit.',
  ],
  nominate: [
    'I need two people on trial. Write two names on your card. Ballots are secret.',
    'Enough talk. {a}, put the cookie down. Everybody write two names. Ballots are secret.',
    'Time to name names. Two each, and nobody sees your card but me.',
  ],
  defence1: [
    '{a} and {b} are on trial. {a}, you have 15 seconds to defend yourself. No interruptions.',
    'The town has chosen {a} and {b}. {a}, you\u2019re first. 15 seconds, and make them count.',
  ],
  defence2: [
    '{b}, you\u2019re up. 15 seconds. No interruptions.',
    'Thank you, {a}. That was certainly words. {b}, your turn. 15 seconds.',
  ],
  vote: [
    'The trial is concluded. {a} or {b}? Votes are public.',
    'You\u2019ve heard them both. Who dies, {a} or {b}? Votes are public, so own it.',
  ],
  tie: ['It\u2019s a tie. We need votes. One more time.', 'Dead even. {a} and {b} are both sweating. Vote again.'],
  stilltied: ['Still tied. The town can\u2019t make up its mind, and nobody hangs today.', 'Tied again. {a} and {b} both walk. Somebody is delighted.'],
  noballots: ['Not one ballot. There will be no trial today.'],
  execution: [
    '{n} was strapped into cement boots and kicked into the town lake.',
    '{n} was dragged to the town square and given the electric chair.',
    '{n} was stoned by the neighbors. {a} brought a folding chair.',
    '{n} was drawn and quartered by the town.',
    '{n} was kicked into a vat of piranhas. {a} had them on standby.',
    '{n} was fired out of the town cannon. It was not a short flight.',
    '{n} was walked to the edge of town and a little past it.',
    '{n} asked for a last meal. The town was not taking orders.',
  ],
  mafiaWin: ['The mafia win.', 'The town belongs to the mafia now. The mafia win.'],
  townWin: ['The last of the mafia is gone. The town wins.', 'That was the last of them. Sleep well. The town wins.'],
  // dropped into the day by the automatic narrator
  aside: [
    '{a} and {b} just exchanged a look. I\u2019m only the narrator, but I saw it.',
    'For the record, {a} has been smiling this whole time.',
    'Has anybody asked {a} anything yet? No? Carry on.',
    '{a}, blink twice if you\u2019re all right.',
    'A dog barks. {b} jumps. {a} writes that down.',
    '{a} would like it known that {b} hogged the bread basket.',
    'I\u2019ve seen this town before. It didn\u2019t end well for {a}.',
    'Clock\u2019s ticking. {a}, {b}, any final theories?',
    '{b} keeps checking the door. Probably nothing.',
    'Somebody at this table is lying. {a}, don\u2019t look at me like that.',
  ],
};

// ---------- what people may ask a bot; "about" questions name a second player ----------
export const QUESTIONS = {
  role: { text: 'What\u2019s your role?' },
  innocent: { text: 'Are you mafia?' },
  suspect: { text: 'Who do you suspect?' },
  night: { text: 'Did you notice anything last night?' },
  trust: { text: 'Do you trust me?' },
  about: { text: 'What do you make of {a}?', menu: 'What do you make of\u2026', about: true },
  push: { text: 'Would you vote out {a}?', menu: 'Would you vote out\u2026', about: true },
};

// ---------- bot answers ----------
// Town and mafia bots draw from the same lists, so the wording itself is never a tell.
export const BOT = {
  innocent: ['I\u2019m innocent.', 'Me? Mafia? I run a little bakery.', 'No. Next question.', 'I\u2019m innocent, and I\u2019m offended.', 'If I were mafia I\u2019d have a better alibi.', 'Town. One hundred percent town.'],
  town: ['Townsperson. Very boring card.', 'I\u2019m just a townsperson.', 'Regular citizen. I pay my taxes.', 'Nothing special. Town.'],
  suspect: ['I don\u2019t like {a}.', 'My money\u2019s on {a}.', '{a}. Something\u2019s off there.', 'If I had to pick? {a}.', '{a} is playing it too cool.'],
  unsure: ['No idea yet.', 'Too early to say.', 'Everyone looks guilty to me.'],
  night: ['I heard footsteps. Could have been anyone.', 'I slept like a baby.', 'Something creaked over by {a}.', 'Nothing. That\u2019s what worries me.', 'I had my eyes shut, like an honest person.'],
  trustYes: ['So far, yes.', 'More than most people here.', 'I do. Don\u2019t make me regret it.'],
  trustNo: ['Not even a little.', 'I\u2019d like to. I don\u2019t.', 'Ask me again when you look less nervous.'],
  aboutBad: ['{a}? I\u2019d vote for that trial.', '{a} makes me nervous.', 'I wouldn\u2019t turn my back on {a}.'],
  aboutMeh: ['{a}? Hard to read.', 'Nothing on {a} yet.', '{a} could go either way.'],
  aboutGood: ['{a} seems fine to me.', 'I\u2019d leave {a} alone.', '{a} feels like town.'],
  pushYes: ['{a}? Gladly.', 'Yes. Put {a} up.', 'I\u2019m in. {a} it is.'],
  pushMaybe: ['{a}? You\u2019ve got me thinking.', 'Maybe. I\u2019ll be watching {a}.'],
  pushNo: ['{a}? No, I don\u2019t see it.', 'Not {a}. Why are you pushing that?'],
  sheriffFound: ['I\u2019m the sheriff. {a} is mafia.', 'Sheriff here. I looked into {a}, and {a} is mafia.'],
  sheriff: ['I\u2019m the sheriff. Kill me and you\u2019re blind.'],
  angel: ['I\u2019m the angel. Kill me and nobody gets saved.', 'I\u2019m the angel. Think about who\u2019d want me gone.'],
  defence: ['I\u2019m innocent. You\u2019re about to make a mistake.', 'You\u2019ve got nothing on me. Look at {a}.', 'Kill me and you\u2019ll still have a mafia problem tomorrow.', 'I\u2019m town. Ask yourselves who wrote my name down.', 'I have a family. And a bakery.'],
  chatter: ['I\u2019m innocent, for the record.', 'Somebody here isn\u2019t talking enough.', 'Let\u2019s not rush this.', 'Can we vote already?', 'I barely slept.', 'We\u2019re running out of people.'],
};
export const BOT_NAMES = ['Biscotti', 'Domino', 'Pockets', 'Velvet', 'Two Times', 'Marmalade', 'Ledger', 'Nickels', 'Olive', 'Fedora', 'Whisper', 'Cannoli', 'Lucky', 'Gravy', 'Specs', 'Pepper', 'Halfpint'];
export const fill = (text, names) => text.replace(/\{(\w)\}/g, (_, k) => names[k] || 'somebody');
export const isBot = (id) => id.startsWith('bot-');

// Names arrive from other people's browsers. The host tidies them before seating anyone: no invisible
// characters, no odd spaces, no look-alike full-width letters.
export function cleanName(raw) {
  const n = String(raw).normalize('NFKC').replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, 20).replace(/[\ud800-\udbff]$/, '').trim();
  return n.replace(/[\u200c\u200d]/g, '') ? n : 'Guest';
}
// Two names with the same key look the same on screen.
export const nameKey = (n) => cleanName(n).replace(/[\u200c\u200d\ufe00-\ufe0f]/g, '').toLowerCase();
export function freeName(raw, others) {
  const taken = new Set(others.map(nameKey)), base = cleanName(raw);
  let name = base;
  for (let i = 2; taken.has(nameKey(name)); i++) name = cleanName(`${base.slice(0, 17).replace(/[\ud800-\udbff]$/, '')} ${i}`);
  return name;
}
