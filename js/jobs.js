// Arbeten som fortsätter när man byter vy: uppladdning till YouTube och publicering i SSLK Coachen.
// En webbapp kan inte arbeta i bakgrunden, så de pausar när appen stängs eller skärmen släcks.

const jobs = new Map();
const target = new EventTarget();

/** Jobbets läge: `{ running, text, percent, errors, needsLogin }`, eller null. */
export const jobState = (key) => jobs.get(key) ?? null;

export const isRunning = (kind) => [...jobs].some(([key, job]) => key.startsWith(`${kind}-`) && job.running);

export function setJob(key, state) {
  jobs.set(key, state);
  target.dispatchEvent(new Event(key));
}

export const onJob = (key, listener, signal) => target.addEventListener(key, listener, { signal });

/** Håller skärmen tänd medan `work` pågår. */
export async function keepingAwake(work) {
  let lock = null;
  let active = true;
  const acquire = async () => {
    if (document.hidden || !active) return;
    try {
      const next = await navigator.wakeLock?.request('screen');
      if (active) lock = next; else next?.release();
    } catch { /* skärmen släcks som vanligt */ }
  };
  document.addEventListener('visibilitychange', acquire);
  acquire();
  try {
    return await work();
  } finally {
    active = false;
    document.removeEventListener('visibilitychange', acquire);
    lock?.release();
  }
}
