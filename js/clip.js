import * as db from './db.js';
import { formatBytes, formatPosition, fullName } from './domain.js';
import { canShare, fileNameOf, measureFps, shareFile } from './media.js';
import { participantsOf } from './sessions.js';
import { confirmDialog, formatTime, h, header, racerChips, toast } from './ui.js';

const SOURCES = { webb: 'Filmat i webbappen', kameraapp: 'Filmat med kameraappen', bilder: 'Hämtat från Bilder' };
const SPEEDS = [1, 0.5, 0.25];

export async function clipView({ id, signal, redraw }) {
  const clip = await db.get('clips', id);
  if (!clip || clip.status !== 'done') return null;
  const session = await db.get('sessions', clip.sessionId);
  const racer = clip.racerId == null ? null : await db.get('racers', clip.racerId);
  const participants = await participantsOf(session);
  if (racer && !participants.some((r) => r.id === racer.id)) participants.push(racer);
  const back = `#/pass/${clip.sessionId}`;

  // Filen förbereds i förväg: Safari öppnar bara delningsmenyn direkt i ett tryck.
  const file = new File([await db.clipBlob(clip)], fileNameOf(clip, racer), { type: clip.mime.split(';')[0] });
  const url = URL.createObjectURL(file);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url));

  const facts = h('p', { className: 'pad sub' });
  const showFacts = (fps) => {
    const seconds = clip.durationMs / 1000;
    facts.textContent = [
      SOURCES[clip.source], formatTime(clip.startedAt),
      clip.width && `${clip.width}×${clip.height}`, fps && `${fps} bilder/s`,
      formatBytes(clip.size), clip.type === 'video' && seconds && `${Math.round(clip.size * 8 / seconds / 1e6)} Mbit/s`,
      clip.mime.split(';')[0].split('/')[1].toUpperCase(),
    ].filter(Boolean).join(' · ');
  };
  showFacts(clip.fps);
  const onFps = (fps) => { clip.fps = fps; showFacts(fps); db.updateClip(id, { fps }); };

  const remove = async () => {
    if (!await confirmDialog('Klippet raderas från appen.', 'Radera')) return;
    await db.deleteClip(id);
    location.hash = back;
  };
  const retag = async (racerId) => { await db.updateClip(id, { racerId }); redraw(); };

  return [
    header([racer ? fullName(racer) : 'Okänd åkare', clip.runNumber && `åk ${clip.runNumber}`].filter(Boolean).join(', '), back),
    clip.type === 'photo'
      ? h('div', { className: 'player' }, h('img', { src: url, alt: '' }))
      : player(url, clip, signal, onFps),
    facts,
    h('div', { className: 'pad row' },
      h('button', { className: 'primary', onclick: () => shareFile(file).catch(() => toast('Det gick inte att dela klippet.')) },
        canShare(file) ? 'Dela eller spara' : 'Ladda ned'),
      h('button', { className: 'danger', onclick: remove }, 'Radera')),
    h('section', { className: 'pad' }, h('h2', {}, 'Byt åkare'), racerChips(participants, clip.racerId, retag)),
  ];
}

function player(url, clip, signal, onFps) {
  const video = h('video', { src: url, muted: true, playsInline: true, preload: 'auto' });
  const lengthMs = () => (Number.isFinite(video.duration) ? video.duration * 1000 : clip.durationMs);
  const seek = h('input', { type: 'range', min: 0, max: 1000, value: 0, ariaLabel: 'Position i filmen' });
  const position = h('span', { className: 'position' }, formatPosition(0));
  const play = h('button', { onclick: () => (video.paused ? video.play() : video.pause()) }, 'Spela');
  const speeds = SPEEDS.map((s) => h('button', {
    className: 'chip', ariaPressed: String(s === 1),
    onclick: () => {
      video.playbackRate = s;
      speeds.forEach((b, i) => { b.ariaPressed = String(SPEEDS[i] === s); });
    },
  }, { 1: '1x', 0.5: '1/2', 0.25: '1/4' }[s]));

  let wanted = null;
  // En sökning i taget: iPhone hoppar annars över bilder när man drar snabbt.
  const seekTo = (seconds) => {
    wanted = Math.min(Math.max(seconds, 0), lengthMs() / 1000);
    if (!video.seeking) { video.currentTime = wanted; wanted = null; }
  };
  const step = (frames) => {
    video.pause();
    seekTo((wanted ?? video.currentTime) + frames / (clip.fps || clip.cameraFps || 30));
  };
  const show = () => {
    position.textContent = formatPosition(video.currentTime * 1000);
    if (!seek.matches(':active')) seek.value = (video.currentTime * 1e6) / (lengthMs() || 1);
  };
  seek.addEventListener('input', () => { video.pause(); seekTo((Number(seek.value) / 1000) * (lengthMs() / 1000)); });
  video.addEventListener('seeked', () => { if (wanted != null) seekTo(wanted); show(); });
  video.addEventListener('timeupdate', show);
  video.addEventListener('play', () => { play.textContent = 'Pausa'; });
  video.addEventListener('pause', () => { play.textContent = 'Spela'; });
  video.addEventListener('error', () => {
    if (!signal.aborted) toast('Webbläsaren kan inte spela filmen. Filen finns kvar och kan delas.', null, 8000);
  });
  if (!clip.fps) signal.addEventListener('abort', measureFps(video, onFps));

  return h('div', { className: 'player' }, video,
    h('div', { className: 'controls' }, seek, position),
    h('div', { className: 'controls' },
      h('button', { ariaLabel: 'En bild bakåt', onclick: () => step(-1) }, '‹ Bild'), play,
      h('button', { ariaLabel: 'En bild framåt', onclick: () => step(1) }, 'Bild ›'), speeds));
}
