// Cache busting on deploy: appends ?v=<commit> to local asset URLs so phones never mix releases.
//   node scripts/stamp.mjs <version> [dir=public]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const v = (process.argv[2] || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
if (!v) { console.error('usage: node scripts/stamp.mjs <version> [dir]'); process.exit(1); }
const dir = process.argv[3] || 'public';
const edit = (file, re, to) => {
  const p = join(dir, file), before = readFileSync(p, 'utf8'), after = before.replace(re, to);
  if (after === before) throw new Error(`stamp: nothing changed in ${file}`);
  writeFileSync(p, after);
};
edit('index.html', /(href|src)="(app\.js|styles\.css|manifest\.json)"/g, `$1="$2?v=${v}"`);
edit('app.js', /'(\.\/)?(vendor\/firebase\.bundle|firebase-config|engine|bots|lines|guide|ticker)\.js'/g, `'$1$2.js?v=${v}'`);
edit('engine.js', /'\.\/lines\.js'/g, `'./lines.js?v=${v}'`);
edit('guide.js', /'\.\/engine\.js'/g, `'./engine.js?v=${v}'`);
edit('bots.js', /'\.\/lines\.js'/g, `'./lines.js?v=${v}'`);
console.log(`stamped assets with v=${v}`);
