import { autoSync, dismissSession, isLoggedIn, pending } from './coachen.js';
import * as db from './db.js';
import {
  DISCIPLINES, byName, formatDuration, fullName, isoDate, listName, moveInOrder, splitSessions,
} from './domain.js';
import { importFile } from './media.js';
import { coachenPanel, syncButton, youtubePanel } from './panels.js';
import {
  blobImage, confirmDialog, dot, field, filePicker, formatDate, formatTime, h, header, racerChips, tabs, toast,
} from './ui.js';

const STATUS = { PLANNED: 'Planerat', ONGOING: 'Pågår', FINISHED: 'Avslutat' };
const UPCOMING_SHOWN = 3;

const whenOf = (s) => [formatDate(s.date), s.startTime].filter(Boolean).join(' ');

/** Passets deltagare i startordning. */
export async function participantsOf(session) {
  const byId = new Map((await db.all('racers')).map((r) => [r.id, r]));
  return session.racerIds.map((id) => byId.get(id)).filter(Boolean);
}

/** Ger en funktion från åkare till färgen på åkarens första grupp. */
export async function groupColors() {
  const colors = new Map((await db.all('groups')).map((g) => [g.name, g.color]));
  return (racer) => colors.get(racer.groups[0]) ?? null;
}

export const groupsByName = async () => (await db.all('groups')).sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }));

const newSession = () => ({ date: isoDate(Date.now()), location: '', discipline: 'FREE', note: '', status: 'PLANNED' });

let showAllUpcoming = false;

export async function homeView({ signal, redraw }) {
  const [sessions, clips, allRacers, groups] = await Promise.all([db.all('sessions'), db.all('clips'), db.all('racers'), groupsByName()]);
  const racers = allRacers.filter((r) => !r.archived);
  const start = async (selection) => {
    const id = await db.saveSession(null, { ...newSession(), status: 'ONGOING' }, selection.map((r) => r.id));
    location.hash = `#/pass/${id}`;
  };
  const clipCount = (id) => clips.filter((c) => c.sessionId === id && c.status === 'done').length;
  const card = (s) => h('li', {}, h('a', { href: `#/pass/${s.id}` },
    h('strong', {}, whenOf(s)),
    s.sslkImported && s.sslkSessionTitle && h('span', {}, s.sslkSessionTitle),
    h('small', {}, [s.location, DISCIPLINES[s.discipline].label, STATUS[s.status], `${s.racerIds.length} åkare`, `${clipCount(s.id)} klipp`].filter(Boolean).join(' · '))));
  const section = (title, list, more) => list.length > 0 && h('section', {},
    h('h2', { className: 'pad' }, title), h('ul', { className: 'list' }, list.map(card)), more);

  const { today, upcoming, past } = splitSessions(sessions, isoDate(Date.now()));
  const toggleUpcoming = upcoming.length > UPCOMING_SHOWN && h('div', { className: 'pad' },
    h('button', { className: 'wide', onclick: () => { showAllUpcoming = !showAllUpcoming; redraw(); } },
      showAllUpcoming ? 'Visa färre' : `Visa alla kommande (${upcoming.length})`));

  autoSync().then((changed) => { if (changed) redraw(); });
  // Appen kan ligga öppen till nästa dag.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) redraw(); }, { signal });

  return [
    header('AlpineCam', null, isLoggedIn() && syncButton('Hämta', { ariaLabel: 'Hämta åkare och pass från SSLK Coachen' }, redraw)),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Starta pass nu'),
      h('div', { className: 'chips' },
        h('button', { className: 'chip primary', onclick: () => start(racers) }, racers.length ? `Alla åkare (${racers.length})` : 'Utan åkare'),
        groups.map((g) => [g, racers.filter((r) => r.groups.includes(g.name))]).filter(([, members]) => members.length)
          .map(([g, members]) => h('button', { className: 'chip', onclick: () => start(members) }, dot(g.color), g.name))),
      racers.length === 0 && h('p', {}, 'Lägg gärna upp åkarna först, under ', h('a', { href: '#/akare' }, 'Åkare'), '.'),
      h('a', { href: '#/pass/nytt', className: 'button' }, 'Planera ett pass')),
    section('Idag', today),
    section('Kommande', showAllUpcoming ? upcoming : upcoming.slice(0, UPCOMING_SHOWN), toggleUpcoming),
    section('Tidigare', past),
  ].filter(Boolean);
}

export async function sessionEditView({ id }) {
  const [all, groups] = await Promise.all([db.all('racers'), groupsByName()]);
  const session = id ? await db.get('sessions', id) : { ...newSession(), racerIds: [] };
  if (!session) return null;
  const chosen = new Set(session.racerIds);
  const racers = all.filter((r) => !r.archived || chosen.has(r.id)).sort(byName);
  // Ett hämtat pass följer SSLK Coachen tills det startas.
  const readOnly = Boolean(session.sslkImported) && session.status === 'PLANNED';

  const count = h('h2');
  const countChosen = () => { count.textContent = `Deltagare (${[...boxes.values()].filter((b) => b.checked).length})`; };
  const boxes = new Map(racers.map((r) => [r.id, h('input', { type: 'checkbox', checked: chosen.has(r.id), onchange: countChosen })]));
  countChosen();
  const toggle = (members) => {
    const on = members.some((r) => !boxes.get(r.id).checked);
    for (const r of members) boxes.get(r.id).checked = on;
    countChosen();
  };
  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const picked = racers.filter((r) => boxes.get(r.id).checked).map((r) => r.id);
    const change = {
      ...(!readOnly && { date: f.get('date'), location: f.get('location').trim() }),
      discipline: f.get('discipline'), note: f.get('note').trim(),
    };
    const saved = await db.saveSession(id, id ? change : { ...newSession(), ...change }, picked);
    location.hash = `#/pass/${saved}`;
  };
  const active = racers.filter((r) => !r.archived);

  return [
    header(id ? 'Ändra pass' : 'Planera pass', id ? `#/pass/${id}` : '#/'),
    h('form', { className: 'pad stack', onsubmit: save },
      field('Datum', h('input', { type: 'date', name: 'date', value: session.date, required: true, disabled: readOnly })),
      field('Plats', h('input', { name: 'location', value: session.location, autocomplete: 'off', disabled: readOnly })),
      readOnly && h('p', { className: 'sub' }, 'Passet kommer från SSLK Coachen. Datum och plats ändras där.'),
      field('Disciplin', h('select', { name: 'discipline' }, Object.entries(DISCIPLINES).map(([key, d]) =>
        h('option', { value: key, selected: key === session.discipline }, d.label)))),
      field('Anteckning', h('textarea', { name: 'note', value: session.note, rows: 2 })),
      count,
      racers.length > 0 && h('div', { className: 'chips' },
        h('button', { type: 'button', className: 'chip', onclick: () => toggle(active) }, 'Alla'),
        groups.map((g) => [g, active.filter((r) => r.groups.includes(g.name))]).filter(([, members]) => members.length)
          .map(([g, members]) => h('button', { type: 'button', className: 'chip', onclick: () => toggle(members) }, dot(g.color), `${g.name} (${members.length})`))),
      racers.length === 0 && h('p', {}, 'Det finns inga åkare än.'),
      h('div', {}, racers.map((r) => h('label', { className: 'check' }, boxes.get(r.id), h('span', {}, listName(r)), h('small', {}, r.groups.join(', '))))),
      h('button', { className: 'primary sticky' }, 'Spara')),
  ];
}

/** Fliken som visades senast i ett pass, så att den ligger kvar när vyn ritas om. */
let shownTab = { session: null, tab: 0 };

export async function sessionView({ id, signal, redraw }) {
  const session = await db.get('sessions', id);
  if (!session) return null;
  const clips = (await db.clipsOf(id)).filter((c) => c.status === 'done').sort((a, b) => a.startedAt - b.startedAt);
  const racers = new Map((await db.all('racers')).map((r) => [r.id, r]));
  const analyzed = new Set((await db.all('analyses')).map((a) => a.clipId));
  const toPublish = await pending(session, clips);
  const untagged = clips.filter((c) => c.racerId == null).length;
  if (shownTab.session !== id) shownTab = { session: id, tab: 0 };

  const importAll = async (files) => {
    let failed = 0;
    if (session.status === 'PLANNED') await db.update('sessions', id, { status: 'ONGOING' });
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
  const published = (list) => (list.some((c) => c.sslkVideoId) ? ' Det som är publicerat i SSLK Coachen ligger kvar där.' : '');
  const remove = async () => {
    const text = clips.length
      ? `Passet, dess ${clips.length} klipp och analyserna av dem raderas från appen.${published(clips)}`
      : 'Passet raderas.';
    if (!await confirmDialog(text, 'Radera')) return;
    dismissSession(session);
    await db.deleteSession(id);
    location.hash = '#/';
  };
  const setStatus = async (status) => { await db.update('sessions', id, { status }); redraw(); };

  // ---------- Klippen ----------

  const groups = new Map();
  for (const c of clips) {
    const key = racers.has(c.racerId) ? c.racerId : null;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const order = [...groups.keys()].sort((a, b) =>
    (a == null) - (b == null) || (a == null ? 0 : byName(racers.get(a), racers.get(b))));

  const selected = new Set();
  let selecting = false;
  const deleteButton = h('button', { className: 'danger', onclick: async () => {
    const list = clips.filter((c) => selected.has(c.id));
    if (!await confirmDialog(`${list.length} klipp och analyserna av dem raderas från appen.${published(list)}`, 'Radera')) return;
    for (const c of list) await db.deleteClip(c.id);
    redraw();
  } });
  const selectBar = h('div', { className: 'pad row select-bar', hidden: true },
    h('button', { onclick: () => select(false) }, 'Avbryt'), deleteButton);
  const selectButton = h('button', { className: 'wide', onclick: () => select(true) }, 'Markera flera');
  const badges = (c) => [
    analyzed.has(c.id) && 'Analys', c.youtubeId && 'YouTube',
    c.sslkVideoId && (toPublish.changed.has(c.id) ? 'Ändrad, publiceras igen' : 'I SSLK Coachen'),
  ].filter(Boolean).join(' · ');
  const tiles = new Map(clips.map((c) => [c.id, h('a', {
    href: `#/klipp/${c.id}`,
    onclick: (e) => {
      if (!selecting) return;
      e.preventDefault();
      if (!selected.delete(c.id)) selected.add(c.id);
      showSelection();
    },
  },
  c.thumb ? blobImage(c.thumb, '', 'thumb') : h('div', { className: 'thumb' }),
  h('small', {}, [c.runNumber && `Åk ${c.runNumber}`, formatTime(c.startedAt), c.type === 'photo' ? 'Foto' : formatDuration(c.durationMs)].filter(Boolean).join(' · ')),
  badges(c) && h('small', { className: 'badge' }, badges(c)))]));

  function showSelection() {
    selectBar.hidden = !selecting;
    selectButton.hidden = selecting;
    deleteButton.textContent = `Radera (${selected.size})`;
    deleteButton.disabled = selected.size === 0;
    for (const [clipId, tile] of tiles) {
      if (selecting) tile.setAttribute('aria-pressed', String(selected.has(clipId))); else tile.removeAttribute('aria-pressed');
      if (selecting) tile.setAttribute('role', 'button'); else tile.removeAttribute('role');
    }
  }
  function select(on) {
    selecting = on;
    selected.clear();
    showSelection();
  }

  const clipList = [
    ...order.map((key) => h('section', {},
      h('h2', { className: 'pad' }, key == null ? 'Okänd åkare' : fullName(racers.get(key))),
      h('ul', { className: 'clips' }, groups.get(key).map((c) => h('li', {}, tiles.get(c.id)))))),
    clips.length === 0 ? h('p', { className: 'pad' }, 'Inga klipp i passet än.') : h('div', { className: 'pad' }, selectButton),
    selectBar,
  ];

  // ---------- Startordningen ----------

  let startOrder = session.racerIds.filter((r) => racers.has(r));
  const orderList = h('ol', { className: 'order' });
  const move = async (racerId, delta) => {
    startOrder = moveInOrder(startOrder, racerId, delta);
    showOrder();
    await db.update('sessions', id, { racerIds: startOrder });
  };
  function showOrder() {
    orderList.replaceChildren(...startOrder.map((racerId, i) => h('li', {},
      h('span', {}, `${i + 1}. ${fullName(racers.get(racerId))}`),
      h('button', { ariaLabel: 'Flytta upp', disabled: i === 0, onclick: () => move(racerId, -1) }, '↑'),
      h('button', { ariaLabel: 'Flytta ned', disabled: i === startOrder.length - 1, onclick: () => move(racerId, 1) }, '↓'))));
  }
  showOrder();

  return [
    header(whenOf(session), '#/', h('a', { href: `#/pass/${id}/andra`, className: 'action' }, 'Ändra')),
    h('p', { className: 'pad sub' }, [session.location, DISCIPLINES[session.discipline].label, STATUS[session.status], session.note].filter(Boolean).join(' · ')),
    h('div', { className: 'pad stack' },
      h('a', { href: `#/pass/${id}/kamera`, className: 'button primary big' }, 'Filma'),
      filePicker({ label: 'Hämta klipp från Bilder', accept: 'video/*,image/*', multiple: true, onFiles: importAll }),
      untagged > 0 && h('a', { href: `#/pass/${id}/tagga`, className: 'button warn' }, `Välj åkare för ${untagged} klipp`)),
    youtubePanel(session, clips, { signal, redraw }),
    await coachenPanel(session, toPublish, { signal, redraw }),
    ...tabs(shownTab.tab, (tab) => { shownTab.tab = tab; }, [
      [`Klipp (${clips.length})`, clipList],
      [`Deltagare (${startOrder.length})`, startOrder.length ? orderList : h('p', { className: 'pad' }, 'Inga deltagare. Lägg till dem med Ändra.')],
    ]),
    h('div', { className: 'pad row' },
      session.status === 'FINISHED'
        ? h('button', { onclick: () => setStatus('ONGOING') }, 'Öppna passet igen')
        : h('button', { onclick: () => setStatus('FINISHED') }, 'Avsluta passet'),
      h('button', { className: 'danger', onclick: remove }, 'Radera passet')),
  ].filter(Boolean);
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
    h('div', { className: 'pad' }, racerChips(await participantsOf(session), undefined, choose, await groupColors())),
  ];
}
