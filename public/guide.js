// The "How to play" guide. Words only; app.js opens it and marks the current step.
// [[Double brackets]] mark something you can tap in the game. A test checks each one really exists in app.js.
import { MIN_PLAYERS, MAX_PLAYERS, MAX_QUESTIONS, T } from './engine.js';

const secs = (ms) => `${ms / 1000} seconds`;

const CARDS = [
  ['J', 'Mafia', 'Each night, agree on someone to kill. By day, act innocent.'],
  ['A', 'Angel', 'Each night, pick someone to save. You can pick yourself, but nobody twice in a row.'],
  ['K', 'Sheriff', 'Each night, pick someone and learn their exact role. Share it, or keep it quiet.'],
  ['2\u201310', 'Townsperson', 'No night job. Listen, argue, and vote out the mafia.'],
];

export const STEPS = [
  ['deal', 'Look at your card', secs(T.deal), ['Press and hold the card marked [[Hold to look]]. Let go to hide it. Then tap [[I\u2019ve seen my card]].']],
  ['night', 'Night', `${secs(T.night)} per role`, [
    'The mafia, the angel and the sheriff are called one at a time. When it\u2019s you, tap a name.',
    'Otherwise there\u2019s nothing to press. Keep quiet and wait for morning.']],
  ['day', 'Argue', 'The host sets the time', [
    'Talk it out, out loud. Accuse, defend, lie. To question a bot, tap its name.',
    'Heard enough? Tap [[I\u2019m ready to name names]]. Once more than half are ready, the arguing ends.']],
  ['nominate', 'Write two names', secs(T.nominate), ['Tap two suspects, then [[Hand in your ballot]]. It\u2019s secret and you can\u2019t change it. The two most-named go on trial.']],
  ['defence', 'The trial', `${secs(T.defence)} each`, ['The two accused take turns to speak. If that\u2019s you, talk. Tap [[I rest my case]] to finish early.']],
  ['vote', 'Vote', secs(T.vote), [
    'Tap the one you want dead. Everyone sees your vote. The two accused don\u2019t vote.',
    'Most votes dies, and their card stays secret. A tie gets one more vote; tie again and nobody dies. Then it\u2019s night.']],
];

const STUCK = [
  ['I can\u2019t get in', 'You need the table code and the 4-digit PIN. The PIN isn\u2019t in the invite link, so ask the host. After you tap [[Join the table]], the host still has to let you in.'],
  ['I joined, but I have no card', 'A game is already going. You can watch, and you\u2019ll be dealt in next game.'],
  ['How do we talk?', 'Out loud, in the same room or on a call. The game has no chat or voice of its own.'],
  ['It says \u201cEyes down\u201d and nothing happens', 'It\u2019s night and someone else is choosing. Nothing is broken. Dead roles are still called, so a pause gives nothing away.'],
  ['Can I change my choice?', 'Mafia: yes, until you all agree. Final vote: yes, until everyone has voted. The angel, the sheriff and the two-name ballot: no.'],
  ['Why did nobody die last night?', 'Usually the angel saved the right person. Or the mafia picked nobody in time.'],
  ['Can I say what my card is?', 'Say anything you like, true or not. Just never show your screen.'],
  ['What are bots?', `Computer players filling empty seats. They can hold any card, and they can lie. You get ${MAX_QUESTIONS} questions a day, and everyone sees the answers.`],
  ['I\u2019m dead', 'Stay quiet and watch. You can now see every card, so don\u2019t give anything away.'],
  ['I closed the page or my phone locked', 'Open the same link again in the same browser and you\u2019re back in your seat. Don\u2019t tap [[Leave the table]]: you can\u2019t rejoin that game.'],
  ['It says the host stepped away', 'The game runs on the host\u2019s device. It waits, and carries on when they\u2019re back.'],
];

const HOST = [
  'Tap [[Open a new table]], then [[Share the invite link]]. Send the PIN separately.',
  'Tap [[Let in]] for each person who asks to join.',
  `You need ${MIN_PLAYERS} to ${MAX_PLAYERS} players. Short of people? Tap [[Add a bot]].`,
  'Pick [[I\u2019m playing]] for an automatic narrator, or [[I\u2019m narrating]] to read the lines yourself and see every card.',
  'Tap [[Deal the cards]]. To pause, add time or remove someone when you\u2019re playing, open [[Run the table]].',
  'Keep this page open and your screen on. Your device runs the game for everyone.',
];

// h is app.js's element builder.
export function guide(h, { hosting }) {
  const rich = (text) => text.split(/\[\[|\]\]/).map((t, i) => (i % 2 ? h('b', { class: 'key' }, t) : t));
  const section = (id, title, ...kids) => h('section', { id: `guide-${id}`, class: 'stack' }, h('h2', {}, title), ...kids);
  return [
    section('basics', 'The idea',
      h('p', { class: 'lede' }, 'A few of you are secretly mafia. Everyone else is the town, and doesn\u2019t know who to trust.'),
      h('p', {}, 'Each night the mafia kill someone. Each day everyone argues, then votes someone out.'),
      h('ul', { class: 'wins' },
        h('li', {}, h('b', {}, 'Town wins'), ' when every mafia member is dead.'),
        h('li', {}, h('b', {}, 'Mafia win'), ' when they equal or outnumber everyone else.'))),
    section('cards', 'Your card',
      h('ul', { class: 'deck' }, CARDS.map(([rank, role, job]) => h('li', {}, h('span', { class: 'mini' }, rank), h('p', {}, h('b', {}, role), h('br'), job))))),
    section('steps', 'What to do, step by step',
      h('ol', { class: 'steps' }, STEPS.map(([id, title, time, lines]) => h('li', { 'data-step': id }, h('div', { class: 'bar' }, h('h3', {}, title), h('span', { class: 'small' }, time)), lines.map((t) => h('p', {}, rich(t))))))),
    section('stuck', 'Stuck?', h('div', {}, STUCK.map(([q, a]) => h('details', {}, h('summary', {}, q), h('p', {}, rich(a)))))),
    section('host', 'Hosting', h('details', { open: hosting }, h('summary', {}, 'Set up and run a table'), h('ol', { class: 'hosting' }, HOST.map((t) => h('li', {}, rich(t)))))),
  ];
}
export const JUMPS = [['basics', 'Idea'], ['cards', 'Cards'], ['steps', 'Steps'], ['stuck', 'Stuck?'], ['host', 'Hosting']];
