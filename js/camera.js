import * as db from './db.js';
import { formatBytes, formatDuration, fullName, nextRacer } from './domain.js';
import { importFile, measureFps } from './media.js';
import { openCamera, recordingType, startRecording, takePhoto } from './recorder.js';
import { participantsOf } from './sessions.js';
import { videoSettings } from './settings.js';
import { filePicker, h, racerChips, toast } from './ui.js';

const LOW_STORAGE_BYTES = 2e9;
const UNDO_MS = 10000;

const CAMERA_ERRORS = {
  NotAllowedError: 'Appen får inte använda kameran. Tillåt kameran för sidan i telefonens inställningar och försök igen.',
  NotFoundError: 'Ingen kamera hittades.',
  NotReadableError: 'Kameran används av en annan app.',
};

export async function cameraView({ id, signal }) {
  const session = await db.get('sessions', id);
  if (!session) return null;
  const racers = await participantsOf(session);
  const ids = racers.map((r) => r.id);
  if (session.status !== 'ONGOING') await db.update('sessions', id, { status: 'ONGOING' });

  let selected = ids[0] ?? null;
  let camera;
  let recording;
  let busy = false;
  let stopFps = () => {};
  let wakeLock;
  let timer;

  const video = h('video', { muted: true, playsInline: true, autoplay: true });
  const name = h('strong');
  const info = h('small');
  const clock = h('span', { className: 'clock', hidden: true });
  const message = h('div', { className: 'camera-message', hidden: true });
  const chips = h('div', { className: 'camera-racers' });
  const zoom = h('input', { type: 'range', className: 'zoom', ariaLabel: 'Zoom', hidden: true, oninput: () => camera?.setZoom(Number(zoom.value)) });
  const record = h('button', { className: 'record', ariaLabel: 'Starta inspelning', disabled: true, onclick: () => toggle() });
  const photo = h('button', { className: 'round', disabled: true, onclick: () => snap() }, 'Foto');

  function select(racerId) {
    selected = racerId;
    const racer = racers.find((r) => r.id === racerId);
    name.textContent = racer ? fullName(racer) : 'Okänd åkare';
    const strip = racerChips(racers, selected, select);
    const scroll = chips.firstChild?.scrollLeft ?? 0;
    chips.replaceChildren(strip);
    strip.scrollLeft = scroll;
    strip.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function saved(clip) {
    const racer = racers.find((r) => r.id === clip.racerId);
    toast(`Sparat: ${racer ? fullName(racer) : 'Okänd åkare'}${clip.runNumber ? `, åk ${clip.runNumber}` : ''}`,
      { label: 'Ångra', run: () => undo(clip) }, UNDO_MS);
    if (clip.type === 'video' && selected === clip.racerId) select(nextRacer(ids, selected));
  }

  async function undo(clip) {
    await db.deleteClip(clip.id);
    if (!recording && !signal.aborted) select(clip.racerId);
  }

  async function toggle() {
    if (recording) { await stop(); return; }
    if (busy || !camera) return;
    busy = true;
    record.disabled = true;
    try {
      const started = await startRecording(camera, {
        sessionId: id, racerId: selected,
        onFail: () => { toast('Inspelningen avbröts. Det som hann sparas finns kvar.'); stop(); },
      });
      recording = started;
      if (signal.aborted) { stop(); return; }
      record.classList.add('on');
      record.ariaLabel = 'Stoppa inspelning';
      clock.hidden = false;
      const tick = () => { clock.textContent = formatDuration(started.elapsedMs()); };
      tick();
      timer = setInterval(tick, 250);
    } catch (e) {
      console.error(e);
      toast('Inspelningen startade inte. Stäng appen helt och öppna den igen, eller använd Kameraappen.', null, 8000);
    } finally {
      busy = false;
      record.disabled = !camera;
    }
  }

  async function stop() {
    const r = recording;
    if (!r) return;
    recording = null;
    busy = true;
    clearInterval(timer);
    clock.hidden = true;
    record.disabled = true;
    record.classList.remove('on');
    record.ariaLabel = 'Starta inspelning';
    // Den åkare som är vald vid stopp gäller, så att fel val går att rätta under åket.
    const racerId = selected;
    try {
      const clip = await r.stop(() => racerId);
      if (clip) saved(clip); else toast('Inget blev inspelat.');
    } catch (e) {
      console.error(e);
      toast('Klippet kunde inte sparas helt. Appen försöker rädda det nästa gång den startas.', null, 8000);
    } finally {
      busy = false;
      record.disabled = !camera;
      showStorage();
    }
  }

  async function snap() {
    try {
      saved(await takePhoto(video, { sessionId: id, racerId: selected }));
    } catch (e) {
      console.error(e);
      toast('Bilden kunde inte sparas.');
    }
  }

  let measured;
  let storage = '';
  function showInfo() {
    if (!camera) return;
    const s = camera.settings();
    info.textContent = [`${s.width}×${s.height}`, `${measured ?? '–'} bilder/s`, storage].filter(Boolean).join(' · ');
  }
  async function showStorage() {
    const { quota, usage } = await navigator.storage?.estimate?.() ?? {};
    const free = quota - usage;
    storage = free >= 0 ? `${free < LOW_STORAGE_BYTES ? 'Bara ' : ''}${formatBytes(free)} ledigt` : '';
    info.classList.toggle('low', free < LOW_STORAGE_BYTES);
    showInfo();
  }

  async function start() {
    if (camera || signal.aborted) return;
    message.hidden = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !recordingType()) throw new DOMException('', 'NotSupportedError');
      const opened = await openCamera(videoSettings());
      if (signal.aborted || document.hidden) { opened.close(); return; }
      camera = opened;
      video.srcObject = camera.stream;
      await video.play().catch(() => {});
      camera.track.addEventListener('ended', async () => { await stop(); close(); start(); });
      if (camera.zoom) {
        Object.assign(zoom, { min: camera.zoom.min, max: Math.min(camera.zoom.max, 10), step: 0.1, hidden: false });
        zoom.value = camera.settings().zoom ?? 1;
      }
      record.disabled = false;
      photo.disabled = false;
      stopFps = measureFps(video, (fps) => { measured = fps; showInfo(); });
      showStorage();
    } catch (e) {
      console.error(e);
      message.replaceChildren(
        h('p', {}, CAMERA_ERRORS[e.name] ?? 'Kameran gick inte att starta i webbläsaren. Använd Kameraappen i stället.'),
        h('button', { onclick: start }, 'Försök igen'));
      message.hidden = false;
    }
  }

  function close() {
    stopFps();
    camera?.close();
    camera = null;
    record.disabled = true;
    photo.disabled = true;
  }

  const keepAwake = async () => {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* skärmen släcks som vanligt */ }
  };

  // Telefonen stänger kameran när appen läggs i bakgrunden, så spara klippet direkt.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { await stop(); close(); } else { keepAwake(); start(); }
  }, { signal });
  signal.addEventListener('abort', async () => {
    wakeLock?.release();
    await stop();
    close();
  });

  const native = filePicker({
    label: 'Kameraapp', accept: 'video/*', capture: true, className: 'round',
    onFiles: async ([file]) => {
      const racerId = selected;
      toast('Sparar klippet. Håll appen öppen.', null, 600000);
      try {
        saved(await importFile(file, { sessionId: id, racerId, source: 'kameraapp' }));
      } catch (e) {
        console.error(e);
        toast('Klippet kunde inte sparas. Kontrollera ledigt utrymme.');
      }
    },
  });

  select(selected);
  keepAwake();
  start();

  return h('div', { className: 'camera' },
    video, message,
    h('div', { className: 'camera-top' },
      h('a', { href: `#/pass/${id}`, className: 'back', ariaLabel: 'Tillbaka till passet' }, '‹'),
      h('div', {}, name, info), clock),
    h('div', { className: 'camera-bottom' }, zoom, chips,
      h('div', { className: 'camera-buttons' }, photo, record, native)));
}
