import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as d from '../js/domain.js';
import { recordedAt } from '../js/mp4.js';
import { build } from '../tools/version.js';

const video = (id, racerId, startedAt) => ({ id, racerId, startedAt, type: 'video' });
const photo = (id, racerId, startedAt) => ({ id, racerId, startedAt, type: 'photo' });
const runs = (clips) => Object.fromEntries(d.assignRuns(clips));

test('åknummer räknas per åkare i tidsordning', () => {
  assert.deepEqual(runs([video(1, 10, 100), video(2, 20, 110), video(3, 10, 120), video(4, 10, 90)]), { 1: 2, 2: 1, 3: 3, 4: 1 });
});

test('foto får numret på åket det togs under', () => {
  assert.deepEqual(runs([photo(1, 10, 50), video(2, 10, 100), photo(3, 10, 105), video(4, 10, 200)]), { 1: 1, 2: 1, 3: 1, 4: 2 });
});

test('okänd åkare får inget åknummer', () => {
  assert.deepEqual(runs([video(1, null, 1)]), { 1: null });
});

test('filnamn', () => {
  const startedAt = new Date(2026, 11, 18, 10, 15, 12).getTime();
  const racer = { firstName: 'Åsa', lastName: 'Östberg' };
  assert.equal(d.clipFileName({ startedAt, racer, runNumber: 3, ext: 'mp4' }), '2026-12-18_Ostberg-Asa_ak03_101512.mp4');
  assert.equal(d.clipFileName({ startedAt, racer: null, runNumber: null, ext: 'mov' }), '2026-12-18_okand_101512.mov');
  assert.equal(d.sanitize(' André  Löf! '), 'Andre-Lof');
  assert.equal(d.extension('video/quicktime'), 'mov');
  assert.equal(d.extension('video/mp4;codecs=avc1'), 'mp4');
});

test('CSV tål att skrivas och läsas tillbaka', () => {
  const racers = [{ firstName: 'Anna "Ann"', lastName: 'Svensson, Berg', club: 'SSLK', groups: ['U14', 'U16'], birthYear: 2013 }];
  assert.deepEqual(d.parseCsv(d.writeCsv(racers)), { racers, badLines: [] });
});

test('CSV från svenska Excel, med felaktiga rader', () => {
  const { racers, badLines } = d.parseCsv('\uFEFFFörnamn;Efternamn;Klubb;Grupp;Födelseår\r\nBo;Lind;SSLK;U14;\r\n;;SSLK;;\r\nEva;Ek;;;tolv\r\n');
  assert.deepEqual(racers, [{ firstName: 'Bo', lastName: 'Lind', club: 'SSLK', groups: ['U14'], birthYear: null }]);
  assert.deepEqual(badLines, [3, 4]);
});

test('nästa åkare går runt, okänd ligger kvar', () => {
  assert.equal(d.nextRacer([1, 2], 1), 2);
  assert.equal(d.nextRacer([1, 2], 2), 1);
  assert.equal(d.nextRacer([1, 2], null), null);
});

test('passen delas upp i dagens, kommande och tidigare', () => {
  const s = (id, date, startTime) => ({ id, date, startTime });
  const { today, upcoming, past } = d.splitSessions([s(1, '2026-12-20'), s(2, '2026-12-28'), s(3, '2026-12-24', '14:00'),
    s(4, '2026-12-26'), s(5, '2026-12-22'), s(6, '2026-12-24', '09:00')], '2026-12-24');
  assert.deepEqual([today, upcoming, past].map((list) => list.map((x) => x.id)), [[6, 3], [4, 2], [5, 1]]);
});

test('startordningen behålls när deltagarna ändras', () => {
  const racers = [{ id: 1, lastName: 'Ö' }, { id: 2, lastName: 'B' }, { id: 3, lastName: 'A' }, { id: 4, lastName: 'C' }].map((r) => ({ firstName: '', ...r }));
  assert.deepEqual(d.mergeStartOrder([1, 4], [1, 2, 3], racers), [1, 3, 2]);
  assert.deepEqual(d.moveInOrder([1, 2, 3], 3, -1), [1, 3, 2]);
  assert.deepEqual(d.moveInOrder([1, 2, 3], 1, -1), [1, 2, 3]);
});

const box = (type, body) => {
  const b = Buffer.alloc(8 + body.length);
  b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1'); Buffer.from(body).copy(b, 8);
  return b;
};

test('inspelningstid ur filmen: Apples tid går före filhuvudets', async () => {
  const mvhd = Buffer.alloc(100);
  const at = Date.UTC(2026, 11, 24, 9, 0, 0);
  mvhd.writeUInt32BE(at / 1000 + 2082844800, 4);
  const file = (...extra) => new Blob([box('ftyp', Buffer.alloc(8)), box('mdat', Buffer.alloc(50)), box('moov', Buffer.concat([box('mvhd', mvhd), ...extra]))]);
  assert.equal(await recordedAt(file()), at);
  const apple = box('meta', Buffer.from('com.apple.quicktime.creationdate....2026-12-24T09:15:12+0100'));
  assert.equal(await recordedAt(file(apple)), Date.UTC(2026, 11, 24, 8, 15, 12));
  assert.equal(await recordedAt(new Blob(['inte en film alls'])), null);
});

test('versionen är uppdaterad (kör npm run version)', () => {
  for (const [file, content] of Object.entries(build())) assert.equal(content, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
});
