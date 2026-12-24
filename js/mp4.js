// Läser när en film spelades in ur MP4/MOV-filens moov-box. Filens ändringsdatum duger inte:
// iPhone kan sätta det till när klippet valdes.

const EPOCH_1904 = 2082844800;
const MAX_MOOV = 32 * 1024 * 1024;

/** Inspelningens starttid i ms, eller null om filen inte säger något rimligt. */
export async function recordedAt(blob) {
  try {
    const moov = await findMoov(blob);
    return moov ? appleDate(moov) ?? headerDate(moov) : null;
  } catch {
    return null;
  }
}

async function findMoov(blob) {
  let pos = 0;
  while (pos + 8 <= blob.size) {
    const head = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
    let size = head.getUint32(0);
    const type = String.fromCharCode(...new Uint8Array(head.buffer, 4, 4));
    if (size === 1) size = Number(head.getBigUint64(8));
    if (size === 0) size = blob.size - pos;
    if (size < 8) return null;
    if (type === 'moov') return size > MAX_MOOV ? null : new Uint8Array(await blob.slice(pos, pos + size).arrayBuffer());
    pos += size;
  }
  return null;
}

/** iPhone skriver inspelningstiden med tidszon i metadata, t.ex. 2026-12-24T10:15:12+0100. */
function appleDate(moov) {
  const text = new TextDecoder('latin1').decode(moov);
  if (!text.includes('com.apple.quicktime.creationdate')) return null;
  const m = text.match(/(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)([+-]\d\d):?(\d\d)/);
  return m ? plausible(Date.parse(`${m[1]}${m[2]}:${m[3]}`)) : null;
}

function headerDate(moov) {
  const view = new DataView(moov.buffer);
  for (let pos = 8; pos + 24 <= moov.length;) {
    const size = view.getUint32(pos);
    if (view.getUint32(pos + 4) === 0x6d766864) { // mvhd
      const seconds = view.getUint8(pos + 8) === 1 ? Number(view.getBigUint64(pos + 12)) : view.getUint32(pos + 12);
      return plausible((seconds - EPOCH_1904) * 1000);
    }
    if (size < 8) return null;
    pos += size;
  }
  return null;
}

const plausible = (ms) => (ms > Date.UTC(2000, 0) && ms < Date.now() + 86400000 ? ms : null);
