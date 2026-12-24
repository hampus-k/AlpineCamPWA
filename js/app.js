import * as db from './db.js';
import { h, header, toast } from './ui.js';
import { homeView, sessionEditView, sessionView, tagView } from './sessions.js';
import { groupEditView, racerEditView, racersView } from './racers.js';
import { cameraView } from './camera.js';
import { clipView } from './clip.js';
import { probe } from './media.js';
import { isRunning } from './jobs.js';
import { moreView } from './more.js';
import { finishLogin } from './youtube.js';

const ROUTES = [
  [/^\/$/, homeView, true],
  [/^\/pass\/nytt$/, sessionEditView],
  [/^\/pass\/(\d+)$/, sessionView, true],
  [/^\/pass\/(\d+)\/andra$/, sessionEditView],
  [/^\/pass\/(\d+)\/kamera$/, cameraView],
  [/^\/pass\/(\d+)\/tagga$/, tagView],
  [/^\/klipp\/(\d+)(?:\/(film)(?:\/(\d+))?)?$/, clipView],
  [/^\/akare$/, racersView, true],
  [/^\/akare\/ny$/, racerEditView],
  [/^\/akare\/(\d+)$/, racerEditView],
  [/^\/grupp\/ny$/, groupEditView],
  [/^\/grupp\/namn\/(.+)$/, groupEditView],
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
  const [, first, ...rest] = path.match(pattern);
  const id = Number(first) || null;
  const args = id ? rest : [first];
  let content;
  try {
    content = await make({ id, args, signal, redraw: () => { if (!signal.aborted) render(); } }) ?? notFound();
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

// ---------- Nya versioner ----------

/** Den nya versionen väntar tills man trycker, så att en inspelning eller uppladdning inte avbryts. */
async function watchForUpdates() {
  const registration = await navigator.serviceWorker.register('sw.js');
  const offer = (worker) => toast('Det finns en ny version av appen.', {
    label: 'Uppdatera',
    run: () => {
      if (isRunning('youtube') || isRunning('coachen')) { toast('Vänta tills uppladdningen är klar.'); return; }
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      worker.postMessage('uppdatera');
    },
  }, 60000);
  if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) registration.update().catch(() => { /* inget nät */ });
  });
}
if ('serviceWorker' in navigator) watchForUpdates().catch((e) => console.warn('Offline-stödet startade inte', e));

const loginMessage = finishLogin();
if (loginMessage) toast(loginMessage);

db.recoverInterrupted(probe)
  .then((n) => { if (n) toast(n === 1 ? 'Ett avbrutet klipp räddades.' : `${n} avbrutna klipp räddades.`); })
  .catch(console.error)
  .finally(render);
