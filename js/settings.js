// Videoinställningarna. Sparas på telefonen.
const KEY = 'alpinecam-video';
const DEFAULTS = { height: 1080, fps: 60 };

export function videoSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return DEFAULTS;
  }
}

export const saveVideoSettings = (value) => localStorage.setItem(KEY, JSON.stringify(value));
