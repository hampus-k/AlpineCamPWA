// Hjälp för film- och bildfiler: hämta in dem, göra miniatyrer, mäta bildfrekvens och dela.

import * as db from './db.js';
import { clipFileName, extension } from './domain.js';
import { recordedAt } from './mp4.js';

const THUMB_WIDTH = 320;
const PROBE_TIMEOUT_MS = 8000;

const event = (target, name) => new Promise((resolve, reject) => {
  target.addEventListener(name, resolve, { once: true });
  target.addEventListener('error', () => reject(target.error ?? new Error(name)), { once: true });
});

const timeout = (promise, ms) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
};

const toJpeg = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

/** Ritar en video- eller bildruta till JPEG. */
export function frameToJpeg(source, width, height, maxWidth, quality = 0.92) {
  const scale = Math.min(1, maxWidth / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return toJpeg(canvas, quality);
}

/** Mått, längd och miniatyr. Fält som inte går att läsa utelämnas, så att klippet ändå kan sparas. */
export async function probe(blob, type) {
  const url = URL.createObjectURL(blob);
  try {
    return await timeout(type === 'video' ? probeVideo(url) : probeImage(url), PROBE_TIMEOUT_MS);
  } catch {
    return {};
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function probeImage(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const { naturalWidth: width, naturalHeight: height } = img;
  return { width, height, thumb: await frameToJpeg(img, width, height, THUMB_WIDTH, 0.8) };
}

async function probeVideo(url) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await event(video, 'loadeddata');
    const info = { width: video.videoWidth, height: video.videoHeight };
    // Inspelningar från webbläsaren saknar ibland längd. Då gäller tiden som mättes vid inspelningen.
    if (Number.isFinite(video.duration)) info.durationMs = Math.round(video.duration * 1000);
    const seeked = event(video, 'seeked');
    video.currentTime = Math.min(0.5, (info.durationMs ?? 0) / 2000);
    await seeked;
    info.thumb = await frameToJpeg(video, info.width, info.height, THUMB_WIDTH, 0.8);
    return info;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/** Sparar en vald fil som ett klipp i passet. `source` är 'kameraapp' eller 'bilder'. */
export async function importFile(file, { sessionId, racerId, source }) {
  const type = file.type.startsWith('image/') ? 'photo' : 'video';
  const takenAt = type === 'video' ? await recordedAt(file) : null;
  const clip = {
    sessionId, racerId, type, source,
    startedAt: takenAt ?? file.lastModified ?? Date.now(),
    timeKnown: takenAt != null,
    durationMs: 0, size: file.size, mime: file.type || 'video/mp4', status: 'saving', runNumber: null,
  };
  const id = await db.addClip(clip);
  const release = db.holdClip(id);
  try {
    await db.addPart(id, 0, file);
    return await db.updateClip(id, { ...await probe(file, type), status: 'done' });
  } catch (e) {
    await db.deleteClip(id);
    throw e;
  } finally {
    release();
  }
}

/**
 * Mäter bildfrekvensen medan filmen spelas eller kameran går. Tar mittvärdet av tiden mellan bilderna
 * i filmens egen tid, så att varken uppspelningshastighet eller enstaka tappade bilder spelar roll.
 * Returnerar en funktion som avbryter.
 */
export function measureFps(video, onResult) {
  if (!video.requestVideoFrameCallback) return () => {};
  const SAMPLES = 45;
  const intervals = [];
  let last;
  let handle;
  const step = (_, meta) => {
    const frames = last && meta.presentedFrames - last.presentedFrames;
    const seconds = last && meta.mediaTime - last.mediaTime;
    if (frames > 0 && seconds > 0 && !video.seeking && !video.paused) intervals.push(seconds / frames);
    last = meta;
    if (intervals.length === SAMPLES) {
      onResult(Math.round(1 / intervals.sort((a, b) => a - b)[(SAMPLES - 1) / 2]));
      return;
    }
    handle = video.requestVideoFrameCallback(step);
  };
  handle = video.requestVideoFrameCallback(step);
  return () => video.cancelVideoFrameCallback(handle);
}

export const fileNameOf = (clip, racer) =>
  clipFileName({ startedAt: clip.startedAt, racer, runNumber: clip.runNumber, ext: extension(clip.mime) });

export const canShare = (file) => Boolean(navigator.canShare?.({ files: [file] }));

export function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/** Öppnar delningsmenyn, eller laddar ned filen där den inte finns. */
export async function shareFile(file) {
  if (!canShare(file)) { download(file); return; }
  try {
    await navigator.share({ files: [file] });
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
  }
}
