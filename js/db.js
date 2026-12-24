// All data ligger i telefonens IndexedDB. Filmernas innehåll ligger i `parts`, skilt från `clips`,
// så att listor kan läsas utan att filmerna laddas. En inspelning sparas bit för bit medan den pågår
// och överlever därför att appen dör.

import { assignRuns, mergeStartOrder } from './domain.js';

const STORES = ['racers', 'groups', 'sessions', 'clips', 'parts', 'analyses', 'deletions'];
// Färger med hög kontrast som syns i solljus.
export const GROUP_COLORS = ['#E53935', '#1E88E5', '#43A047', '#FDD835', '#8E24AA', '#FB8C00', '#00ACC1', '#6D4C41'];

export const request = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('alpinecam', 2);
    r.onupgradeneeded = ({ oldVersion }) => {
      const db = r.result;
      const autoId = { keyPath: 'id', autoIncrement: true };
      if (oldVersion < 1) {
        db.createObjectStore('racers', autoId);
        db.createObjectStore('sessions', autoId);
        db.createObjectStore('clips', autoId).createIndex('sessionId', 'sessionId');
        db.createObjectStore('parts', { keyPath: ['clipId', 'seq'] });
      }
      // Version 2: grupper med färg, åkaranalyser, och analyser att ta bort i SSLK Coachen.
      const groups = db.createObjectStore('groups', { keyPath: 'name' });
      db.createObjectStore('analyses', autoId).createIndex('clipId', 'clipId');
      db.createObjectStore('deletions', { keyPath: 'sslkId' });
      r.transaction.objectStore('racers').getAll().onsuccess = ({ target }) => {
        [...new Set(target.result.flatMap((racer) => racer.groups))].forEach((name, i) =>
          groups.put({ name, club: '', color: GROUP_COLORS[i % GROUP_COLORS.length] }));
      };
    };
    // En flik med en äldre version kan hålla på att laddas om. Vänta på den en stund.
    r.onblocked = () => setTimeout(() => {
      if (r.readyState === 'done') return;
      opening = undefined;
      reject(new Error('AlpineCam är öppen i en annan flik. Stäng den och försök igen.'));
    }, 5000);
    r.onsuccess = () => {
      // iOS kan stänga databasen när appen ligger i bakgrunden. Öppna den då igen vid nästa anrop.
      r.result.onclose = () => { opening = undefined; };
      // En annan flik har en nyare version av appen.
      r.result.onversionchange = () => { r.result.close(); opening = undefined; };
      resolve(r.result);
    };
    r.onerror = () => { opening = undefined; reject(r.error); };
  });
  return opening;
}

/** Kör `work` i en transaktion och väntar tills den är sparad. */
export async function tx(mode, work, stores = STORES) {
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
    if (c.runNumber === runs.get(c.id)) continue;
    // Åknumret står i filmens rubrik i SSLK Coachen.
    await request(s('clips').put({ ...c, runNumber: runs.get(c.id), sslkNeedsUpdate: Boolean(c.sslkVideoId) }));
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
  const moved = ['racerId', 'youtubeId'].some((key) => key in change && change[key] !== clip[key]);
  const mark = moved && clip.sslkVideoId ? { sslkNeedsUpdate: true } : {};
  await request(s('clips').put({ ...clip, ...mark, ...change }));
  await renumber(s, clip.sessionId);
  return request(s('clips').get(id));
}, ['clips']);

async function removeClip(s, id) {
  await request(s('clips').delete(id));
  await request(s('parts').delete(partsRange(id)));
  for (const key of await request(s('analyses').index('clipId').getAllKeys(id))) await request(s('analyses').delete(key));
}

export const deleteClip = (id) => tx('readwrite', async (s) => {
  const clip = await request(s('clips').get(id));
  if (!clip) return;
  await removeClip(s, id);
  await renumber(s, clip.sessionId);
}, ['clips', 'parts', 'analyses']);

export const deleteSession = (id) => tx('readwrite', async (s) => {
  for (const key of await request(s('clips').index('sessionId').getAllKeys(id))) await removeClip(s, key);
  await request(s('sessions').delete(id));
}, ['clips', 'parts', 'analyses', 'sessions']);

// ---------- Åkare och grupper ----------

/** Ser till att grupperna finns och returnerar dem med den stavning de redan har. */
export async function ensureGroups(s, names, club) {
  const groups = await request(s('groups').getAll());
  const result = [];
  for (const name of names) {
    let group = groups.find((g) => g.name.toLowerCase() === name.toLowerCase());
    if (!group) {
      group = { name, club, color: GROUP_COLORS[groups.length % GROUP_COLORS.length] };
      await request(s('groups').put(group));
      groups.push(group);
    }
    result.push(group.name);
  }
  return [...new Set(result)];
}

export const saveRacer = (racer) => tx('readwrite', async (s) =>
  request(s('racers').put({ ...racer, groups: await ensureGroups(s, racer.groups, racer.club) })), ['racers', 'groups']);

/** Lägger till åkare från CSV. Samma namn och klubb uppdateras i stället för att skapas igen. */
export const importRacers = (rows) => tx('readwrite', async (s) => {
  const key = (r) => [r.firstName, r.lastName, r.club].join('\n').toLowerCase();
  const existing = new Map((await request(s('racers').getAll())).map((r) => [key(r), r]));
  let added = 0;
  for (const row of rows) {
    const old = existing.get(key(row));
    const groups = await ensureGroups(s, [...(old?.groups ?? []), ...row.groups], row.club);
    const racer = old
      ? { ...old, groups, birthYear: row.birthYear ?? old.birthYear }
      : { ...row, groups, archived: false };
    racer.id = await request(s('racers').put(racer));
    if (!old) added++;
    existing.set(key(row), racer);
  }
  return { added, updated: rows.length - added };
}, ['racers', 'groups']);

/** Sparar en grupp. Byter den namn följer åkarna med. Returnerar false om namnet är upptaget. */
export const saveGroup = (group, oldName) => tx('readwrite', async (s) => {
  const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
  const names = await request(s('groups').getAllKeys());
  if (names.some((n) => same(n, group.name) && n !== oldName)) return false;
  if (oldName && oldName !== group.name) {
    await request(s('groups').delete(oldName));
    for (const r of await request(s('racers').getAll())) {
      if (r.groups.includes(oldName)) await request(s('racers').put({ ...r, groups: r.groups.map((g) => (g === oldName ? group.name : g)) }));
    }
  }
  await request(s('groups').put(group));
  return true;
}, ['racers', 'groups']);

/** Tar bort en grupp om den är tom. Returnerar false om den har åkare. */
export const deleteGroup = (name) => tx('readwrite', async (s) => {
  if ((await request(s('racers').getAll())).some((r) => r.groups.includes(name))) return false;
  await request(s('groups').delete(name));
  return true;
}, ['racers', 'groups']);

// ---------- Pass ----------

/** Byter deltagare. De som redan är med behåller sin plats, och nya läggs sist i bokstavsordning. */
export const saveSession = (id, change, chosen) => tx('readwrite', async (s) => {
  const old = id ? await request(s('sessions').get(id)) : null;
  const racerIds = mergeStartOrder(old?.racerIds ?? [], chosen, await request(s('racers').getAll()));
  const edited = old && [...old.racerIds].sort().join() !== [...racerIds].sort().join();
  return request(s('sessions').put({ ...old, ...change, racerIds, ...(edited ? { participantsEdited: true } : {}) }));
}, ['sessions', 'racers']);

// ---------- Åkaranalyser ----------

export const analysesOf = (clipId) =>
  tx('readonly', (s) => request(s('analyses').index('clipId').getAll(clipId)), ['analyses']);

/** Sparar en analys. Har den publicerats under tiden behålls kopplingen till SSLK Coachen. */
export const saveAnalysis = (analysis) => tx('readwrite', async (s) => {
  if (!await request(s('clips').get(analysis.clipId))) throw new Error('Klippet finns inte längre');
  const now = analysis.id ? await request(s('analyses').get(analysis.id)) : null;
  return request(s('analyses').put({ ...analysis, sslkId: now?.sslkId ?? null, sslkSent: now?.sslkSent ?? null }));
}, ['clips', 'analyses']);

/** Raderar en analys. Är den publicerad tas den bort i SSLK Coachen vid nästa publicering. */
export const deleteAnalysis = (id) => tx('readwrite', async (s) => {
  const analysis = await request(s('analyses').get(id));
  if (!analysis) return;
  const clip = await request(s('clips').get(analysis.clipId));
  if (analysis.sslkId && clip) await request(s('deletions').put({ sslkId: analysis.sslkId, sessionId: clip.sessionId }));
  await request(s('analyses').delete(id));
}, ['clips', 'analyses', 'deletions']);

export const remove = (store, key) => tx('readwrite', (s) => request(s(store).delete(key)), [store]);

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
