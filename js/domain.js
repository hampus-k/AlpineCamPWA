// Regler utan koppling till webbläsaren. Samma beteende som paketet `domain` i Android-appen.

export const DISCIPLINES = {
  SL: { label: 'SL', code: 'SL' },
  GS: { label: 'GS', code: 'GS' },
  SG: { label: 'SG', code: 'SG' },
  FREE: { label: 'Fri åkning', code: 'fri' },
  OTHER: { label: 'Övrigt', code: 'ovrigt' },
};

const pad = (n, len = 2) => String(n).padStart(len, '0');

export const isoDate = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const fullName = (r) => `${r.firstName} ${r.lastName}`.trim();
export const listName = (r) => [r.lastName, r.firstName].filter(Boolean).join(', ');
export const byName = (a, b) => listName(a).localeCompare(listName(b), 'sv');

/** Bara a–z, A–Z, 0–9 och bindestreck. Å, ä och ö blir a, a och o. */
export function sanitize(input) {
  return input.trim()
    .replace(/[æ]/g, 'a').replace(/[Æ]/g, 'A').replace(/[ø]/g, 'o').replace(/[Ø]/g, 'O')
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/[^A-Za-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** T.ex. `2026-12-18_Svensson-Anna_ak03_101512.mp4`. */
export function clipFileName({ startedAt, racer, runNumber, ext }) {
  const d = new Date(startedAt);
  const who = racer
    ? [sanitize(racer.lastName), sanitize(racer.firstName)].filter(Boolean).join('-') || 'okand'
    : 'okand';
  const parts = [isoDate(startedAt), who];
  if (runNumber != null) parts.push('ak' + pad(runNumber));
  parts.push(pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()));
  return `${parts.join('_')}.${ext}`;
}

export function extension(mime) {
  const type = mime.split(';')[0];
  return { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic' }[type]
    ?? (type.startsWith('image/') ? 'jpg' : 'mp4');
}

/**
 * Åknummer per klipp. Varje video är ett åk, i tidsordning från 1. En stillbild får numret på
 * det senaste åket före bilden, eller 1. Klipp utan åkare får null.
 */
export function assignRuns(clips) {
  const result = new Map();
  const runs = new Map();
  const sorted = [...clips].sort((a, b) =>
    a.startedAt - b.startedAt || (a.type !== 'video') - (b.type !== 'video') || a.id - b.id);
  for (const c of sorted) {
    if (c.racerId == null) { result.set(c.id, null); continue; }
    let run = runs.get(c.racerId) ?? 0;
    if (c.type === 'video') runs.set(c.racerId, ++run);
    result.set(c.id, Math.max(run, 1));
  }
  return result;
}

/** Nästa åkare i startordningen. Okänd åkare ligger kvar. */
export function nextRacer(ids, current) {
  const i = ids.indexOf(current);
  return i < 0 ? current : ids[(i + 1) % ids.length];
}

const CSV_HEADER = ['fornamn', 'efternamn', 'klubb', 'grupp', 'fodelsear'];

export function writeCsv(racers) {
  const quote = (v) => (/[,;"\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const rows = racers.map((r) => [r.firstName, r.lastName, r.club, r.groups.join('|'), String(r.birthYear ?? '')]);
  return [CSV_HEADER, ...rows].map((r) => r.map(quote).join(',') + '\n').join('');
}

/** Läser åkare ur CSV med komma eller semikolon. Flera grupper i en cell skiljs med `|`. */
export function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const first = lines.find((l) => l.trim()) ?? '';
  const count = (c) => first.split(c).length;
  const delimiter = count(';') > count(',') ? ';' : ',';
  const racers = [];
  const badLines = [];
  let headerChecked = false;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const cells = splitLine(line, delimiter).map((c) => c.trim());
    if (!headerChecked) {
      headerChecked = true;
      if (['fornamn', 'förnamn', 'first name', 'firstname', 'first_name'].includes(cells[0].toLowerCase())) return;
    }
    const [firstName, lastName = '', club = '', groups = '', year = ''] = cells;
    const birthYear = /^\d+$/.test(year) ? Number(year) : null;
    if ((!firstName && !lastName) || (year && !(birthYear >= 1900 && birthYear <= 2100))) {
      badLines.push(i + 1);
      return;
    }
    racers.push({ firstName, lastName, club, groups: splitGroups(groups, '|'), birthYear });
  });
  return { racers, badLines };
}

export const splitGroups = (text, separator = ',') =>
  [...new Set(text.split(separator).map((g) => g.trim()).filter(Boolean))];

function splitLine(line, delimiter) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted && c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === delimiter && !quoted) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export const formatPosition = (ms) => `${formatDuration(ms)},${pad(Math.floor((ms % 1000) / 10))}`;

export function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

/** Passen uppdelade för startsidan: dagens och kommande i tidsordning, tidigare med det senaste först. */
export function splitSessions(sessions, today) {
  const key = (s) => s.date + (s.startTime ?? '');
  const sorted = [...sessions].sort((a, b) => key(a).localeCompare(key(b)) || a.id - b.id);
  return {
    today: sorted.filter((s) => s.date === today),
    upcoming: sorted.filter((s) => s.date > today),
    past: sorted.filter((s) => s.date < today).reverse(),
  };
}

/** De valda åkarna: först de som redan har en plats i startordningen, sedan de nya i bokstavsordning. */
export function mergeStartOrder(current, chosen, racers) {
  const kept = current.filter((id) => chosen.includes(id));
  const added = racers.filter((r) => chosen.includes(r.id) && !kept.includes(r.id)).sort(byName);
  return [...kept, ...added.map((r) => r.id)];
}

/** Flyttar en åkare ett steg i startordningen. */
export function moveInOrder(ids, id, delta) {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  const result = [...ids];
  [result[from], result[to]] = [result[to], result[from]];
  return result;
}
