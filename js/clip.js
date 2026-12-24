import * as db from './db.js';
import { formatBytes, formatPosition, fullName } from './domain.js';
import { NO_ZOOM, zoomBy } from './drawing.js';
import { newDraft, openEditor, withStill } from './editor.js';
import { gestures } from './gestures.js';
import { canShare, fileNameOf, measureFps, shareFile } from './media.js';
import { groupColors, participantsOf } from './sessions.js';
import { parseYoutubeId, youtubeUrl } from './sslk.js';
import { captureStill, loadImage } from './still.js';
import { blobImage, confirmDialog, formatTime, h, header, promptDialog, racerChips, toast } from './ui.js';

const SOURCES = { webb: 'Filmat i webbappen', kameraapp: 'Filmat med kameraappen', bilder: 'Hämtat från Bilder' };
const SPEEDS = [[1, '1x'], [0.5, '1/2'], [0.25, '1/4']];

/** Påbörjade analyser per klipp. De finns kvar om man råkar lämna vyn. */
const drafts = new Map();

/**
 * Ett klipp med analyser öppnas på bilderna och texterna. Filmen visas när man ber om den, på adressen
 * `#/klipp/<id>/film/<ms>`.
 */
export async function clipView({ id, args: [mode, startMs], signal, redraw }) {
  const clip = await db.get('clips', id);
  if (!clip || clip.status !== 'done') return null;
  const session = await db.get('sessions', clip.sessionId);
  const racer = clip.racerId == null ? null : await db.get('racers', clip.racerId);
  const analyses = await db.analysesOf(id);
  const picking = drafts.get(id)?.stage === 'pick';
  const showMedia = Boolean(mode) || picking || analyses.length === 0;
  const pass = `#/pass/${clip.sessionId}`;

  // Filen förbereds i förväg: Safari öppnar bara delningsmenyn direkt i ett tryck.
  const file = new File([await db.clipBlob(clip)], fileNameOf(clip, racer), { type: clip.mime.split(';')[0] });

  const setDraft = (draft) => { if (draft) drafts.set(id, draft); else drafts.delete(id); };
  const edit = () => openEditor({
    clipId: id, draft: drafts.get(id), signal, onChange: setDraft, onPick: redraw,
    onClose: (saved) => {
      const isNew = !drafts.get(id)?.existing;
      setDraft(null);
      if (saved && isNew) location.hash = pass;
      else if (mode) location.hash = `#/klipp/${id}`;
      else redraw();
    },
  });
  const revert = () => { setDraft(drafts.get(id).previous); redraw(); };

  const title = [racer ? fullName(racer) : 'Okänd åkare', clip.runNumber && `åk ${clip.runNumber}`].filter(Boolean).join(', ');
  const top = header(title, showMedia && !picking && analyses.length ? `#/klipp/${id}` : pass);

  if (drafts.has(id) && !picking) queueMicrotask(() => { if (!signal.aborted) edit(); });

  if (!showMedia) {
    return [
      top,
      h('ul', { className: 'analyses' }, analyses.map((a) => analysisItem(a, { clip, signal, redraw,
        onEdit: async () => {
          try {
            setDraft(newDraft(a, a.base && await loadImage(a.base)));
            edit();
          } catch { toast('Bilden kunde inte läsas.'); }
        } }))),
      h('div', { className: 'pad' }, h('a', { href: `#/klipp/${id}/film`, className: 'button' }, clip.type === 'photo' ? 'Visa fotot' : 'Visa filmen')),
      ...await details({ clip, racer, session, file, pass, redraw }),
    ];
  }

  const url = URL.createObjectURL(file);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url));
  const facts = h('p', { className: 'pad sub' });
  const showFacts = () => { facts.textContent = factsOf(clip); };
  showFacts();
  const start = picking ? drafts.get(id).positionMs : Number(startMs) || 0;
  const media = clip.type === 'photo'
    ? photoViewer(url)
    : player(url, clip, signal, start, (fps) => { clip.fps = fps; showFacts(); db.updateClip(id, { fps }); });

  const takeStill = () => {
    const still = media.still();
    if (!still) { toast('Det gick inte att ta en stillbild. Försök igen.'); return; }
    setDraft(withStill(drafts.get(id) ?? newDraft(), still.image, still.positionMs));
    // Vyn ritas om när man har valt en ny stillbild, så att filmen inte ligger kvar som "välj".
    if (picking) redraw(); else edit();
  };
  const buttons = h('div', { className: 'pad row' },
    h('button', { className: 'primary', onclick: takeStill }, 'Stillbild'),
    picking
      ? h('button', { onclick: revert }, 'Avbryt')
      : h('button', { onclick: () => { media.pause(); setDraft(newDraft()); edit(); } }, 'Skriv'));

  return [
    top, media.element, buttons,
    picking && h('p', { className: 'pad' }, 'Leta upp rätt ställe, zooma om du vill och tryck på Stillbild. Texten är kvar.'),
    !picking && analyses.length === 0 && h('p', { className: 'pad sub' }, 'Tryck på Stillbild för att rita, eller på Skriv för bara text. Nyp för att zooma.'),
    ...(picking ? [] : [facts, ...await details({ clip, racer, session, file, pass, redraw })]),
  ].filter(Boolean);
}

function factsOf(clip) {
  const seconds = clip.durationMs / 1000;
  return [
    SOURCES[clip.source], formatTime(clip.startedAt),
    clip.width && `${clip.width}×${clip.height}`, clip.fps && `${clip.fps} bilder/s`,
    formatBytes(clip.size), clip.type === 'video' && seconds > 0 && `${Math.round((clip.size * 8) / seconds / 1e6)} Mbit/s`,
    clip.mime.split(';')[0].split('/')[1].toUpperCase(),
  ].filter(Boolean).join(' · ');
}

function analysisItem(a, { clip, signal, redraw, onEdit }) {
  const remove = async () => {
    if (!await confirmDialog('Radera analysen?', 'Radera')) return;
    await db.deleteAnalysis(a.id);
    redraw();
  };
  const enlarge = () => {
    const dialog = h('dialog', { className: 'fullscreen', onclick: () => dialog.close(), onclose: () => dialog.remove() }, blobImage(a.image, 'Stillbild med ritningar'));
    signal.addEventListener('abort', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  };
  return h('li', {},
    a.image && h('button', { className: 'image-button', ariaLabel: 'Visa bilden i helskärm', onclick: enlarge }, blobImage(a.image, 'Stillbild med ritningar')),
    h('div', { className: 'pad stack' },
      a.text && h('p', { className: 'analysis-text' }, a.text),
      h('div', { className: 'row' },
        a.positionMs != null && clip.type === 'video'
          && h('a', { href: `#/klipp/${clip.id}/film/${Math.round(a.positionMs)}`, className: 'button' }, `Visa i filmen (${formatPosition(a.positionMs)})`),
        h('button', { onclick: onEdit }, 'Ändra'),
        h('button', { className: 'danger', onclick: remove }, 'Radera'))));
}

/** Dela, byta åkare, YouTube-länk och radera. */
async function details({ clip, racer, session, file, pass, redraw }) {
  const participants = await participantsOf(session);
  if (racer && !participants.some((r) => r.id === racer.id)) participants.push(racer);
  const link = clip.youtubeId && youtubeUrl(clip.youtubeId);

  const remove = async () => {
    const published = clip.sslkVideoId ? ' Det som är publicerat i SSLK Coachen ligger kvar där.' : '';
    if (!await confirmDialog(`Klippet och analyserna av det raderas från appen.${published}`, 'Radera')) return;
    await db.deleteClip(clip.id);
    location.hash = pass;
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Länken är kopierad.'); } catch { toast(link, null, 15000); }
  };
  const changeLink = async () => {
    const answer = await promptDialog({
      text: 'Klistra in en YouTube-länk om du har laddat upp klippet på annat sätt. Lämna tomt för att ta bort länken.',
      value: link ?? '', okLabel: 'Spara', check: (v) => (!v.trim() || parseYoutubeId(v) ? null : 'Det går inte att läsa ut en YouTube-film ur länken.'),
    });
    if (answer == null) return;
    await db.updateClip(clip.id, { youtubeId: answer.trim() ? parseYoutubeId(answer) : null });
    redraw();
  };

  return [
    h('div', { className: 'pad row' },
      h('button', { onclick: () => shareFile(file).catch(() => toast('Det gick inte att dela klippet.')) }, canShare(file) ? 'Dela eller spara' : 'Ladda ned'),
      h('button', { className: 'danger', onclick: remove }, 'Radera klippet')),
    h('section', { className: 'pad' }, h('h2', {}, 'Byt åkare'),
      racerChips(participants, clip.racerId, async (racerId) => { await db.updateClip(clip.id, { racerId }); redraw(); }, await groupColors())),
    clip.type === 'video' && h('section', { className: 'pad stack' }, h('h2', {}, 'YouTube'),
      link && h('a', { href: link, target: '_blank', rel: 'noopener' }, link),
      h('div', { className: 'row' },
        link && h('button', { onclick: copy }, 'Kopiera länk'),
        h('button', { onclick: changeLink }, link ? 'Ändra länk' : 'Klistra in länk'))),
  ].filter(Boolean);
}

/** Nyp för att zooma in på åkaren. Ett finger flyttar bilden när den är inzoomad. */
function zoomable(content) {
  let viewport = NO_ZOOM;
  let last = null;
  const box = h('div', { className: 'zoomable' }, content);
  const apply = (z) => {
    viewport = zoomBy(viewport, z);
    const { scale, left, top } = viewport;
    content.style.transform = `translate(${-left * scale * 100}%, ${-top * scale * 100}%) scale(${scale})`;
  };
  gestures(box, {
    onZoom: apply,
    onStart: (p) => { last = p; },
    onMove: ([x, y]) => { apply({ x, y, dx: x - last[0], dy: y - last[1] }); last = [x, y]; },
  });
  return {
    box,
    setRatio: (width, height) => box.style.setProperty('--ratio', width / height),
    capture: (width, height) => captureStill(content, width, height, viewport),
  };
}

function photoViewer(url) {
  const img = h('img', { src: url, alt: 'Foto', draggable: false });
  const zoom = zoomable(img);
  img.addEventListener('load', () => zoom.setRatio(img.naturalWidth, img.naturalHeight));
  return {
    element: h('div', { className: 'player' }, zoom.box),
    pause: () => {},
    still: () => (img.naturalWidth ? { image: zoom.capture(img.naturalWidth, img.naturalHeight), positionMs: null } : null),
  };
}

function player(url, clip, signal, startMs, onFps) {
  const video = h('video', { src: url, muted: true, playsInline: true, preload: 'auto' });
  const zoom = zoomable(video);
  if (clip.width) zoom.setRatio(clip.width, clip.height);
  const lengthMs = () => (Number.isFinite(video.duration) ? video.duration * 1000 : clip.durationMs);
  const seek = h('input', { type: 'range', min: 0, max: 1000, value: 0, ariaLabel: 'Position i filmen' });
  const position = h('span', { className: 'position' }, formatPosition(startMs));
  const play = h('button', { onclick: () => (video.paused ? video.play().catch(() => {}) : video.pause()) }, 'Spela');
  const speeds = SPEEDS.map(([speed, label]) => h('button', {
    className: 'chip', ariaPressed: String(speed === 1), ariaLabel: `Hastighet ${label}`,
    onclick: () => {
      video.playbackRate = speed;
      speeds.forEach((b, i) => { b.ariaPressed = String(SPEEDS[i][0] === speed); });
    },
  }, label));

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
  video.addEventListener('loadedmetadata', () => {
    zoom.setRatio(video.videoWidth, video.videoHeight);
    // En sökning gör också att iPhone visar första bilden innan man trycker på Spela.
    seekTo(startMs / 1000 || 0.001);
  });
  video.addEventListener('seeked', () => { if (wanted != null) seekTo(wanted); show(); });
  video.addEventListener('timeupdate', show);
  video.addEventListener('play', () => { play.textContent = 'Pausa'; });
  video.addEventListener('pause', () => { play.textContent = 'Spela'; });
  video.addEventListener('error', () => {
    if (!signal.aborted) toast('Webbläsaren kan inte spela filmen. Filen finns kvar och kan delas.', null, 8000);
  });
  if (!clip.fps) signal.addEventListener('abort', measureFps(video, onFps));

  return {
    element: h('div', { className: 'player' }, zoom.box,
      h('div', { className: 'controls' }, seek, position),
      h('div', { className: 'controls' },
        h('button', { ariaLabel: 'En bild bakåt', onclick: () => step(-1) }, '‹ Bild'), play,
        h('button', { ariaLabel: 'En bild framåt', onclick: () => step(1) }, 'Bild ›'), speeds)),
    pause: () => video.pause(),
    still: () => {
      if (video.readyState < 2 || video.seeking) return null;
      video.pause();
      return { image: zoom.capture(video.videoWidth, video.videoHeight), positionMs: video.currentTime * 1000 };
    },
  };
}
