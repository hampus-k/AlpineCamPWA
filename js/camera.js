import * as db from './db.js';
import { formatBytes, formatDuration, fullName, nextRacer } from './domain.js';
import { gestures } from './gestures.js';
import { importFile, measureFps } from './media.js';
import { openCamera, recordingType, startRecording, takePhoto } from './recorder.js';
import { groupColors, participantsOf } from './sessions.js';
import { videoSettings } from './settings.js';
import { dot, filePicker, h, racerChips, toast } from './ui.js';
import { zoomControl } from './zoom.js';

const LOW_STORAGE_BYTES = 2e9;
const UNDO_MS = 10000;
/** Under den här nivån stoppas inspelningen, så att klippet hinner sparas innan telefonen dör. */
const CRITICAL_BATTERY = 3;
const LOW_BATTERY = 15;

const CAMERA_ERRORS = {
  NotAllowedError: 'Appen får inte använda kameran. Tillåt kameran för sidan i telefonens inställningar och försök igen.',
  NotFoundError: 'Ingen kamera hittades.',
  NotReadableError: 'Kameran används av en annan app.',
};

/**
 * Döljer telefonens fält runt appen så länge `signal` lever. Webbläsaren kräver ett tryck, så efter en
 * tillbakasvepning döljs de igen vid nästa tryck på `view`. iPhone saknar stöd, och där ändras inget.
 */
function hideSystemBars(view, signal) {
  const page = document.documentElement;
  if (!page.requestFullscreen) return;
  const enter = () => {
    if (signal.aborted || document.fullscreenElement) return;
    page.requestFullscreen({ navigationUI: 'hide' })
      .then(() => { if (signal.aborted) leave(); })
      .catch(() => { /* försöker igen vid nästa tryck */ });
  };
  const leave = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  // Trycket på Filma räknas fortfarande när vyn visas.
  enter();
  view.addEventListener('click', enter);
  signal.addEventListener('abort', leave);
  // Fälten är svarta även när de syns, som resten av kameravyn.
  const colors = [...document.querySelectorAll('meta[name=theme-color]')].map((meta) => [meta, meta.content]);
  for (const [meta] of colors) meta.content = '#000000';
  signal.addEventListener('abort', () => { for (const [meta, color] of colors) meta.content = color; });
}

export async function cameraView({ id, signal }) {
  const session = await db.get('sessions', id);
  if (!session) return null;
  const racers = await participantsOf(session);
  const colorOf = await groupColors();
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
  const wheel = h('div', { className: 'camera-wheel' });
  const steps = h('div', { className: 'camera-steps' });
  let zoom = null;
  const record = h('button', { className: 'record', ariaLabel: 'Starta inspelning', disabled: true, onclick: () => toggle() });
  const photo = h('button', { className: 'round', disabled: true, onclick: () => snap() }, 'Foto');

  function select(racerId) {
    selected = racerId;
    const racer = racers.find((r) => r.id === racerId);
    const color = racer && colorOf(racer);
    name.replaceChildren(...(color ? [dot(color)] : []), racer ? fullName(racer) : 'Okänd åkare',
      ...(racer?.groups.length ? [h('small', {}, racer.groups.join(', '))] : []));
    const strip = racerChips(racers, selected, select, colorOf);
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
    if (batteryIsCritical()) { toast('Batteriet är nästan slut. Ladda telefonen först.'); return; }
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

  // Bara Chrome på Android berättar om batteriet.
  let battery = null;
  const batteryLevel = () => Math.round(battery.level * 100);
  const batteryIsCritical = () => Boolean(battery) && !battery.charging && batteryLevel() <= CRITICAL_BATTERY;
  navigator.getBattery?.().then((b) => {
    if (signal.aborted) return;
    battery = b;
    const changed = () => {
      showInfo();
      if (recording && batteryIsCritical()) { toast('Batteriet är nästan slut. Klippet sparas.'); stop(); }
    };
    battery.addEventListener('levelchange', changed, { signal });
    changed();
  }).catch(() => {});

  let measured;
  let lowStorage = false;
  let storage = '';
  function showInfo() {
    if (!camera) return;
    const s = camera.settings();
    info.textContent = [`${s.width}×${s.height}`, `${measured ?? '–'} bilder/s`, storage, battery && `${batteryLevel()} % batteri`]      .filter(Boolean).join(' · ');
    info.classList.toggle('low', lowStorage || (battery && batteryLevel() <= LOW_BATTERY));
  }
  async function showStorage() {
    const { quota, usage } = await navigator.storage?.estimate?.() ?? {};
    const free = quota - usage;
    storage = free >= 0 ? `${free < LOW_STORAGE_BYTES ? 'Bara ' : ''}${formatBytes(free)} ledigt` : '';
    lowStorage = free < LOW_STORAGE_BYTES;
    showInfo();
  }

  async function start() {
    if (camera || signal.aborted) return;
    message.hidden = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !recordingType()) throw new DOMException('', 'NotSupportedError');
      const opened = await openCamera(videoSettings.get());
      if (signal.aborted || document.hidden) { opened.close(); return; }
      camera = opened;
      video.srcObject = camera.stream;
      await video.play().catch(() => {});
      camera.track.addEventListener('ended', async () => { await stop(); close(); start(); });
      if (camera.zoom) {
        const { min, max } = camera.zoom;
        // Visas under Mer.
        videoSettings.set({ zoomRange: [min, max] });
        const before = zoom?.ratio;
        zoom?.close();
        zoom = zoomControl({
          min, max, ratio: camera.settings().zoom ?? 1, onZoom: (ratio) => camera?.setZoom(ratio),
        });
        if (before) zoom.set(before);
        wheel.replaceChildren(zoom.wheel);
        steps.replaceChildren(...zoom.steps);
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
    zoom?.close();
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

  gestures(video, { onZoom: ({ factor }) => zoom?.set(zoom.ratio * factor) });
  select(selected);
  keepAwake();
  start();

  const view = h('div', { className: 'camera' },
    video, message,
    h('div', { className: 'camera-top' },
      h('a', { href: `#/pass/${id}`, className: 'back', ariaLabel: 'Tillbaka till passet' }, '‹'),
      h('div', {}, name, info), clock),
    h('div', { className: 'camera-bottom' }, wheel, steps, chips,
      h('div', { className: 'camera-buttons' }, photo, record, native)));
  hideSystemBars(view, signal);
  return view;
}
