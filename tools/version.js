// Räknar fram appens version av filernas innehåll och skriver in den i sw.js och js/version.js,
// så att telefonerna hämtar en ny version när något har ändrats.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const VERSION_FILE = 'js/version.js';

export function build() {
  const list = (dir) => readdirSync(new URL(dir, root)).sort().map((f) => dir + f);
  const files = ['index.html', 'app.css', 'manifest.webmanifest', ...list('icons/'), ...list('js/')];
  const template = readFileSync(new URL('sw.js', root), 'utf8');
  const hash = createHash('sha256').update(template.replace(/^const VERSION = .*$/m, ''));
  for (const f of files) {
    if (f !== VERSION_FILE) hash.update(f).update(readFileSync(new URL(f, root)));
  }
  const version = hash.digest('hex').slice(0, 8);
  const worker = template
    .replace(/^const VERSION = .*$/m, `const VERSION = '${version}';`)
    .replace(/^const FILES = .*$/m, `const FILES = ${JSON.stringify(['./', ...files])};`);
  return { 'sw.js': worker, [VERSION_FILE]: `// Skrivs av \`npm run version\`.\nexport const VERSION = '${version}';\n` };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  // Två varv: fillistan ingår själv i versionen.
  for (let i = 0; i < 2; i++) {
    for (const [file, content] of Object.entries(build())) writeFileSync(new URL(file, root), content);
  }
}
