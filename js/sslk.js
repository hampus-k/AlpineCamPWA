// Regler för synken med SSLK Coachen, utan koppling till webbläsaren. Samma beteende som i Android-appen.

import { DISCIPLINES } from './domain.js';

/** SSLK Coachen har ett namnfält. Sista ordet blir efternamn, resten förnamn. */
export function splitName(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length < 2 ? [parts[0] ?? '', ''] : [parts.slice(0, -1).join(' '), parts.at(-1)];
}

/** Vad som ska skapas, ändras och arkiveras för att de lokala åkarna ska stämma. */
export function planRiders(local, remote) {
  const bySslk = new Map(local.map((r) => [r.sslkId, r]));
  const ids = new Set(remote.map((r) => r.id));
  const wanted = remote.map((r) => {
    const [firstName, lastName] = splitName(r.name);
    return { sslkId: r.id, firstName, lastName, groups: r.group ? [r.group] : [], archived: false };
  });
  const differs = (a, b) => a.firstName !== b.firstName || a.lastName !== b.lastName || a.archived || a.groups.join() !== b.groups.join();
  return {
    create: wanted.filter((w) => !bySslk.has(w.sslkId)),
    update: wanted.filter((w) => bySslk.has(w.sslkId) && differs(bySslk.get(w.sslkId), w))
      .map((w) => ({ ...bySslk.get(w.sslkId), ...w })),
    archive: local.filter((r) => !ids.has(r.sslkId) && !r.archived),
  };
}

/** Publicerade pass från och med i dag för tränarens grupper. `groups` är null för en admin med alla grupper. */
export const upcomingSessions = (sessions, groups, today) => sessions
  .filter((s) => s.published && s.date >= today && (!groups || s.groups.some((g) => groups.includes(g))))
  .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

/** Rubrik utan datum och tid, t.ex. "Slalomteknik · U12, U14". */
export const remoteTitle = (s) => [s.title, s.groups.join(', ')].filter(Boolean).join(' · ');

/**
 * `local` är pass som är kopplade till SSLK Coachen. Bara hämtade pass som inte har använts får ändras eller
 * tas bort. `dismissed` är pass som tränaren har raderat i appen. De hämtas inte igen.
 */
export function planSessions(local, upcoming, dismissed) {
  const linked = new Set(local.map((s) => s.sslkSessionId));
  const remote = new Map(upcoming.map((s) => [s.id, s]));
  const free = local.filter((s) => s.sslkImported && s.untouched);
  return {
    create: upcoming.filter((s) => !linked.has(s.id) && !dismissed.includes(s.id)),
    update: free.filter((s) => {
      const r = remote.get(s.sslkSessionId);
      return r && (s.date !== r.date || s.startTime !== r.start || s.location !== r.place || s.sslkSessionTitle !== remoteTitle(r));
    }),
    remove: free.filter((s) => !remote.has(s.sslkSessionId)),
  };
}

/** SSLK Coachen har ingen disciplin. Den gissas ur rubriken, och tränaren kan ändra den. */
export function disciplineOf(title) {
  const t = title.toLowerCase();
  const word = (w) => new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'u').test(t);
  if (t.includes('storslalom') || word('gs')) return 'GS';
  if (/super[- ]?g(?!\p{L})/u.test(t) || word('sg')) return 'SG';
  if (t.includes('slalom') || word('sl')) return 'SL';
  return /fri ?åkning/.test(t) ? 'FREE' : 'OTHER';
}

const dayNumber = (date) => Date.parse(date) / 86400000;

/** Pass att koppla till: samma dag först, annars de närmaste tre dagarna. */
export const linkCandidates = (sessions, date) => sessions
  .map((s) => [Math.abs(dayNumber(s.date) - dayNumber(date)), s])
  .filter(([days]) => days <= 3)
  .sort(([a, s], [b, t]) => a - b || s.start.localeCompare(t.start))
  .map(([, s]) => s);

/** T.ex. "Anna Svensson – SL 2026-12-18 – åk 3". Högst 100 tecken. */
export function videoTitle(racer, session, runNumber) {
  const name = racer ? `${racer.firstName} ${racer.lastName}`.trim() : 'Okänd åkare';
  const discipline = { FREE: 'Fri åkning ', OTHER: '' }[session.discipline] ?? `${session.discipline} `;
  return [name, discipline + session.date, runNumber && `åk ${runNumber}`].filter(Boolean).join(' – ').slice(0, 100);
}

export const videoDescription = (session) => ['Inspelad med AlpineCam', session.location,
  ['SL', 'GS', 'SG'].includes(session.discipline) && DISCIPLINES[session.discipline].code, session.date].filter(Boolean).join(' · ');

/** Felkoder som gäller alla klipp till nästa dygn: kanalens gräns för antal videor, och appens kvot hos YouTube. */
export const isDailyLimit = (reason) => ['uploadLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded'].includes(reason);

/** Vad som ska hända med klippets film: null, 'create', 'update' eller 'delete'. */
export function videoAction(clip, racer) {
  const wanted = clip.youtubeId && racer?.sslkId;
  if (!clip.sslkVideoId) return wanted ? 'create' : null;
  if (!wanted) return 'delete';
  return clip.sslkNeedsUpdate ? 'update' : null;
}

/** Analysen som den ska se ut i SSLK Coachen, eller null om klippet inte ska ha någon film där. */
export const wantedAnalysis = (analysis, clip, racer, session, videoId = clip.sslkVideoId) =>
  (clip.youtubeId && racer?.sslkId ? {
    videoId: videoId ?? '', riderId: racer.sslkId, sessionId: session.sslkSessionId ?? '',
    date: session.date, imageId: analysis.imageId ?? '', note: analysis.text,
  } : null);

/** Sparas när analysen har skickats. Skiljer den sig sedan skickas analysen igen. */
export const fingerprint = (w) => [w.videoId, w.riderId, w.sessionId, w.date, w.imageId, w.note].join('\n');

export function analysisAction(wanted, analysis) {
  if (!wanted) return analysis.sslkId ? 'delete' : null;
  if (!analysis.sslkId) return 'create';
  return fingerprint(wanted) === analysis.sslkSent ? null : 'update';
}

/** Klippets film. Har den lagts tillbaka med ett nytt id hittas den på YouTube-videon och åkaren. */
export const findVideo = (videos, clip, riderId) =>
  (videos.find((v) => v.id === clip.sslkVideoId)
    ?? videos.find((v) => v.youtubeId === clip.youtubeId && v.riderIds.includes(riderId)))?.id ?? null;

/** Läser ut video-id ur en YouTube-länk eller ett id. Null om det inte går. */
export function parseYoutubeId(input) {
  const s = input.trim();
  const valid = (id) => (/^[A-Za-z0-9_-]{11}$/.test(id ?? '') ? id : null);
  if (valid(s)) return s;
  let url;
  try { url = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  if (host === 'youtu.be') return valid(url.pathname.split('/')[1]);
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  return valid(url.searchParams.get('v') ?? url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/)?.[1]);
}

export const youtubeUrl = (id) => `https://youtu.be/${id}`;
