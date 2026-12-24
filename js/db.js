// All data ligger i telefonens IndexedDB. Filmernas innehåll ligger i `parts`, skilt från `clips`,
// så att listor kan läsas utan att filmerna laddas. En inspelning sparas bit för bit medan den pågår
// och överlever därför att appen dör.

import { assignRuns } from './domain.js';

const STORES = ['racers', 'sessions', 'clips', 'parts'];

const request = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('alpinecam', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('racers', { keyPath: 'id', autoIncrement: true });
      db.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
      db.createObjectStore('clips', { keyPath: 'id', autoIncrement: true }).createIndex('sessionId', 'sessionId');
      db.createObjectStore('parts', { keyPath: ['clipId', 'seq'] });
    };
    r.onsuccess = () => {
      // iOS kan stänga databasen när appen ligger i bakgrunden. Öppna den då igen vid nästa anrop.
      r.result.onclose = () => { opening = undefined; };
      resolve(r.result);
    };
    r.onerror = () => { opening = undefined; reject(r.error); };
  });
  return opening;
}

/** Kör `work` i en transaktion och väntar tills den är sparad. */
async function tx(mode, work, stores = STORES) {
  const start = (db) => db.transaction(stores, mode);
  let t;
  try {
    t = start(await open());
  } catch (e) {
    if (e.name !== 'InvalidStateError') throw e;
    opening = undefined;
    t = start(await open());
  }
  const done = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onabort = () => reject(t.error ?? new DOMException('Avbruten', 'AbortError'));
  });
  done.catch(() => {});
  let result;
  try {
    result = await work((name) => t.objectStore(name));
  } catch (e) {
    try { t.abort(); } catch { /* redan avbruten */ }
    throw e;
  }
  await done;
  return result;
}

export const all = (store) => tx('readonly', (s) => request(s(store).getAll()), [store]);
export const get = (store, id) => tx('readonly', (s) => request(s(store).get(id)), [store]);
export const put = (store, value) => tx('readwrite', (s) => request(s(store).put(value)), [store]);

/** Läser, ändrar och sparar en rad i samma transaktion. */
export const update = (store, id, change) => tx('readwrite', async (s) => {
  const row = await request(s(store).get(id));
  if (row) await request(s(store).put(Object.assign(row, change)));
  return row;
}, [store]);

export const clipsOf = (sessionId) =>
  tx('readonly', (s) => request(s('clips').index('sessionId').getAll(sessionId)), ['clips']);

export const addPart = (clipId, seq, blob) => put('parts', { clipId, seq, blob });

const partsRange = (clipId) => IDBKeyRange.bound([clipId, 0], [clipId, Infinity]);

export async function clipBlob(clip) {
  const parts = await tx('readonly', (s) => request(s('parts').getAll(partsRange(clip.id))), ['parts']);
  return new Blob(parts.map((p) => p.blob), { type: clip.mime.split(';')[0] });
}

async function renumber(s, sessionId) {
  const clips = await request(s('clips').index('sessionId').getAll(sessionId));
  const runs = assignRuns(clips);
  for (const c of clips) {
    if (c.runNumber !== runs.get(c.id)) await request(s('clips').put({ ...c, runNumber: runs.get(c.id) }));
  }
}

export const addClip = (clip) => tx('readwrite', async (s) => {
  const id = await request(s('clips').add(clip));
  await renumber(s, clip.sessionId);
  return id;
}, ['clips']);

export const updateClip = (id, change) => tx('readwrite', async (s) => {
  const clip = await request(s('clips').get(id));
  if (!clip) return null;
  await request(s('clips').put({ ...clip, ...change }));
  await renumber(s, clip.sessionId);
  return request(s('clips').get(id));
}, ['clips']);

export const deleteClip = (id) => tx('readwrite', async (s) => {
  const clip = await request(s('clips').get(id));
  if (!clip) return;
  await request(s('clips').delete(id));
  await request(s('parts').delete(partsRange(id)));
  await renumber(s, clip.sessionId);
}, ['clips', 'parts']);

export const deleteSession = (id) => tx('readwrite', async (s) => {
  for (const key of await request(s('clips').index('sessionId').getAllKeys(id))) {
    await request(s('clips').delete(key));
    await request(s('parts').delete(partsRange(key)));
  }
  await request(s('sessions').delete(id));
}, ['clips', 'parts', 'sessions']);

/** Lägger till åkare från CSV. Samma namn och klubb uppdateras i stället för att skapas igen. */
export const importRacers = (rows) => tx('readwrite', async (s) => {
  const key = (r) => [r.firstName, r.lastName, r.club].join('\n').toLowerCase();
  const existing = new Map((await request(s('racers').getAll())).map((r) => [key(r), r]));
  let added = 0;
  for (const row of rows) {
    const old = existing.get(key(row));
    const racer = { archived: false, ...old, ...row };
    racer.id = await request(s('racers').put(racer));
    if (!old) added++;
    existing.set(key(row), racer);
  }
  return { added, updated: rows.length - added };
}, ['racers']);

const lockName = (clipId) => `klipp-${clipId}`;

/** Visar för andra flikar att klippet håller på att sparas. Anropa det som returneras när det är klart. */
export function holdClip(clipId) {
  let release = () => {};
  navigator.locks?.request(lockName(clipId), () => new Promise((resolve) => { release = resolve; }));
  return () => release();
}

/**
 * Körs vid start. Klipp som fortfarande spelas in avbröts när appen dog. Det som hann sparas
 * räddas, och tomma klipp tas bort. `probe` läser längd och miniatyr.
 */
export async function recoverInterrupted(probe) {
  const held = new Set((await navigator.locks?.query())?.held.map((l) => l.name));
  let saved = 0;
  for (const clip of await all('clips')) {
    if (clip.status === 'done' || held.has(lockName(clip.id))) continue;
    const blob = await clipBlob(clip);
    if (blob.size && clip.source === 'webb') {
      await updateClip(clip.id, { ...await probe(blob, clip.type), status: 'done', size: blob.size });
      saved++;
    } else {
      await deleteClip(clip.id);
    }
  }
  return saved;
}
