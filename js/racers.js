import { isLoggedIn } from './coachen.js';
import * as db from './db.js';
import { byName, fullName, isoDate, listName, parseCsv, splitGroups, writeCsv } from './domain.js';
import { shareFile } from './media.js';
import { syncButton } from './panels.js';
import { groupsByName } from './sessions.js';
import { confirmDialog, dot, field, filePicker, h, header, tabs, toast } from './ui.js';

/** Sökningen och fliken ligger kvar när man öppnar en åkare och går tillbaka. */
const filter = { tab: 0, query: '', group: null, archived: false };

export async function racersView({ redraw }) {
  const [racers, groups] = await Promise.all([db.all('racers'), groupsByName()]);
  racers.sort(byName);
  if (!groups.some((g) => g.name === filter.group)) filter.group = null;
  const colors = new Map(groups.map((g) => [g.name, g.color]));

  const list = h('ul', { className: 'list' });
  const search = h('input', {
    type: 'search', placeholder: 'Sök namn', ariaLabel: 'Sök namn', value: filter.query,
    oninput: () => { filter.query = search.value; draw(); },
  });
  const chips = h('div', { className: 'chips' });
  const archived = h('input', { type: 'checkbox', checked: filter.archived, onchange: () => { filter.archived = archived.checked; draw(); } });

  function draw() {
    const chip = (name, label, color) => h('button', {
      className: 'chip', ariaPressed: String(filter.group === name), onclick: () => { filter.group = name; draw(); },
    }, color && dot(color), label);
    chips.replaceChildren(chip(null, 'Alla'), ...groups.map((g) => chip(g.name, g.name, g.color)));
    const q = filter.query.trim().toLowerCase();
    const hits = racers.filter((r) => (filter.archived || !r.archived)
      && (!filter.group || r.groups.includes(filter.group))
      && `${fullName(r)} ${listName(r)}`.toLowerCase().includes(q));
    list.replaceChildren(...hits.map((r) => h('li', {}, h('a', { href: `#/akare/${r.id}` },
      h('strong', {}, listName(r)),
      h('small', {}, r.groups.map((g) => [dot(colors.get(g)), `${g}  `]),
        [r.sslkId && 'SSLK', !(r.sslkId && r.club === 'SSLK') && r.club, r.birthYear, r.archived && 'Arkiverad']
          .filter(Boolean).map((text) => `· ${text} `))))));
    if (!hits.length && racers.length) list.replaceChildren(h('li', { className: 'pad' }, 'Ingen åkare matchar.'));
  }
  draw();

  const importCsv = async ([file]) => {
    const { racers: rows, badLines } = parseCsv(await file.text());
    const { added, updated } = await db.importRacers(rows);
    toast(`${added} nya och ${updated} uppdaterade.${badLines.length ? ` Rad ${badLines.join(', ')} gick inte att läsa.` : ''}`);
    redraw();
  };
  const exportCsv = () => shareFile(new File([writeCsv(racers.filter((r) => !r.archived))], `akare_${isoDate(Date.now())}.csv`, { type: 'text/csv' }))
    .catch(() => toast('Det gick inte att dela filen.'));

  const racerPage = [
    h('div', { className: 'pad stack' },
      h('a', { href: '#/akare/ny', className: 'button primary' }, 'Ny åkare'),
      racers.length > 0 && search,
      groups.length > 0 && chips,
      racers.some((r) => r.archived) && h('label', { className: 'check' }, archived, h('span', {}, 'Visa arkiverade'))),
    list,
    racers.length === 0 && h('p', { className: 'pad' }, 'Inga åkare än. Lägg till en, eller importera samma CSV-fil som i Android-appen.'),
    h('div', { className: 'pad row' },
      isLoggedIn() && syncButton('Hämta från SSLK Coachen', {}, redraw),
      filePicker({ label: 'Importera CSV', accept: '.csv,text/csv,text/plain', onFiles: importCsv }),
      racers.length > 0 && h('button', { onclick: exportCsv }, 'Exportera CSV')),
  ];
  const memberCount = (g) => racers.filter((r) => !r.archived && r.groups.includes(g.name)).length;
  const groupPage = [
    h('div', { className: 'pad stack' }, h('a', { href: '#/grupp/ny', className: 'button primary' }, 'Ny grupp')),
    h('ul', { className: 'list' }, groups.map((g) => h('li', {}, h('a', { href: `#/grupp/namn/${encodeURIComponent(g.name)}` },
      h('strong', {}, dot(g.color), g.name),
      h('small', {}, [`${memberCount(g)} åkare`, g.club].filter(Boolean).join(' · ')))))),
    groups.length === 0 && h('p', { className: 'pad' }, 'Inga grupper än.'),
  ];
  return [header('Åkare'), ...tabs(filter.tab, (tab) => { filter.tab = tab; }, [['Åkare', racerPage], ['Grupper', groupPage]])];
}

const input = (name, value, props) => h('input', { name, value, autocomplete: 'off', ...props });

export async function racerEditView({ id }) {
  const racer = id ? await db.get('racers', id) : { firstName: '', lastName: '', club: '', groups: [], birthYear: null, archived: false };
  if (!racer) return null;
  if (racer.sslkId) {
    return [
      header(fullName(racer), '#/akare'),
      h('div', { className: 'pad stack' },
        h('p', {}, [racer.groups.join(', '), racer.club, racer.archived && 'Arkiverad'].filter(Boolean).join(' · ')),
        h('p', { className: 'sub' }, 'Åkaren kommer från SSLK Coachen. Namn och grupp ändras där.')),
    ];
  }
  const boxes = (await groupsByName()).map((g) => [g, h('input', { type: 'checkbox', checked: racer.groups.includes(g.name) })]);

  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const text = (name) => f.get(name).trim();
    if (!text('firstName') && !text('lastName')) { toast('Skriv ett namn.'); return; }
    await db.saveRacer({
      ...racer, firstName: text('firstName'), lastName: text('lastName'), club: text('club'),
      groups: [...boxes.filter(([, box]) => box.checked).map(([g]) => g.name), ...splitGroups(text('newGroup'))],
      birthYear: Number(text('birthYear')) || null,
    });
    location.hash = '#/akare';
  };
  const archive = async () => {
    if (!racer.archived && !await confirmDialog('Åkaren visas inte i nya pass, men finns kvar på gamla klipp.', 'Arkivera')) return;
    await db.update('racers', id, { archived: !racer.archived });
    location.hash = '#/akare';
  };

  return [
    header(id ? 'Ändra åkare' : 'Ny åkare', '#/akare'),
    h('form', { className: 'pad stack', onsubmit: save },
      field('Förnamn', input('firstName', racer.firstName)),
      field('Efternamn', input('lastName', racer.lastName)),
      field('Klubb', input('club', racer.club)),
      field('Födelseår', input('birthYear', racer.birthYear ?? '', { inputMode: 'numeric', pattern: '(19|20)[0-9]{2}' })),
      h('h2', {}, 'Grupper'),
      boxes.length > 0 && h('div', {}, boxes.map(([g, box]) => h('label', { className: 'check' }, box, dot(g.color), h('span', {}, g.name)))),
      field('Lägg till i en ny grupp', input('newGroup', '')),
      h('button', { className: 'primary' }, 'Spara'),
      id && h('button', { type: 'button', onclick: archive }, racer.archived ? 'Ta tillbaka från arkivet' : 'Arkivera')),
  ];
}

export async function groupEditView({ args: [encoded] }) {
  const oldName = encoded && decodeURIComponent(encoded);
  const count = (await db.all('groups')).length;
  const group = oldName ? await db.get('groups', oldName) : { name: '', club: '', color: db.GROUP_COLORS[count % db.GROUP_COLORS.length] };
  if (!group) return null;

  const colors = h('div', { className: 'chips', role: 'group', ariaLabel: 'Färg' });
  let { color } = group;
  const showColors = () => colors.replaceChildren(...db.GROUP_COLORS.map((c, i) => {
    const b = h('button', { type: 'button', className: 'color', ariaLabel: `Färg ${i + 1}`, ariaPressed: String(c === color), onclick: () => { color = c; showColors(); } });
    b.style.setProperty('--color', c);
    return b;
  }));
  showColors();

  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const name = f.get('name').trim();
    if (!name) { toast('Skriv ett namn.'); return; }
    if (!await db.saveGroup({ ...group, name, club: f.get('club').trim(), color }, oldName)) { toast('Det finns redan en grupp med det namnet.'); return; }
    location.hash = '#/akare';
  };
  const remove = async () => {
    if (await db.deleteGroup(oldName)) location.hash = '#/akare';
    else toast('Gruppen har åkare. Flytta dem till en annan grupp först.');
  };

  return [
    header(oldName ? 'Ändra grupp' : 'Ny grupp', '#/akare'),
    h('form', { className: 'pad stack', onsubmit: save },
      field('Namn', input('name', group.name)),
      field('Klubb', input('club', group.club)),
      h('h2', {}, 'Färg'), colors,
      h('button', { className: 'primary' }, 'Spara'),
      oldName && h('button', { type: 'button', className: 'danger', onclick: remove }, 'Ta bort gruppen')),
  ];
}
