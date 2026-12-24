// Räknar fram appens version av filernas innehåll och skriver in den i sw.js,
// så att telefonerna hämtar en ny version när något har ändrats.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);

export function build() {
  const list = (dir) => readdirSync(new URL(dir, root)).sort().map((f) => dir + f);
  const files = ['index.html', 'app.css', 'manifest.webmanifest', ...list('icons/'), ...list('js/')];
  const template = readFileSync(new URL('sw.js', root), 'utf8');
  const hash = createHash('sha256').update(template.replace(/^const VERSION = .*$/m, ''));
  for (const f of files) hash.update(f).update(readFileSync(new URL(f, root)));
  return template
    .replace(/^const VERSION = .*$/m, `const VERSION = '${hash.digest('hex').slice(0, 8)}';`)
    .replace(/^const FILES = .*$/m, `const FILES = ${JSON.stringify(['./', ...files])};`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  // Två varv: fillistan ingår själv i versionen.
  for (let i = 0; i < 2; i++) writeFileSync(new URL('sw.js', root), build());
}
