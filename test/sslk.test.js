import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as sslk from '../js/sslk.js';

test('namn delas i förnamn och efternamn', () => {
  assert.deepEqual(['Anna Maria Svensson', 'Bo', '  '].map(sslk.splitName), [['Anna Maria', 'Svensson'], ['Bo', ''], ['', '']]);
});

test('åkare skapas, ändras och arkiveras', () => {
  const local = [
    { id: 1, sslkId: 'a', firstName: 'Anna', lastName: 'Ek', groups: ['U14'], archived: false },
    { id: 2, sslkId: 'b', firstName: 'Bo', lastName: 'Lind', groups: ['U14'], archived: false },
    { id: 3, sslkId: 'c', firstName: 'Cia', lastName: 'Ros', groups: ['U14'], archived: false },
  ];
  const plan = sslk.planRiders(local, [{ id: 'a', name: 'Anna Ek', group: 'U14' }, { id: 'b', name: 'Bo Lind', group: 'U16' }, { id: 'd', name: 'Didrik Berg', group: 'U12' }]);
  assert.deepEqual(plan.create.map((r) => r.sslkId), ['d']);
  assert.deepEqual(plan.update.map((r) => [r.id, r.groups]), [[2, ['U16']]]);
  assert.deepEqual(plan.archive.map((r) => r.id), [3]);
});

const remote = (id, change) => ({ id, title: 'Slalomteknik', groups: ['U14'], date: '2026-12-28', start: '10:00', place: 'Södra', published: true, ...change });

test('bara publicerade pass för tränarens grupper från i dag', () => {
  const all = [remote('a'), remote('b', { published: false }), remote('c', { date: '2026-12-01' }), remote('d', { groups: ['U8'] }), remote('e', { start: '08:00' })];
  assert.deepEqual(sslk.upcomingSessions(all, ['U14'], '2026-12-24').map((s) => s.id), ['e', 'a']);
  assert.deepEqual(sslk.upcomingSessions(all, null, '2026-12-24').map((s) => s.id), ['e', 'a', 'd']);
});

test('hämtade pass följer SSLK Coachen tills de används', () => {
  const local = (id, sslkSessionId, change) => ({
    id, sslkSessionId, sslkImported: true, untouched: true, date: '2026-12-28', startTime: '10:00', location: 'Södra', sslkSessionTitle: 'Slalomteknik · U14', ...change,
  });
  const plan = sslk.planSessions(
    [local(1, 'a'), local(2, 'b', { location: 'Norra' }), local(3, 'c', { location: 'Norra', untouched: false }), local(4, 'borta'), local(5, 'borta2', { untouched: false })],
    [remote('a'), remote('b'), remote('c'), remote('ny'), remote('raderad')], ['raderad'],
  );
  assert.deepEqual(plan.create.map((s) => s.id), ['ny']);
  assert.deepEqual(plan.update.map((s) => s.id), [2]);
  assert.deepEqual(plan.remove.map((s) => s.id), [4]);
});

test('disciplinen gissas ur rubriken', () => {
  assert.deepEqual(['Slalomteknik', 'Storslalom', 'Super-G', 'GS på is', 'Friåkning', 'Fys', 'Islek'].map(sslk.disciplineOf), ['SL', 'GS', 'SG', 'GS', 'FREE', 'OTHER', 'OTHER']);
});

test('filmens rubrik', () => {
  const racer = { firstName: 'Anna', lastName: 'Svensson' };
  assert.equal(sslk.videoTitle(racer, { discipline: 'SL', date: '2026-12-18' }, 3), 'Anna Svensson – SL 2026-12-18 – åk 3');
  assert.equal(sslk.videoTitle(null, { discipline: 'OTHER', date: '2026-12-18' }, null), 'Okänd åkare – 2026-12-18');
});

test('YouTube-länkar', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [id, `https://youtu.be/${id}?si=x`, `youtube.com/watch?v=${id}&t=3`, `https://m.youtube.com/shorts/${id}`]) assert.equal(sslk.parseYoutubeId(link), id);
  for (const link of ['', 'hej', `https://example.com/watch?v=${id}`, 'https://youtu.be/kort']) assert.equal(sslk.parseYoutubeId(link), null);
});

test('en analys skickas igen bara när något har ändrats', () => {
  const clip = { sslkVideoId: 'v1', youtubeId: 'x', type: 'video' };
  const racer = { sslkId: 'r1' };
  const session = { date: '2026-12-18', sslkSessionId: 's1' };
  const analysis = { text: 'Bra', imageId: 'i1' };
  const wanted = sslk.wantedAnalysis(analysis, clip, racer, session);
  assert.equal(sslk.analysisAction(wanted, analysis), 'create');
  const sent = { ...analysis, sslkId: 'a1', sslkSent: sslk.fingerprint(wanted) };
  assert.equal(sslk.analysisAction(wanted, sent), null);
  assert.equal(sslk.analysisAction(sslk.wantedAnalysis({ ...sent, text: 'Bättre' }, clip, racer, session), sent), 'update');
  assert.equal(sslk.analysisAction(null, sent), 'delete');
});

test('dygnsgränsen stoppar uppladdningen, andra fel gäller bara klippet', () => {
  assert.deepEqual(['uploadLimitExceeded', 'quotaExceeded', 'invalidTitle', null].map(sslk.isDailyLimit), [true, true, false, false]);
});
