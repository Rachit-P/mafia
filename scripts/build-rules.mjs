// Generates database.rules.json. Run: node scripts/build-rules.mjs
// Who may see what: the narrator's browser is the referee and sees everything, as at a real table.
// A player can read the public table and their own card, and write only their own choices.
import { writeFileSync } from 'node:fs';
const room = "root.child('rooms/' + $code)";
const fresh = `${room}.child('meta/createdAt').val() > now - 86400000`;
const host = `auth != null && ${room}.child('meta/host').val() === auth.uid`;
const player = `auth != null && ${room}.child('players/' + auth.uid).exists()`;
const member = `((${host}) || (${player})) && ${fresh}`;
const mine = 'auth != null && $uid === auth.uid';
const text = (max) => `newData.isString() && newData.val().length <= ${max}`;
const name = "newData.isString() && newData.val().length >= 1 && newData.val().length <= 20";
const no = { '.validate': false };

const rules = {
  '.read': false, '.write': false,
  hostOf: { $uid: {
    '.read': mine,
    // One open room each: the old one must be gone before this can point at a new one.
    '.write': `${mine} && (!data.exists() || !newData.parent().parent().child('rooms/' + data.val()).exists() || newData.val() === data.val())`,
    '.validate': "newData.isString() && newData.parent().parent().child('rooms/' + newData.val() + '/meta/host').val() === auth.uid",
  } },
  rooms: { $code: {
    '.write': `${host} && !newData.exists()`,
    '.validate': "$code.matches(/^[A-HJKMNP-Z]{5}$/) && newData.hasChild('meta')",
    meta: {
      '.read': 'auth != null',
      '.write': `auth != null && !${room}.exists() && newData.child('host').val() === auth.uid && newData.parent().parent().parent().child('hostOf/' + auth.uid).val() === $code`,
      '.validate': "newData.hasChildren(['host', 'name', 'createdAt'])",
      host: { '.validate': 'newData.isString()' },
      name: { '.validate': name },
      createdAt: { '.validate': 'newData.val() === now' },
      $other: no,
    },
    requests: {
      '.read': host,
      $uid: {
        '.read': mine,
        '.write': `(${host} && !newData.exists()) || (${mine} && !newData.exists()) || (${mine} && ${fresh} && !${room}.child('players/' + auth.uid).exists() && !${room}.child('banned/' + auth.uid).exists() && ${room}.child('meta/host').val() !== auth.uid)`,
        '.validate': name,
      },
    },
    banned: { '.read': host, $uid: { '.write': host, '.validate': 'newData.val() === true' } },
    players: {
      '.read': member,
      $uid: {
        '.read': mine,
        // The narrator admits people who asked, under any name, and can remove them. A player can leave.
        '.write': `(${host} && (!newData.exists() || ${room}.child('requests/' + $uid).exists())) || (${mine} && !newData.exists())`,
        '.validate': name,
      },
    },
    presence: {
      '.read': member,
      $uid: { '.write': `${mine} && (!newData.exists() || (${member}))`, '.validate': 'newData.isBoolean()' },
    },
    public: { '.read': member, '.write': host, '.validate': text(60000) },
    engine: { '.read': host, '.write': host, '.validate': text(200000) },
    private: { '.write': host, $uid: { '.read': `${mine} && (${player})`, '.validate': text(20000) } },
    input: {
      '.read': host,
      $uid: {
        '.read': mine,
        '.write': `${mine} && (${member}) && (${player})`,
        '.validate': "newData.hasChildren(['k', 'v'])",
        k: { '.validate': 'newData.isNumber()' },
        v: { '.validate': text(300) },
        $other: no,
      },
    },
    $other: no,
  } },
};
writeFileSync(new URL('../database.rules.json', import.meta.url), JSON.stringify({ rules }, null, 2) + '\n');
