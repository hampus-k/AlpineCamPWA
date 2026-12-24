import * as db from './db.js';
import { byName, isoDate, listName, parseCsv, splitGroups, writeCsv } from './domain.js';
import { shareFile } from './media.js';
import { confirmDialog, field, filePicker, h, header, toast } from './ui.js';

export async function racersView({ redraw }) {
  const racers = (await db.all('racers')).sort(byName);
  const search = h('input', { type: 'search', placeholder: 'Sök namn eller grupp', ariaLabel: 'Sök', oninput: () => draw() });
  const list = h('ul', { className: 'list' });

  function draw() {
    const q = search.value.trim().toLowerCase();
    const hits = racers.filter((r) => `${r.firstName} ${r.lastName} ${r.groups.join(' ')}`.toLowerCase().includes(q));
    list.replaceChildren(...hits.map((r) => h('li', {}, h('a', { href: `#/akare/${r.id}` },
      h('strong', {}, listName(r)),
      h('small', {}, [r.groups.join(', '), r.club, r.archived && 'Arkiverad'].filter(Boolean).join(' · '))))));
  }
  draw();

  const importCsv = async ([file]) => {
    const { racers: rows, badLines } = parseCsv(await file.text());
    const { added, updated } = await db.importRacers(rows);
    toast(`${added} nya och ${updated} uppdaterade.${badLines.length ? ` Rad ${badLines.join(', ')} gick inte att läsa.` : ''}`);
    redraw();
  };
  const exportCsv = () => shareFile(new File([writeCsv(racers)], `akare_${isoDate(Date.now())}.csv`, { type: 'text/csv' }))
    .catch(() => toast('Det gick inte att dela filen.'));

  return [
    header('Åkare'),
    h('div', { className: 'pad stack' },
      h('a', { href: '#/akare/ny', className: 'button primary' }, 'Ny åkare'),
      racers.length > 0 && search),
    list,
    racers.length === 0 && h('p', { className: 'pad' }, 'Inga åkare än. Lägg till en, eller importera samma CSV-fil som i Android-appen.'),
    h('div', { className: 'pad row' },
      filePicker({ label: 'Importera CSV', accept: '.csv,text/csv,text/plain', onFiles: importCsv }),
      racers.length > 0 && h('button', { onclick: exportCsv }, 'Exportera CSV')),
  ].filter(Boolean);
}

export async function racerEditView({ id }) {
  const racer = id ? await db.get('racers', id) : { firstName: '', lastName: '', club: '', groups: [], birthYear: null, archived: false };
  if (!racer) return null;
  const known = [...new Set((await db.all('racers')).flatMap((r) => r.groups))].sort();
  const input = (name, value, props) => h('input', { name, value, autocomplete: 'off', ...props });

  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const text = (name) => f.get(name).trim();
    if (!text('firstName') && !text('lastName')) { toast('Skriv ett namn.'); return; }
    await db.put('racers', {
      ...racer, firstName: text('firstName'), lastName: text('lastName'), club: text('club'),
      groups: splitGroups(text('groups')), birthYear: Number(text('birthYear')) || null,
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
      field('Grupper, med komma emellan', input('groups', racer.groups.join(', '), { placeholder: known.join(', ') || 'U14' })),
      field('Födelseår', input('birthYear', racer.birthYear ?? '', { inputMode: 'numeric', pattern: '(19|20)[0-9]{2}' })),
      h('button', { className: 'primary' }, 'Spara'),
      id && h('button', { type: 'button', onclick: archive }, racer.archived ? 'Ta tillbaka från arkivet' : 'Arkivera')),
  ];
}
