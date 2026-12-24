// Passets paneler för YouTube och SSLK Coachen, med förlopp medan ett arbete pågår.

import * as coachen from './coachen.js';
import { jobState, onJob } from './jobs.js';
import { coachenSettings, youtubeSettings } from './settings.js';
import { remoteTitle } from './sslk.js';
import { chooseDialog, formatDate, h, toast } from './ui.js';
import * as youtube from './youtube.js';

/** Visar jobbets läge i `box` och ritar om hela passet när jobbet är klart. `idle` är knappen när inget pågår. */
function jobPanel(key, title, { idle, extra = [], onCancel, signal, redraw }) {
  const box = h('section', { className: 'panel stack', ariaLabel: title });
  const text = h('p', { role: 'status' });
  const bar = h('progress', { max: 100 });
  const working = h('div', { className: 'stack' }, text, bar, onCancel && h('button', { onclick: onCancel }, 'Avbryt'));
  let wasRunning = false;

  function show() {
    const job = jobState(key);
    if (job?.running) {
      wasRunning = true;
      text.textContent = job.text;
      if (job.percent == null) bar.removeAttribute('value'); else bar.value = job.percent;
      if (!working.isConnected) box.replaceChildren(h('h2', {}, title), working);
      return;
    }
    if (wasRunning) { redraw(); return; }
    box.replaceChildren(h('h2', {}, title), ...extra, ...(idle ? [idle] : []),
      ...(job ? [h('p', { role: 'status' }, job.text), ...(job.errors ?? []).map((e) => h('p', { className: 'error' }, e))] : []));
  }
  show();
  onJob(key, show, signal);
  return box;
}

export function youtubePanel(session, clips, { signal, redraw }) {
  if (!youtube.isConfigured()) return null;
  const left = clips.filter(youtube.needsUpload).length;
  const { connected } = youtubeSettings.get();
  if (!connected && left === 0) return null;
  const idle = left === 0
    ? h('p', { className: 'sub' }, 'Alla videoklipp är uppladdade.')
    : h('button', { className: 'primary', onclick: () => { youtube.uploadSession(session.id); } },
      connected ? `Synka till YouTube (${left})` : 'Logga in och ladda upp');
  return jobPanel(`youtube-${session.id}`, 'YouTube', { idle, onCancel: youtube.cancelUpload, signal, redraw });
}

export async function coachenPanel(session, pending, { signal, redraw }) {
  const loggedIn = coachen.isLoggedIn();
  const { expired } = coachenSettings.get();
  if (!loggedIn && !expired && !session.sslkSessionId) return null;

  const link = async () => {
    let options;
    try {
      options = await coachen.candidates(session.date);
    } catch (e) { toast(e.message); return; }
    if (signal.aborted) return;
    const remote = await chooseDialog(
      options.length ? 'Välj pass i SSLK Coachen' : 'Inga pass i SSLK Coachen inom tre dagar från passets datum.',
      [...options.map((s) => [s, `${formatDate(s.date)} ${s.start} · ${remoteTitle(s)}`]),
        ...(session.sslkSessionId ? [[null, 'Koppla loss']] : [])],
    );
    if (remote === undefined) return;
    await coachen.linkSession(session.id, remote);
    redraw();
  };

  const { count, missingYoutube } = pending;
  const extra = [
    h('div', { className: 'line' },
      h('p', {}, session.sslkSessionTitle || (session.sslkSessionId ? 'Kopplat pass' : 'Inget pass kopplat')),
      loggedIn && h('button', { onclick: link }, session.sslkSessionId ? 'Byt' : 'Koppla')),
    !loggedIn && h('p', {}, expired ? 'Inloggningen har gått ut. ' : 'Inte inloggad. ', h('a', { href: '#/mer' }, 'Logga in under Mer'), '.'),
    loggedIn && missingYoutube > 0 && h('p', { className: 'sub' },
      `Klipp på SSLK-åkare med YouTube-länk publiceras, och analyserna följer med. ${missingYoutube} klipp saknar länk.`),
  ].filter(Boolean);
  const idle = loggedIn && (count
    ? h('button', { className: 'primary', onclick: () => coachen.publish(session.id) }, `Publicera i SSLK Coachen (${count})`)
    : h('p', { className: 'sub' }, 'Inget nytt att publicera.'));
  return jobPanel(`coachen-${session.id}`, 'SSLK Coachen', { idle, extra, signal, redraw });
}

export const syncMessage = ({ riders, sessions }) =>
  `Åkare: ${riders.created} nya, ${riders.updated} ändrade, ${riders.removed} arkiverade. `
  + `Pass: ${sessions.created} nya, ${sessions.updated} ändrade, ${sessions.removed} borttagna.`;

/** Knapp som hämtar åkare och pass. */
export function syncButton(label, props, redraw) {
  const button = h('button', { ...props, onclick: async () => {
    button.disabled = true;
    toast('Hämtar från SSLK Coachen …', null, 60000);
    try {
      toast(syncMessage(await coachen.sync()), null, 8000);
    } catch (e) {
      toast(e.message);
    }
    redraw();
  } }, label);
  return button;
}
