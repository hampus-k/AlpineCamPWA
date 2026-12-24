// SSLK Coachen: inloggning, hämtning av åkare och pass, och publicering av filmer och analyser.
// Reglerna finns i sslk.js.

import { COACHEN_URL, OLD_COACHEN_URLS } from './config.js';
import * as db from './db.js';
import { fullName, isoDate, mergeStartOrder } from './domain.js';
import { isRunning, keepingAwake, setJob } from './jobs.js';
import { coachenSettings } from './settings.js';
import {
  analysisAction, disciplineOf, findVideo, fingerprint, linkCandidates, planRiders, planSessions, remoteTitle,
  upcomingSessions, videoAction, videoTitle, wantedAnalysis,
} from './sslk.js';
import { uploadJpeg } from './still.js';

const CLUB = 'SSLK';
const AUTO_SYNC_MS = 15 * 60000;
const TIMEOUT_MS = 30000;

export class CoachenError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Bara en egen adress sparas, så att telefonen följer med när standardadressen byts.
const ownAddress = (url) => ([COACHEN_URL, ...OLD_COACHEN_URLS].includes(url) ? '' : url);
coachenSettings.set({ url: ownAddress(coachenSettings.get().url) });

export const isLoggedIn = () => Boolean(coachenSettings.get().token);

async function request(method, path, body) {
  const { url, token } = coachenSettings.get();
  let response;
  try {
    response = await fetch((url || COACHEN_URL) + path, {
      method,
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new CoachenError(0, 'Kunde inte nå SSLK Coachen. Kontrollera nätet.');
  }
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* felsidor kan vara HTML */ }
  if (response.ok) return json;
  if (response.status === 401 && token) coachenSettings.set({ token: null, expired: true });
  throw new CoachenError(response.status, json?.error ?? `SSLK Coachen svarade med fel ${response.status}.`);
}

/** Tar bort något. Det som redan är borta räknas som borttaget. */
const remove = (path) => request('DELETE', path).catch((e) => { if (e.status !== 404) throw e; });

export async function login({ url, username, password }) {
  const address = url.trim().replace(/\/+$/, '');
  coachenSettings.set({ url: ownAddress(address && !/^https?:\/\//.test(address) ? `https://${address}` : address), token: null });
  const me = await request('POST', '/api/auth/login', { username: username.trim().toLowerCase(), password });
  if (!me?.token) throw new CoachenError(500, 'SSLK Coachen är inte uppdaterad för webbappen än.');
  coachenSettings.set({ username: me.username, token: me.token, expired: false });
  return sync();
}

export const logout = () => coachenSettings.set({ token: null, expired: false });

// ---------- Hämta ----------

let syncing = null;

/** Hämtar åkarna och sedan de kommande passen, så att passens deltagare finns när de behövs. */
export function sync() {
  syncing ??= (async () => {
    // Passen går att läsa utan inloggning, så den kontrolleras för sig.
    const me = await request('GET', '/api/auth/me');
    if (!me) {
      coachenSettings.set({ token: null, expired: true });
      throw new CoachenError(401, 'Inloggningen till SSLK Coachen har gått ut. Logga in igen.');
    }
    const [riders, sessions] = await Promise.all([request('GET', '/api/riders'), request('GET', '/api/sessions')]);
    const result = { riders: await syncRiders(riders), sessions: await syncSessions(me, sessions) };
    coachenSettings.set({ lastSync: Date.now() });
    return result;
  })().finally(() => { syncing = null; });
  return syncing;
}

/** Synkar när startsidan visas, högst en gång per kvart. Returnerar true om något ändrades. */
export async function autoSync() {
  if (!isLoggedIn() || Date.now() - coachenSettings.get().lastSync < AUTO_SYNC_MS) return false;
  try {
    const { riders, sessions } = await sync();
    return [riders, sessions].some((r) => r.created + r.updated + r.removed > 0);
  } catch {
    return false;
  }
}

const syncRiders = (remote) => db.tx('readwrite', async (s) => {
  const racers = s('racers');
  const local = (await db.request(racers.getAll())).filter((r) => r.sslkId);
  // Gruppens stavning i appen gäller, så att jämförelsen inte ger ändringar varje gång.
  const names = new Map();
  for (const r of remote) if (r.group && !names.has(r.group)) names.set(r.group, (await db.ensureGroups(s, [r.group], CLUB))[0]);
  const plan = planRiders(local, remote.map((r) => ({ ...r, group: names.get(r.group) })));
  for (const r of plan.create) await db.request(racers.put({ club: CLUB, birthYear: null, ...r }));
  for (const r of plan.update) await db.request(racers.put(r));
  for (const r of plan.archive) await db.request(racers.put({ ...r, archived: true }));
  return { created: plan.create.length, updated: plan.update.length, removed: plan.archive.length };
}, ['racers', 'groups']);

const syncSessions = (me, all) => db.tx('readwrite', async (s) => {
  const store = s('sessions');
  const groups = me.role === 'admin' && !me.groups.length ? null : me.groups;
  const upcoming = upcomingSessions(all, groups, isoDate(Date.now()));
  const { dismissed } = coachenSettings.get();
  const linked = (await db.request(store.getAll())).filter((x) => x.sslkSessionId);
  for (const x of linked) {
    x.untouched = x.status === 'PLANNED' && await db.request(s('clips').index('sessionId').count(x.id)) === 0;
  }
  const plan = planSessions(linked, upcoming, dismissed);
  const remote = new Map(upcoming.map((r) => [r.id, r]));
  const fromRemote = (r) => ({ date: r.date, startTime: r.start, location: r.place, sslkSessionTitle: remoteTitle(r) });
  for (const x of plan.remove) await db.request(store.delete(x.id));
  for (const x of plan.update) Object.assign(x, fromRemote(remote.get(x.sslkSessionId)));
  const created = plan.create.map((r) => ({
    ...fromRemote(r), discipline: disciplineOf(r.title), note: '', status: 'PLANNED', racerIds: [],
    sslkSessionId: r.id, sslkImported: true, participantsEdited: false,
  }));
  const kept = linked.filter((x) => !plan.remove.includes(x) && x.sslkImported && x.status === 'PLANNED' && remote.has(x.sslkSessionId));

  // Deltagarna är de aktiva åkarna i passets grupper, även när grupperna ändras efter hämtningen.
  const racers = (await db.request(s('racers').getAll())).filter((r) => !r.archived);
  for (const { untouched, ...x } of [...kept, ...created]) {
    if (!x.participantsEdited) {
      const wanted = remote.get(x.sslkSessionId).groups.map((g) => g.toLowerCase());
      const chosen = racers.filter((r) => r.groups.some((g) => wanted.includes(g.toLowerCase()))).map((r) => r.id);
      x.racerIds = mergeStartOrder(x.racerIds, chosen, racers);
    }
    await db.request(store.put(x));
  }
  coachenSettings.set({ dismissed: dismissed.filter((id) => all.some((r) => r.id === id)) });
  return { created: created.length, updated: plan.update.length, removed: plan.remove.length };
}, ['racers', 'sessions', 'clips']);

/** Körs när tränaren raderar ett pass, så att ett hämtat pass inte kommer tillbaka. */
export function dismissSession(session) {
  if (!session.sslkImported) return;
  coachenSettings.set({ dismissed: [...coachenSettings.get().dismissed, session.sslkSessionId] });
}

export const candidates = async (date) => linkCandidates(await request('GET', '/api/sessions'), date);

/** Kopplar passet till ett pass i SSLK Coachen, eller kopplar loss det (`remote` null). */
export const linkSession = (id, remote) => db.tx('readwrite', async (s) => {
  const session = await db.request(s('sessions').get(id));
  if (!session || (session.sslkSessionId ?? null) === (remote?.id ?? null)) return;
  // Passet är nu tränarens eget och ändras inte längre av synken.
  await db.request(s('sessions').put({
    ...session, sslkImported: false, startTime: null, sslkSessionId: remote?.id ?? null,
    sslkSessionTitle: remote ? [remote.date, remote.start, remoteTitle(remote)].join(' · ') : null,
  }));
  const clips = s('clips').index('sessionId');
  // En oanvänd hämtad kopia av samma pass behövs inte längre.
  for (const copy of await db.request(s('sessions').getAll())) {
    if (remote && copy.id !== id && copy.sslkSessionId === remote.id && copy.sslkImported && copy.status === 'PLANNED'
      && await db.request(clips.count(copy.id)) === 0) await db.request(s('sessions').delete(copy.id));
  }
  // Redan publicerade filmer ska flyttas till det nya passet.
  for (const clip of await db.request(clips.getAll(id))) {
    if (clip.sslkVideoId) await db.request(s('clips').put({ ...clip, sslkNeedsUpdate: true }));
  }
}, ['sessions', 'clips']);

// ---------- Publicera ----------

const racersById = async () => new Map((await db.all('racers')).map((r) => [r.id, r]));

/** Vad som återstår att publicera i passet, och vilka klipp det gäller. */
export async function pending(session, clips) {
  const racers = await racersById();
  const deletions = (await db.all('deletions')).filter((d) => d.sessionId === session.id).length;
  const changed = new Set();
  let count = deletions;
  let missingYoutube = 0;
  for (const clip of clips) {
    const racer = racers.get(clip.racerId);
    if (racer?.sslkId && !clip.youtubeId) missingYoutube++;
    const films = videoAction(clip, racer) ? 1 : 0;
    const analyses = (await db.analysesOf(clip.id)).filter((a) => analysisAction(wantedAnalysis(a, clip, racer, session), a)).length;
    count += films + analyses;
    if (films + analyses) changed.add(clip.id);
  }
  return { count, changed, missingYoutube };
}

const picture = async (analysis) => {
  if (!analysis.image) return {};
  const { data, width, height } = await uploadJpeg(analysis.image);
  // SSLK Coachen räknar höjden när bredden är 1000.
  return { image: data, height: Math.round((height * 1000) / width) };
};

/** Skapar eller ändrar. Har någon tagit bort det i SSLK Coachen skapas det igen. Returnerar id. */
async function save(path, id, body) {
  if (id) {
    try {
      await request('PUT', `${path}/${id}`, body);
      return id;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  return (await request('POST', path, body)).id;
}

async function publishClip(id, session, racer, count) {
  let clip = await db.get('clips', id);
  if (!clip || clip.status !== 'done') return;
  const action = videoAction(clip, racer);
  if (action === 'delete') {
    await remove(`/api/videos/${clip.sslkVideoId}`);
    clip = await db.updateClip(id, { sslkVideoId: null, sslkNeedsUpdate: false });
  } else if (action) {
    const videoId = await save('/api/videos', clip.sslkVideoId, {
      youtube: clip.youtubeId, date: session.date, title: videoTitle(racer, session, clip.runNumber),
      ...(session.sslkSessionId && { sessionId: session.sslkSessionId }), riderIds: [racer.sslkId], groups: [],
    });
    clip = await db.updateClip(id, { sslkVideoId: videoId, sslkNeedsUpdate: false });
  }
  if (action) count[action]++;
  if (!clip) return;

  for (const analysis of await db.analysesOf(id)) {
    const wanted = clip.sslkVideoId ? wantedAnalysis(analysis, clip, racer, session) : null;
    const step = analysisAction(wanted, analysis);
    if (!step) continue;
    if (step === 'delete') {
      await remove(`/api/analyses/${analysis.sslkId}`);
      await db.update('analyses', analysis.id, { sslkId: null, sslkSent: null });
    } else {
      const sslkId = await save('/api/analyses', analysis.sslkId, {
        title: '', note: wanted.note, date: wanted.date, riderIds: [wanted.riderId], shapes: [], videoId: wanted.videoId,
        ...(wanted.sessionId && { sessionId: wanted.sessionId }), ...await picture(analysis),
      });
      // Analysen kan ha raderats i appen medan den skickades.
      if (!await db.update('analyses', analysis.id, { sslkId, sslkSent: fingerprint(wanted) })) await remove(`/api/analyses/${sslkId}`);
    }
    count[step]++;
  }
}

/** Filmer kan ha tagits bort eller bytts i SSLK Coachen. En analys kan bara kopplas till en film som finns. */
async function relink(session, clips, racers) {
  const changed = [];
  for (const clip of clips) {
    const racer = racers.get(clip.racerId);
    if (!clip.sslkVideoId || !clip.youtubeId || !racer?.sslkId) continue;
    if ((await db.analysesOf(clip.id)).some((a) => analysisAction(wantedAnalysis(a, clip, racer, session), a))) changed.push([clip, racer]);
  }
  if (!changed.length) return;
  const videos = await request('GET', '/api/videos');
  for (const [clip, racer] of changed) {
    const videoId = findVideo(videos, clip, racer.sslkId);
    if (videoId !== clip.sslkVideoId) await db.updateClip(clip.id, { sslkVideoId: videoId });
  }
}

/**
 * Publicerar passets filmer och analyser. Ett fel på ett klipp stoppar inte de andra, men utan nät eller
 * inloggning avbryts allt. Läget visas som jobbet `coachen-<pass>`.
 */
export async function publish(sessionId) {
  if (isRunning('coachen')) return;
  const key = `coachen-${sessionId}`;
  const errors = [];
  const count = { create: 0, update: 0, delete: 0 };
  const attempt = async (who, work) => {
    try {
      await work();
    } catch (e) {
      if (!(e instanceof CoachenError) || e.status === 401 || e.status === 0) throw e;
      errors.push(`${who}: ${e.message}`);
    }
  };
  setJob(key, { running: true, text: 'Publicerar …' });
  try {
    await keepingAwake(async () => {
      const session = await db.get('sessions', sessionId);
      const clips = await db.clipsOf(sessionId);
      const racers = await racersById();
      await relink(session, clips, racers);
      for (const [i, clip] of clips.entries()) {
        setJob(key, { running: true, text: 'Publicerar …', percent: (i / clips.length) * 100 });
        const racer = racers.get(clip.racerId);
        await attempt(racer ? fullName(racer) : 'Okänd åkare', () => publishClip(clip.id, session, racer, count));
      }
      // Raderade analyser tas bort även för andra pass, eftersom passet kan ha raderats i appen.
      for (const { sslkId } of await db.all('deletions')) {
        await attempt('Raderad analys', async () => {
          await remove(`/api/analyses/${sslkId}`);
          await db.remove('deletions', sslkId);
          count.delete++;
        });
      }
    });
    setJob(key, { errors, text: `Publicerat: ${count.create} nya, ${count.update} uppdaterade, ${count.delete} borttagna.` });
  } catch (e) {
    console.error(e);
    setJob(key, {
      errors: [...errors, e.status === 401 ? 'Inloggningen till SSLK Coachen har gått ut. Logga in igen under Mer.' : e.message],
      text: 'Publiceringen avbröts. Tryck igen för att fortsätta.',
    });
  }
}
