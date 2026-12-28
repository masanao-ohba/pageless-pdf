// Every message used in the code exists in every language, and none is left over.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const code = ['manifest.json', 'popup.html', 'popup.js', 'background.js'].map(read).join('\n');
const used = new Set([...code.matchAll(/__MSG_(\w+)__|data-i18n="(\w+)"|\bt\('(\w+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]));
let failed = false;
for (const locale of fs.readdirSync(path.join(root, '_locales'))) {
  const defined = new Set(Object.keys(JSON.parse(read(`_locales/${locale}/messages.json`))));
  const missing = [...used].filter((key) => !defined.has(key));
  const unused = [...defined].filter((key) => !used.has(key));
  const ok = used.size > 0 && !missing.length && !unused.length;
  failed ||= !ok;
  console.log(`${ok ? 'OK' : 'FAIL'} locale ${locale}: ${defined.size} messages`, ok ? '' : { missing, unused });
}
process.exit(failed ? 1 : 0);
