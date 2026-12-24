// Kameran och inspelningen i webbläsaren.

import * as db from './db.js';
import { frameToJpeg, probe } from './media.js';

const TYPES = [
  'video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.64002A', 'video/mp4',
  'video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm',
];
const PART_MS = 1000;
const START_TIMEOUT_MS = 4000;

export const recordingType = () => TYPES.find((t) => globalThis.MediaRecorder?.isTypeSupported(t));

/** Bit/s för jämn kvalitet, räknat på det kameran faktiskt ger. */
const bitrate = ({ width = 1920, height = 1080, frameRate = 30 }) =>
  Math.min(60e6, Math.max(8e6, Math.round(width * height * frameRate * 0.16)));

export async function openCamera({ height, fps }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: Math.round((height * 16) / 9) },
      height: { ideal: height },
      frameRate: { ideal: fps },
    },
  });
  const track = stream.getVideoTracks()[0];
  const zoom = track.getCapabilities?.().zoom;
  let wanted = null;
  let zooming = false;
  return {
    stream,
    track,
    settings: () => track.getSettings(),
    zoom: zoom?.max > zoom?.min ? zoom : null,
    /** Ett anrop i taget, så att kameran inte släpar efter när man drar i hjulet. */
    async setZoom(value) {
      wanted = value;
      if (zooming) return;
      zooming = true;
      while (wanted != null) {
        const next = wanted;
        wanted = null;
        try { await track.applyConstraints({ advanced: [{ zoom: next }] }); } catch { /* kameran är stängd */ }
      }
      zooming = false;
    },
    close: () => stream.getTracks().forEach((t) => t.stop()),
  };
}

/**
 * Startar en inspelning. Returnerar när den verkligen har börjat. Filmen sparas ungefär varje sekund,
 * så att klippet kan räddas om appen dör. `onFail` anropas om lagringen eller kameran ger upp;
 * inspelningen stoppas då och `stop()` sparar det som hann skrivas.
 */
export async function startRecording(camera, { sessionId, racerId, onFail }) {
  const settings = camera.settings();
  const recorder = new MediaRecorder(camera.stream, {
    mimeType: recordingType(),
    videoBitsPerSecond: bitrate(settings),
    // Täta nyckelbilder: Chrome lämnar bara ifrån sig MP4 mellan dem, och de gör filmen snabb att spola i.
    videoKeyFrameIntervalDuration: PART_MS,
  });
  const id = await db.addClip({
    sessionId, racerId, type: 'video', source: 'webb', startedAt: Date.now(), timeKnown: true,
    durationMs: 0, size: 0, mime: recorder.mimeType || recordingType(), status: 'recording', runNumber: null,
  });
  const release = db.holdClip(id);

  let seq = 0;
  let size = 0;
  let failed = false;
  let broken = false;
  let saving = Promise.resolve();
  let startedAt;
  let stoppedAt;

  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  const end = () => {
    if (recorder.state === 'inactive') return;
    stoppedAt = performance.now();
    recorder.stop();
  };
  const fail = () => {
    if (failed) return;
    failed = true;
    end();
    onFail();
  };
  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return;
    const n = seq++;
    // I tur och ordning, så att filmen aldrig får ett hål om en bit inte går att spara.
    saving = saving.then(async () => {
      if (broken) return;
      try {
        await db.addPart(id, n, data);
        size += data.size;
      } catch {
        broken = true;
        fail();
      }
    });
  };
  recorder.onerror = fail;

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Inspelningen startade inte')), START_TIMEOUT_MS);
      recorder.onstart = () => { clearTimeout(timer); resolve(); };
      recorder.start(PART_MS);
    });
  } catch (e) {
    recorder.ondataavailable = null;
    try { recorder.stop(); } catch { /* startade aldrig */ }
    await saving;
    await db.deleteClip(id);
    release();
    throw e;
  }
  startedAt = performance.now();

  let finishing;
  return {
    id,
    elapsedMs: () => (stoppedAt ?? performance.now()) - startedAt,
    /** Stoppar och sparar. Returnerar klippet, eller null om inget blev inspelat. */
    stop: (getRacerId) => finishing ??= (async () => {
      try {
        end();
        // Kameran kan ha stängts av systemet, och då har inspelningen redan stoppats.
        stoppedAt ??= performance.now();
        await stopped;
        await saving;
        const clip = await db.get('clips', id);
        if (!size) { await db.deleteClip(id); return null; }
        const info = await probe(await db.clipBlob(clip), 'video');
        return await db.updateClip(id, {
          durationMs: Math.round(stoppedAt - startedAt), ...info,
          racerId: getRacerId(), size, status: 'done', cameraFps: Math.round(settings.frameRate ?? 0) || null,
        });
      } finally {
        release();
      }
    })(),
  };
}

/** Sparar det som syns i kameran just nu som en stillbild. */
export async function takePhoto(video, { sessionId, racerId }) {
  const { videoWidth: width, videoHeight: height } = video;
  const blob = await frameToJpeg(video, width, height, width);
  const id = await db.addClip({
    sessionId, racerId, type: 'photo', source: 'webb', startedAt: Date.now(), timeKnown: true,
    durationMs: 0, size: blob.size, width, height, mime: 'image/jpeg', status: 'saving', runNumber: null,
    thumb: await frameToJpeg(video, width, height, 320, 0.8),
  });
  const release = db.holdClip(id);
  try {
    await db.addPart(id, 0, blob);
    return await db.updateClip(id, { status: 'done' });
  } catch (e) {
    await db.deleteClip(id);
    throw e;
  } finally {
    release();
  }
}
