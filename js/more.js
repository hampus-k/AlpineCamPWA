import { formatBytes } from './domain.js';
import { recordingType } from './recorder.js';
import { saveVideoSettings, videoSettings } from './settings.js';
import { field, h, header, toast } from './ui.js';

const isIphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

export async function moreView({ redraw }) {
  const settings = videoSettings();
  const change = (key) => (e) => { settings[key] = Number(e.target.value); saveVideoSettings(settings); };
  const select = (key, options) => h('select', { onchange: change(key) }, options.map(([value, label]) =>
    h('option', { value, selected: settings[key] === value }, label)));

  const { quota, usage } = await navigator.storage?.estimate?.() ?? {};
  const persisted = await navigator.storage?.persisted?.() ?? false;
  const protect = async () => {
    const ok = await navigator.storage?.persist?.();
    toast(ok ? 'Klippen är skyddade.' : 'Webbläsaren sa nej. Lägg appen på hemskärmen och försök igen.');
    redraw();
  };

  return [
    header('Mer'),
    !isInstalled() && h('section', { className: 'pad stack' },
      h('h2', {}, 'Installera appen'),
      h('p', {}, isIphone
        ? 'Öppna sidan i Safari, tryck på Dela och välj Lägg till på hemskärmen. Gör det innan du lägger in något: appen på hemskärmen har en egen lagring.'
        : 'Öppna webbläsarens meny och välj Installera app eller Lägg till på startskärmen.')),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Video i webbappen'),
      field('Upplösning', select('height', [[1080, '1080p'], [2160, '4K']])),
      field('Bilder per sekund', select('fps', [[60, '60'], [30, '30']])),
      h('p', { className: 'sub' }, 'Webbläsaren väljer det närmaste kameran klarar. Det verkliga värdet syns i kameravyn och på varje klipp.')),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Lagring'),
      h('p', {}, 'Klippen ligger bara i den här webbappen. De försvinner om appen tas bort eller om webbplatsens data rensas, så spara viktiga klipp i Bilder med Dela eller spara.'),
      h('p', {}, usage >= 0 && quota ? `Använder ${formatBytes(usage)}. Ungefär ${formatBytes(quota - usage)} till får plats.` : 'Webbläsaren visar inte hur mycket som är ledigt.'),
      h('p', {}, persisted ? 'Skyddad mot automatisk rensning: ja.' : 'Skyddad mot automatisk rensning: nej.'),
      !persisted && h('button', { onclick: protect }, 'Skydda klippen')),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Telefonen'),
      h('p', { className: 'sub' }, `Installerad: ${isInstalled() ? 'ja' : 'nej'}. Inspelningsformat: ${recordingType() ?? 'stöds inte'}.`)),
  ].filter(Boolean);
}
