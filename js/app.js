import * as db from './db.js';
import { h, header, toast } from './ui.js';
import { homeView, sessionEditView, sessionView, tagView } from './sessions.js';
import { racerEditView, racersView } from './racers.js';
import { cameraView } from './camera.js';
import { clipView } from './clip.js';
import { probe } from './media.js';
import { moreView } from './more.js';

const ROUTES = [
  [/^\/$/, homeView, true],
  [/^\/pass\/nytt$/, sessionEditView],
  [/^\/pass\/(\d+)$/, sessionView, true],
  [/^\/pass\/(\d+)\/andra$/, sessionEditView],
  [/^\/pass\/(\d+)\/kamera$/, cameraView],
  [/^\/pass\/(\d+)\/tagga$/, tagView],
  [/^\/klipp\/(\d+)$/, clipView],
  [/^\/akare$/, racersView, true],
  [/^\/akare\/ny$/, racerEditView],
  [/^\/akare\/(\d+)$/, racerEditView],
  [/^\/mer$/, moreView, true],
];

const view = document.getElementById('view');
let current = new AbortController();
let queue = Promise.resolve();

/**
 * Visar vyn för adressen. Varje vy är en funktion som returnerar sitt innehåll. `signal` avbryts när
 * man lämnar vyn, och `redraw` ritar om den.
 */
function render() {
  current.abort();
  const controller = current = new AbortController();
  queue = queue.then(() => draw(controller));
}

async function draw({ signal }) {
  if (signal.aborted) return;
  const path = location.hash.slice(1) || '/';
  const [pattern, make, showNav] = ROUTES.find(([p]) => p.test(path)) ?? [/^/, notFound, true];
  const id = Number(path.match(pattern)[1]) || null;
  let content;
  try {
    content = await make({ id, signal, redraw: () => { if (!signal.aborted) render(); } }) ?? notFound();
  } catch (e) {
    console.error(e);
    content = [header('Något gick fel', '#/'), h('p', { className: 'pad' }, String(e?.message ?? e))];
  }
  if (signal.aborted) return;
  document.getElementById('nav').hidden = !showNav;
  for (const a of document.querySelectorAll('#nav a')) {
    const target = a.getAttribute('href').slice(1);
    const active = target === '/' ? /^\/($|pass)/.test(path) : path.startsWith(target);
    a.toggleAttribute('aria-current', active);
  }
  view.replaceChildren(...[content].flat());
}

const notFound = () => [header('Finns inte', '#/'), h('p', { className: 'pad' }, 'Det du letar efter har tagits bort.')];

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline-stödet startade inte', e));
}

db.recoverInterrupted(probe)
  .then((n) => { if (n) toast(n === 1 ? 'Ett avbrutet klipp räddades.' : `${n} avbrutna klipp räddades.`); })
  .catch(console.error)
  .finally(render);
