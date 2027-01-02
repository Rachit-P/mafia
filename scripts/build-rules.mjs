// Generates database.rules.json. Run: node scripts/build-rules.mjs
// Who may see what: the narrator's browser is the referee and sees everything, as at a real table.
// A player can read the public table and their own card, and write only their own choices.
import { writeFileSync } from 'node:fs';
const room = "root.child('rooms/' + $code)";
const fresh = `${room}.child('meta/createdAt').val() > now - 86400000`;
const host = `auth != null && ${room}.child('meta/host').val() === auth.uid`;
// After a day a table is finished: nobody can write to it or read cards, and the host can only close it.
const running = `${host} && ${fresh}`;
const player = `auth != null && ${room}.child('players/' + auth.uid).exists()`;
const member = `((${host}) || (${player})) && ${fresh}`;
const mine = 'auth != null && $uid === auth.uid';
const text = (max) => `newData.isString() && newData.val().length <= ${max}`;
// No control, invisible or text-reversing characters, so nobody can pass for somebody else.
// U+200C/D stay: Indic scripts need them. The pattern language can't match U+20xx, hence contains().
const hidden = ['200b', '200e', '200f', '2028', '2029', '202a', '202b', '202c', '202d', '202e', '2060', '2066', '2067', '2068', '2069', 'feff',
  '00a0', '00ad', '034f', '061c', '115f', '1160', '180e', '2800', '3000', '3164', 'ffa0'];
const name = 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 20 && newData.val().matches(/^[^\u0001-\u001f\u007f-\u009f]+$/) && newData.val().matches(/^[^ ]/) && newData.val().matches(/[^ ]$/) && '
  + hidden.map((c) => `!newData.val().contains('\\u${c}')`).join(' && ');
const join = "root.child('limits/' + auth.uid + '/join')";
const no = { '.validate': false };

const rules = {
  '.read': false, '.write': false,
  hostOf: { $uid: {
    '.read': mine,
    // One open room each: the old one must be gone before this can point at a new one.
    '.write': `${mine} && (!data.exists() || !newData.parent().parent().child('rooms/' + data.val()).exists() || newData.val() === data.val())`,
    '.validate': "newData.isString() && newData.parent().parent().child('rooms/' + newData.val() + '/meta/host').val() === auth.uid",
  } },
  // Set config/creationLocked to true in the Firebase console to stop all new rooms.
  config: { creationLocked: { '.read': 'auth != null' } },
  limits: { $uid: {
    room: { '.write': `${mine} && newData.val() === now && (!data.exists() || data.val() < now - 30000)` },
    // A PIN guess is recorded here first, one per 5 seconds, and only then checked by the request rule.
    join: {
      '.write': `${mine} && newData.exists() && (!data.exists() || data.child('at').val() < now - 5000)`,
      '.validate': "newData.hasChildren(['at', 'room', 'pin'])",
      at: { '.validate': 'newData.val() === now' },
      room: { '.validate': "newData.isString() && newData.val().length === 5" },
      pin: { '.validate': "newData.isString() && newData.val().length <= 6" },
      $other: no,
    },
    $other: no,
  } },
  rooms: { $code: {
    '.write': `${host} && !newData.exists()`,
    '.validate': "$code.matches(/^[A-HJKMNP-Z]{5}$/) && newData.hasChildren(['meta', 'pin'])",
    meta: {
      '.read': `auth != null && (${fresh} || ${host})`,
      '.write': `auth != null && !${room}.exists() && newData.child('host').val() === auth.uid && newData.parent().parent().parent().child('hostOf/' + auth.uid).val() === $code && newData.parent().parent().parent().child('limits/' + auth.uid + '/room').val() === now && root.child('config/creationLocked').val() !== true`,
      '.validate': "newData.hasChildren(['host', 'name', 'createdAt'])",
      host: { '.validate': 'newData.isString()' },
      name: { '.validate': name },
      createdAt: { '.validate': 'newData.val() === now' },
      $other: no,
    },
    pin: {
      '.read': host,
      // The host can change it later, to shut out somebody who has it. It can't be removed.
      '.write': `(auth != null && !${room}.exists() && newData.parent().child('meta/host').val() === auth.uid) || (${running} && newData.exists())`,
      '.validate': 'newData.isString() && newData.val().matches(/^[0-9]{4}([0-9][0-9])?$/)',     // new tables use 6
    },
    // One new request per second per room, whoever sends it.
    lastRequest: {
      '.write': `auth != null && newData.val() === now && (!data.exists() || data.val() < now - 1000) && !${room}.child('requests/' + auth.uid).exists() && newData.parent().child('requests/' + auth.uid).exists()`,
    },
    requests: {
      '.read': host,
      $uid: {
        '.read': mine,
        '.write': `(${host} && !newData.exists()) || (${mine} && !newData.exists()) || (${mine} && !data.exists() && ${fresh} && newData.parent().parent().child('lastRequest').val() === now && ${join}.child('at').val() > now - 30000 && ${join}.child('room').val() === $code && ${join}.child('pin').val() === ${room}.child('pin').val() && !${room}.child('players/' + auth.uid).exists() && !${room}.child('banned/' + auth.uid).exists() && ${room}.child('meta/host').val() !== auth.uid)`,
        '.validate': name,
      },
    },
    // Only for people who have been here, so a host can't fill a room with made-up entries.
    banned: { '.read': host, $uid: { '.write': running, '.validate': `newData.val() === true && (data.exists() || ${room}.child('players/' + $uid).exists() || ${room}.child('requests/' + $uid).exists())` } },
    players: {
      '.read': member,
      $uid: {
        '.read': mine,
        // The host admits people who asked, can take a seat, can seat bots, and can remove anyone.
        // Real sign-in ids never contain a dash, so a bot id can't be somebody's. A player can leave.
        '.write': `(${running} && (!newData.exists() || ${room}.child('requests/' + $uid).exists() || $uid === auth.uid || $uid.matches(/^bot-[0-9]{1,2}$/))) || (${mine} && !newData.exists())`,
        '.validate': name,
      },
    },
    presence: {
      '.read': member,
      $uid: { '.write': `${mine} && (!newData.exists() || (${member}))`, '.validate': 'newData.isBoolean()' },
    },
    public: { '.read': member, '.write': running, '.validate': text(60000) },
    engine: { '.read': host, '.write': running, '.validate': text(200000) },
    private: { '.write': running, $uid: { '.read': `${mine} && (${player}) && ${fresh}`, '.validate': `${text(20000)} && (data.exists() || ${room}.child('players/' + $uid).exists())` } },
    input: {
      '.read': host,
      $uid: {
        '.read': mine,
        '.write': `${mine} && (${member}) && (${player})`,
        '.validate': "newData.hasChildren(['k', 'v'])",
        k: { '.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() < 10000000000000' },
        v: { '.validate': text(300) },
        $other: no,
      },
    },
    $other: no,
  } },
};
// Plain ASCII, so the file survives being pasted into the Firebase console.
const json = JSON.stringify({ rules }, null, 2).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
writeFileSync(new URL('../database.rules.json', import.meta.url), json + '\n');
