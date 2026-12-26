// Uppladdning av passets filmer till YouTube som olistade videor.
//
// Inloggningen sker på Googles egen sida, som skickar tillbaka en åtkomst som gäller i en timme.
// Uppladdningens adress sparas på klippet, så att en avbruten uppladdning fortsätter där den slutade.

import { GOOGLE_CLIENT_ID } from './config.js';
import * as db from './db.js';
import { isRunning, keepingAwake, setJob } from './jobs.js';
import { youtubeSettings } from './settings.js';
import { isDailyLimit, videoDescription, videoTitle } from './sslk.js';

const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
const START_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const SPORTS_CATEGORY = '17';
const LOGIN_KEY = 'alpinecam-youtube-login';
const RETRY_SECONDS = [2, 5, 15, 30, 60];

export const isConfigured = () => Boolean(GOOGLE_CLIENT_ID);
const validToken = () => {
  const { token, expiresAt } = youtubeSettings.get();
  return expiresAt > Date.now() + 60000 ? token : null;
};

/** Går till Googles inloggning. Efteråt visas `returnTo`, och passet `sessionId` laddas upp om det anges. */
export function login({ returnTo = '#/mer', sessionId = null } = {}) {
  const state = crypto.randomUUID();
  localStorage.setItem(LOGIN_KEY, JSON.stringify({ state, returnTo, sessionId }));
  const query = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: location.origin + location.pathname, response_type: 'token', scope: SCOPE, state,
  });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
}

export function logout() {
  const { token } = youtubeSettings.get();
  youtubeSettings.set({ connected: false, token: null, expiresAt: 0 });
  if (token) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST', mode: 'no-cors' }).catch(() => {});
}

/**
 * Tar hand om svaret när Google skickar tillbaka till appen. Returnerar ett meddelande att visa, eller null om
 * appen inte öppnades från inloggningen. Åtkomsten tas direkt bort ur adressen.
 */
export function finishLogin() {
  const answer = new URLSearchParams(location.hash.slice(1));
  if (!answer.has('state') || !(answer.has('access_token') || answer.has('error'))) return null;
  let expected = null;
  try { expected = JSON.parse(localStorage.getItem(LOGIN_KEY)); } catch { /* ogiltigt svar */ }
  localStorage.removeItem(LOGIN_KEY);
  const genuine = expected && expected.state === answer.get('state');
  history.replaceState(null, '', genuine ? expected.returnTo : '#/mer');
  if (!genuine) return 'Inloggningen till YouTube kunde inte slutföras. Öppna AlpineCam från hemskärmen och försök igen.';
  if (answer.has('error')) {
    return answer.get('error') === 'access_denied' ? 'Inloggningen till YouTube avbröts.' : `Inloggningen till YouTube misslyckades: ${answer.get('error')}`;
  }
  if (!(answer.get('scope') ?? '').split(' ').includes(SCOPE)) return 'Kryssa i att appen får ladda upp videor till YouTube, och logga in igen.';
  youtubeSettings.set({ connected: true, token: answer.get('access_token'), expiresAt: Date.now() + Number(answer.get('expires_in')) * 1000 });
  if (expected.sessionId) uploadSession(expected.sessionId);
  return 'Inloggad på YouTube.';
}

class UploadError extends Error {
  constructor(status, message, reason = null) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

/** Ett anrop med förlopp, som `fetch` saknar för det som skickas. Status 0 betyder att nätet försvann. */
function send(method, url, { headers = {}, body = null, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    const token = validToken();
    if (!token) { reject(new UploadError(401, 'Inloggningen till YouTube har gått ut.')); return; }
    for (const [name, value] of Object.entries({ Authorization: `Bearer ${token}`, ...headers })) xhr.setRequestHeader(name, value);
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort);
    xhr.onloadend = () => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(new DOMException('Avbruten', 'AbortError'));
      else if (xhr.status === 0) reject(new UploadError(0, 'Nätet försvann.'));
      else if (xhr.status < 400) resolve(xhr);
      else reject(errorOf(xhr));
    };
    xhr.send(body);
  });
}

/** YouTubes egen text är lång och på engelska, så den hamnar bara i loggen. */
function errorOf(xhr) {
  let reason = null;
  try { reason = JSON.parse(xhr.responseText).error.errors?.[0]?.reason ?? null; } catch { /* felsidor kan vara HTML */ }
  console.warn('YouTube', xhr.status, xhr.responseText);
  return new UploadError(xhr.status, `YouTube svarade med ett fel (${reason ?? xhr.status}).`, reason);
}

/** Skickar filen, eller resten av den. Returnerar videons id. */
async function uploadFile(clip, blob, meta, { onProgress, signal }) {
  let url = clip.youtubeUploadUrl;
  let offset = 0;
  if (url) {
    // Hur mycket kom fram förra gången?
    const status = await send('PUT', url, { headers: { 'Content-Range': `bytes */${blob.size}` }, signal });
    if (status.status !== 308) return JSON.parse(status.responseText).id;
    offset = Number(status.getResponseHeader('Range')?.split('-')[1] ?? -1) + 1;
  } else {
    const start = await send('POST', START_URL, {
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': blob.size, 'X-Upload-Content-Type': blob.type },
      body: JSON.stringify({
        snippet: { title: meta.title, description: meta.description, categoryId: SPORTS_CATEGORY },
        status: { privacyStatus: 'unlisted' },
      }),
      signal,
    });
    url = start.getResponseHeader('Location');
    if (!url) throw new UploadError(500, 'YouTube skickade ingen uppladdningsadress.');
    await db.updateClip(clip.id, { youtubeUploadUrl: url });
  }
  const done = await send('PUT', url, {
    headers: { 'Content-Type': blob.type, ...(offset && { 'Content-Range': `bytes ${offset}-${blob.size - 1}/${blob.size}` }) },
    body: blob.slice(offset, blob.size, blob.type),
    onProgress: (sent) => onProgress((offset + sent) / blob.size),
    signal,
  });
  if (done.status === 308) throw new UploadError(0, 'Hela filen kom inte fram.');
  return JSON.parse(done.responseText).id;
}

/** Väntar, men högst tills nätet är tillbaka eller appen visas igen. */
const pause = (seconds, signal) => new Promise((resolve) => {
  const events = new AbortController();
  const done = () => { clearTimeout(timer); events.abort(); resolve(); };
  const timer = setTimeout(done, seconds * 1000);
  window.addEventListener('online', done, { signal: events.signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) done(); }, { signal: events.signal });
  signal.addEventListener('abort', done, { signal: events.signal });
});

/** Laddar upp ett klipp och försöker igen vid nätfel och tillfälliga fel hos YouTube. */
async function uploadClip(id, session, racer, options) {
  for (let attempt = 0; ; attempt++) {
    const clip = await db.get('clips', id);
    if (!clip || clip.youtubeId) return false;
    let progressed = false;
    try {
      const videoId = await uploadFile(clip, await db.clipBlob(clip), {
        title: videoTitle(racer, session, clip.runNumber), description: videoDescription(session),
      }, { ...options, onProgress: (part) => { progressed = true; options.onProgress(part); } });
      await db.updateClip(id, { youtubeId: videoId, youtubeUploadUrl: null });
      return true;
    } catch (e) {
      if (!(e instanceof UploadError)) throw e;
      if ([404, 410].includes(e.status) && clip.youtubeUploadUrl) {
        // Den påbörjade uppladdningen finns inte längre. Börja om från början.
        await db.updateClip(id, { youtubeUploadUrl: null });
        continue;
      }
      if (progressed) attempt = 0;
      if ((e.status !== 0 && e.status < 500) || attempt >= RETRY_SECONDS.length) throw e;
      options.onWait(e.message);
      await pause(RETRY_SECONDS[attempt], options.signal);
      if (options.signal.aborted) throw new DOMException('Avbruten', 'AbortError');
    }
  }
}

export const needsUpload = (clip) => clip.type === 'video' && clip.status === 'done' && !clip.youtubeId;

/** Webbläsaren berättar bara på Android om telefonen använder mobilnät. */
export const knowsNetwork = () => navigator.connection?.type !== undefined;
const onMobileData = () => navigator.connection?.type === 'cellular';

const failedText = (count) => (count ? [`${count} klipp kunde inte laddas upp. Prova att synka igen.`] : []);

let running = null;
export const cancelUpload = () => running?.abort();

/** Laddar upp passets klipp ett i taget. Läget visas som jobbet `youtube-<pass>`. */
export async function uploadSession(sessionId) {
  if (isRunning('youtube')) return;
  const key = `youtube-${sessionId}`;
  if (!validToken()) { login({ returnTo: `#/pass/${sessionId}`, sessionId }); return; }
  if (youtubeSettings.get().wifiOnly && onMobileData()) {
    setJob(key, { text: 'Telefonen använder mobilnät. Anslut till wifi, eller tillåt mobilnät under Mer.' });
    return;
  }
  const { signal } = running = new AbortController();
  let uploaded = 0;
  let failed = 0;
  setJob(key, { running: true, text: 'Förbereder uppladdning …' });
  try {
    await keepingAwake(async () => {
      const session = await db.get('sessions', sessionId);
      const racers = new Map((await db.all('racers')).map((r) => [r.id, r]));
      const clips = (await db.clipsOf(sessionId)).filter(needsUpload);
      for (const [i, clip] of clips.entries()) {
        const show = (part, note = '') => setJob(key, {
          running: true, percent: part * 100,
          text: `Klipp ${i + 1} av ${clips.length}, ${Math.floor(part * 100)} %. ${note || 'Håll appen öppen.'}`,
        });
        let part = 0;
        show(0);
        try {
          const current = await db.get('clips', clip.id);
          const done = await uploadClip(clip.id, session, racers.get(current?.racerId), {
            signal, onProgress: (p) => { part = p; show(p); }, onWait: (reason) => show(part, `${reason} Försöker igen …`),
          });
          if (done) uploaded++;
        } catch (e) {
          // Fel på en fil stoppar inte de andra. Inloggning, dygnsgräns och nät gäller alla.
          if (!(e instanceof UploadError) || isDailyLimit(e.reason) || [0, 401, 403].includes(e.status) || e.status >= 500) throw e;
          failed++;
        }
      }
    });
    setJob(key, { errors: failedText(failed), text: `Uppladdat till YouTube: ${uploaded} klipp.` });
  } catch (e) {
    if (e.name === 'AbortError') {
      setJob(key, { text: 'Uppladdningen är stoppad. Den fortsätter där den slutade när du trycker igen.' });
      return;
    }
    if (isDailyLimit(e.reason)) {
      const left = (await db.clipsOf(sessionId)).filter(needsUpload).length;
      setJob(key, {
        errors: [`YouTubes dygnsgräns är nådd. ${left} klipp återstår. Synka igen om ett dygn.`],
        text: `Uppladdat till YouTube: ${uploaded} klipp.`,
      });
      return;
    }
    console.error(e);
    if (e.status === 401) youtubeSettings.set({ token: null, expiresAt: 0 });
    setJob(key, {
      errors: [...failedText(failed), e instanceof UploadError ? e.message : 'Något gick fel i appen.'],
      text: e.status === 401 ? 'Tryck på knappen för att logga in igen. Uppladdningen fortsätter sedan.' : 'Uppladdningen avbröts. Tryck igen för att fortsätta.',
    });
  } finally {
    running = null;
  }
}
