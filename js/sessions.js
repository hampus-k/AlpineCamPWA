import * as db from './db.js';
import { DISCIPLINES, byName, formatDuration, fullName, isoDate, listName, sortSessions } from './domain.js';
import { importFile } from './media.js';
import { confirmDialog, field, filePicker, formatDate, formatTime, h, header, racerChips, toast } from './ui.js';

const STATUS = { PLANNED: 'Planerat', ONGOING: 'Pågår', FINISHED: 'Avslutat' };

export const titleOf = (s) => [formatDate(s.date), s.location].filter(Boolean).join(' · ');

/** Passets deltagare i startordning. */
export async function participantsOf(session) {
  const byId = new Map((await db.all('racers')).map((r) => [r.id, r]));
  return session.racerIds.map((id) => byId.get(id)).filter(Boolean);
}

const newSession = (racers) => ({
  date: isoDate(Date.now()), location: '', discipline: 'FREE', note: '', status: 'PLANNED',
  racerIds: racers.map((r) => r.id),
});

export async function homeView() {
  const [sessions, clips, allRacers] = await Promise.all([db.all('sessions'), db.all('clips'), db.all('racers')]);
  const racers = allRacers.filter((r) => !r.archived).sort(byName);
  const groups = [...new Set(racers.flatMap((r) => r.groups))].sort((a, b) => a.localeCompare(b, 'sv', { numeric: true }));
  const start = async (selection) => {
    const id = await db.put('sessions', { ...newSession(selection), status: 'ONGOING' });
    location.hash = `#/pass/${id}`;
  };
  const clipCount = (id) => clips.filter((c) => c.sessionId === id).length;

  return [
    header('AlpineCam'),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Starta pass nu'),
      h('div', { className: 'chips' },
        h('button', { className: 'chip primary', onclick: () => start(racers) }, racers.length ? `Alla åkare (${racers.length})` : 'Utan åkare'),
        groups.map((g) => h('button', { className: 'chip', onclick: () => start(racers.filter((r) => r.groups.includes(g))) }, g))),
      racers.length === 0 && h('p', {}, 'Lägg gärna upp åkarna först, under ', h('a', { href: '#/akare' }, 'Åkare'), '.'),
      h('a', { href: '#/pass/nytt', className: 'button' }, 'Planera ett pass')),
    h('ul', { className: 'list' }, sortSessions(sessions, isoDate(Date.now())).map((s) => h('li', {},
      h('a', { href: `#/pass/${s.id}` },
        h('strong', {}, titleOf(s)),
        h('small', {}, [DISCIPLINES[s.discipline].label, STATUS[s.status], `${clipCount(s.id)} klipp`, `${s.racerIds.length} åkare`].join(' · ')))))),
  ];
}

export async function sessionEditView({ id }) {
  const all = (await db.all('racers')).sort(byName);
  const session = id ? await db.get('sessions', id) : newSession([]);
  if (!session) return null;
  const chosen = new Set(session.racerIds);
  const racers = all.filter((r) => !r.archived || chosen.has(r.id));
  const groups = [...new Set(racers.flatMap((r) => r.groups))].sort((a, b) => a.localeCompare(b, 'sv', { numeric: true }));

  const boxes = new Map(racers.map((r) => [r.id, h('input', { type: 'checkbox', checked: chosen.has(r.id) })]));
  const toggle = (members) => {
    const on = members.some((r) => !boxes.get(r.id).checked);
    for (const r of members) boxes.get(r.id).checked = on;
  };
  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const picked = racers.filter((r) => boxes.get(r.id).checked).map((r) => r.id);
    const change = {
      date: f.get('date'), location: f.get('location').trim(), discipline: f.get('discipline'),
      note: f.get('note').trim(), racerIds: picked,
    };
    const saved = id ? (await db.update('sessions', id, change), id) : await db.put('sessions', { ...session, ...change });
    location.hash = `#/pass/${saved}`;
  };

  return [
    header(id ? 'Ändra pass' : 'Planera pass', id ? `#/pass/${id}` : '#/'),
    h('form', { className: 'pad stack', onsubmit: save },
      field('Datum', h('input', { type: 'date', name: 'date', value: session.date, required: true })),
      field('Plats', h('input', { name: 'location', value: session.location, autocomplete: 'off' })),
      field('Disciplin', h('select', { name: 'discipline' }, Object.entries(DISCIPLINES).map(([key, d]) =>
        h('option', { value: key, selected: key === session.discipline }, d.label)))),
      field('Anteckning', h('input', { name: 'note', value: session.note, autocomplete: 'off' })),
      h('h2', {}, 'Deltagare'),
      racers.length > 0 && h('div', { className: 'chips' },
        h('button', { type: 'button', className: 'chip', onclick: () => toggle(racers) }, 'Alla'),
        groups.map((g) => h('button', { type: 'button', className: 'chip', onclick: () => toggle(racers.filter((r) => r.groups.includes(g))) }, g))),
      racers.length === 0 && h('p', {}, 'Det finns inga åkare än.'),
      h('div', {}, racers.map((r) => h('label', { className: 'check' }, boxes.get(r.id), h('span', {}, listName(r)), h('small', {}, r.groups.join(', '))))),
      h('button', { className: 'primary sticky' }, 'Spara')),
  ];
}

export async function sessionView({ id, signal, redraw }) {
  const session = await db.get('sessions', id);
  if (!session) return null;
  const clips = (await db.clipsOf(id)).filter((c) => c.status === 'done').sort((a, b) => a.startedAt - b.startedAt);
  const byId = new Map((await db.all('racers')).map((r) => [r.id, r]));
  const untagged = clips.filter((c) => c.racerId == null).length;

  const importAll = async (files) => {
    let failed = 0;
    for (const [i, file] of files.entries()) {
      toast(`Sparar ${i + 1} av ${files.length}. Håll appen öppen.`, null, 600000);
      try {
        await importFile(file, { sessionId: id, racerId: null, source: 'bilder' });
      } catch (e) {
        console.error(e);
        failed++;
        if (e?.name === 'QuotaExceededError') { failed += files.length - i - 1; break; }
      }
    }
    toast(failed ? `${failed} av ${files.length} gick inte att spara. Kontrollera ledigt utrymme.` : `${files.length} klipp hämtade.`);
    if (failed < files.length && !signal.aborted) location.hash = `#/pass/${id}/tagga`;
  };
  const remove = async () => {
    if (!await confirmDialog(clips.length ? `Passet och dess ${clips.length} klipp raderas från appen.` : 'Passet raderas.', 'Radera')) return;
    await db.deleteSession(id);
    location.hash = '#/';
  };
  const setStatus = async (status) => { await db.update('sessions', id, { status }); redraw(); };

  const groups = new Map();
  for (const c of clips) {
    const key = byId.has(c.racerId) ? c.racerId : null;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const order = [...groups.keys()].sort((a, b) =>
    (a == null) - (b == null) || (a == null ? 0 : byName(byId.get(a), byId.get(b))));

  return [
    header(titleOf(session), '#/', h('a', { href: `#/pass/${id}/andra`, className: 'action' }, 'Ändra')),
    h('p', { className: 'pad sub' }, [DISCIPLINES[session.discipline].label, STATUS[session.status], `${session.racerIds.length} åkare`, session.note].filter(Boolean).join(' · ')),
    h('div', { className: 'pad stack' },
      h('a', { href: `#/pass/${id}/kamera`, className: 'button primary big' }, 'Filma'),
      filePicker({ label: 'Hämta klipp från Bilder', accept: 'video/*,image/*', multiple: true, onFiles: importAll }),
      untagged > 0 && h('a', { href: `#/pass/${id}/tagga`, className: 'button warn' }, `Välj åkare för ${untagged} klipp`)),
    ...order.map((key) => h('section', {},
      h('h2', { className: 'pad' }, key == null ? 'Okänd åkare' : fullName(byId.get(key))),
      h('ul', { className: 'clips' }, groups.get(key).map(clipTile)))),
    clips.length === 0 && h('p', { className: 'pad' }, 'Inga klipp i passet än.'),
    h('div', { className: 'pad row' },
      session.status === 'FINISHED'
        ? h('button', { onclick: () => setStatus('ONGOING') }, 'Öppna passet igen')
        : h('button', { onclick: () => setStatus('FINISHED') }, 'Avsluta passet'),
      h('button', { className: 'danger', onclick: remove }, 'Radera passet')),
  ].filter(Boolean);
}

function clipTile(c) {
  const label = [c.runNumber && `Åk ${c.runNumber}`, formatTime(c.startedAt), c.type === 'photo' ? 'Foto' : formatDuration(c.durationMs)].filter(Boolean).join(' · ');
  return h('li', {}, h('a', { href: `#/klipp/${c.id}` }, thumb(c), h('small', {}, label)));
}

function thumb(c) {
  if (!c.thumb) return h('div', { className: 'thumb' });
  const url = URL.createObjectURL(c.thumb);
  const done = () => URL.revokeObjectURL(url);
  return h('img', { className: 'thumb', src: url, alt: '', onload: done, onerror: done });
}

/** Spelar otaggade klipp ett i taget. Ett tryck på åkaren sparar och går vidare till nästa klipp. */
export async function tagView({ id, signal, redraw }) {
  const session = await db.get('sessions', id);
  if (!session) return null;
  const back = `#/pass/${id}`;
  const skipped = tagView.skipped ??= new Set();
  const left = (await db.clipsOf(id)).filter((c) => c.status === 'done' && c.racerId == null && !skipped.has(c.id))
    .sort((a, b) => a.startedAt - b.startedAt);
  const clip = left[0];
  if (!clip) {
    skipped.clear();
    return [header('Klart', back), h('div', { className: 'pad stack' }, h('p', {}, 'Alla klipp är genomgångna.'),
      h('a', { href: back, className: 'button primary' }, 'Till passet'))];
  }
  const url = URL.createObjectURL(await db.clipBlob(clip));
  signal.addEventListener('abort', () => URL.revokeObjectURL(url));
  const media = clip.type === 'photo'
    ? h('img', { src: url, alt: 'Foto att märka' })
    : h('video', { src: url, muted: true, autoplay: true, loop: true, playsInline: true, controls: true });

  const choose = async (racerId) => {
    if (racerId == null) skipped.add(clip.id);
    else await db.updateClip(clip.id, { racerId });
    redraw();
  };
  return [
    header(left.length === 1 ? 'Vem åker? Sista klippet' : `Vem åker? ${left.length} klipp kvar`, back),
    h('div', { className: 'player' }, media),
    h('p', { className: 'pad sub' }, clip.timeKnown ? `Filmat ${formatTime(clip.startedAt)}` : 'Filen saknar inspelningstid, så ordningen kan vara fel.'),
    h('div', { className: 'pad' }, racerChips(await participantsOf(session), undefined, choose)),
  ];
}
