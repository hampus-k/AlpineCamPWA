// Nya versioner av appen. De hämtas i bakgrunden och väntar tills man trycker på Uppdatera, så att en
// inspelning eller uppladdning inte avbryts.

import { isRunning } from './jobs.js';
import { toast } from './ui.js';

const registered = () => navigator.serviceWorker?.getRegistration();

/** Finns det en hämtad version som väntar? Frågar servern först om `check` är satt. */
export async function updateWaiting(check = false) {
  const registration = await registered();
  if (check) await registration?.update();
  // En version som just hämtas behöver bli klar först.
  const { installing } = registration ?? {};
  if (installing) {
    await new Promise((resolve) => {
      installing.addEventListener('statechange', () => { if (installing.state !== 'installing') resolve(); });
    });
  }
  return Boolean(registration?.waiting);
}

/** Byter till den nya versionen och laddar om appen. */
export async function applyUpdate() {
  if (isRunning('youtube') || isRunning('coachen')) { toast('Vänta tills uppladdningen är klar.'); return; }
  const waiting = (await registered())?.waiting;
  if (!waiting) { location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage('uppdatera');
}

export async function watchForUpdates() {
  const registration = await navigator.serviceWorker.register('sw.js');
  const offer = () => toast('Det finns en ny version av appen.', { label: 'Uppdatera', run: applyUpdate }, 60000);
  if (registration.waiting) offer();
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offer();
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) registration.update().catch(() => { /* inget nät */ });
  });
}
