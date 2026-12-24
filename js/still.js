// Stillbilder: ta en ruta ur filmen, bränna in ritningar och krympa bilder för SSLK Coachen.

import { FULL, heightOf, paint, visiblePart, widthOf } from './drawing.js';

const MAX_SIDE = 1920;
/** SSLK Coachen tar emot 700 kB. */
const MAX_UPLOAD = 600 * 1024;

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

const toJpeg = (canvas, quality = 0.9) => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Bilden kunde inte sparas'))), 'image/jpeg', quality);
});

export async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = canvasOf(img.naturalWidth, img.naturalHeight);
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Den del av filmen eller fotot som syns i zoomen, i filmens upplösning men högst 1920 punkter. */
export function captureStill(source, width, height, viewport) {
  const part = visiblePart(FULL, viewport);
  const w = width * widthOf(part);
  const h = height * heightOf(part);
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = canvasOf(w * scale, h * scale);
  canvas.getContext('2d').drawImage(source, part.left * width, part.top * height, w, h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Den beskurna bilden med ritningarna inbrända. */
export function renderStill(image, drawings, crop) {
  const area = crop ?? FULL;
  const canvas = canvasOf(image.width * widthOf(area), image.height * heightOf(area));
  paint(canvas.getContext('2d'), { image, drawings, crop: area, visible: area, width: canvas.width, height: canvas.height });
  return canvas;
}

export const stillToJpeg = (canvas) => toJpeg(canvas);

/** Bilden som data-URL på högst 600 kB, med sina mått. */
export async function uploadJpeg(blob) {
  let canvas = await loadImage(blob);
  let jpeg = blob;
  while (jpeg.size > MAX_UPLOAD) {
    for (const quality of [0.85, 0.75, 0.65]) {
      jpeg = await toJpeg(canvas, quality);
      if (jpeg.size <= MAX_UPLOAD) break;
    }
    if (jpeg.size <= MAX_UPLOAD) break;
    const smaller = canvasOf(canvas.width * 0.8, canvas.height * 0.8);
    smaller.getContext('2d').drawImage(canvas, 0, 0, smaller.width, smaller.height);
    canvas = smaller;
  }
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([jpeg], { type: 'image/jpeg' }));
  });
  return { data, width: canvas.width, height: canvas.height };
}
