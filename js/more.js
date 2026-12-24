import * as coachen from './coachen.js';
import { COACHEN_URL } from './config.js';
import { formatBytes } from './domain.js';
import { syncButton, syncMessage } from './panels.js';
import { recordingType } from './recorder.js';
import { coachenSettings, videoSettings, youtubeSettings } from './settings.js';
import { field, h, header, toast } from './ui.js';
import { applyUpdate, updateWaiting } from './update.js';
import { VERSION } from './version.js';
import { zoomLabel } from './zoom.js';
import * as youtube from './youtube.js';

const isIphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

export async function moreView({ redraw }) {
  const settings = videoSettings.get();
  const change = (key) => (e) => videoSettings.set({ [key]: Number(e.target.value) });
  const select = (key, options) => h('select', { onchange: change(key) }, options.map(([value, label]) =>
    h('option', { value, selected: settings[key] === value }, label)));

  const { quota, usage } = await navigator.storage?.estimate?.() ?? {};
  const hasUpdate = await updateWaiting();
  const checkForUpdate = async (e) => {
    e.target.disabled = true;
    try {
      if (await updateWaiting(true)) { redraw(); return; }
      toast('Du har den senaste versionen.');
    } catch {
      toast('Det gick inte att söka. Kontrollera nätet.');
    }
    e.target.disabled = false;
  };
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
      field('Upplösning', select('height', [[720, '720p'], [1080, '1080p'], [2160, '4K']])),
      field('Bilder per sekund', select('fps', [[60, '60'], [30, '30']])),
      h('p', { className: 'sub' }, 'Webbläsaren väljer det närmaste kameran klarar. Det verkliga värdet syns i kameravyn och på varje klipp.')),
    coachenSection(redraw),
    youtubeSection(redraw),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Lagring'),
      h('p', {}, 'Klippen ligger bara i den här webbappen. De försvinner om appen tas bort eller om webbplatsens data rensas, så spara viktiga klipp i Bilder med Dela eller spara.'),
      h('p', {}, usage >= 0 && quota ? `Använder ${formatBytes(usage)}. Ungefär ${formatBytes(quota - usage)} till får plats.` : 'Webbläsaren visar inte hur mycket som är ledigt.'),
      h('p', {}, persisted ? 'Skyddad mot automatisk rensning: ja.' : 'Skyddad mot automatisk rensning: nej.'),
      !persisted && h('button', { onclick: protect }, 'Skydda klippen')),
    h('section', { className: 'pad stack' },
      h('h2', {}, 'Appen'),
      h('p', {}, `Version ${VERSION}.${hasUpdate ? ' Det finns en nyare.' : ''}`),
      hasUpdate
        ? h('button', { className: 'primary', onclick: applyUpdate }, 'Uppdatera nu')
        : h('button', { onclick: checkForUpdate }, 'Sök efter uppdatering'),
      h('p', { className: 'sub' }, `Installerad: ${isInstalled() ? 'ja' : 'nej'}. Inspelningsformat: ${recordingType() ?? 'stöds inte'}.`),
      h('p', { className: 'sub' }, settings.zoomRange
        ? `Kamerans zoom i webbläsaren: ${settings.zoomRange.map(zoomLabel).join(' till ')}.`
        : 'Kamerans zoom visas här när du har öppnat kameran, om webbläsaren kan styra den.')),
  ].filter(Boolean);
}

function coachenSection(redraw) {
  const { url, username, lastSync, expired } = coachenSettings.get();
  if (coachen.isLoggedIn()) {
    return h('section', { className: 'pad stack' },
      h('h2', {}, 'SSLK Coachen'),
      h('p', {}, `Inloggad som ${username}.`),
      h('p', { className: 'sub' }, lastSync
        ? `Åkare och pass hämtades senast ${new Date(lastSync).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}.`
        : 'Åkare och pass har inte hämtats än.'),
      syncButton('Hämta åkare och pass', { className: 'primary' }, redraw),
      h('button', { onclick: () => { coachen.logout(); redraw(); } }, 'Logga ut'));
  }
  const error = h('p', { className: 'error', role: 'alert' }, expired ? 'Inloggningen har gått ut. Logga in igen.' : '');
  const button = h('button', { className: 'primary' }, 'Logga in');
  const logIn = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    error.textContent = '';
    button.disabled = true;
    button.textContent = 'Loggar in …';
    try {
      toast(syncMessage(await coachen.login({ url: f.get('url'), username: f.get('username'), password: f.get('password') })), null, 8000);
      redraw();
    } catch (e2) {
      error.textContent = e2.message;
      button.disabled = false;
      button.textContent = 'Logga in';
      // Inloggningen kan ha lyckats även om hämtningen inte gjorde det.
      if (coachen.isLoggedIn()) { toast(e2.message); redraw(); }
    }
  };
  return h('section', { className: 'pad stack' },
    h('h2', {}, 'SSLK Coachen'),
    h('p', { className: 'sub' }, 'Logga in med ditt tränarkonto för att hämta åkare och kommande pass och publicera filmer till åkarna. Appen fungerar som vanligt utan inloggning.'),
    h('form', { className: 'stack', onsubmit: logIn },
      field('Användarnamn', h('input', { name: 'username', value: username, autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true })),
      field('Lösenord', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
      h('details', {}, h('summary', {}, 'Annan adress'),
        field('Adress', h('input', { name: 'url', value: url, placeholder: COACHEN_URL, inputMode: 'url', autocapitalize: 'none', autocomplete: 'off' }))),
      error, button));
}

function youtubeSection(redraw) {
  const { connected, wifiOnly } = youtubeSettings.get();
  const title = h('h2', {}, 'YouTube');
  if (!youtube.isConfigured()) {
    return h('section', { className: 'pad stack' }, title,
      h('p', { className: 'sub' }, 'Uppladdningen är inte inställd än. Du kan klistra in YouTube-länkar på klippen så länge.'));
  }
  const wifi = h('input', { type: 'checkbox', checked: wifiOnly, onchange: () => youtubeSettings.set({ wifiOnly: wifi.checked }) });
  return h('section', { className: 'pad stack' }, title,
    h('p', { className: 'sub' }, connected
      ? 'Inloggad. Google ber dig logga in igen efter en timme. Appen måste vara öppen medan klippen laddas upp.'
      : 'Logga in med ditt Google-konto för att ladda upp passets klipp till din YouTube-kanal som olistade videor. Länken sparas på klippet.'),
    youtube.knowsNetwork()
      ? h('label', { className: 'check' }, wifi, h('span', {}, 'Ladda bara upp på wifi'))
      : h('p', { className: 'sub' }, 'Webbläsaren kan inte se om telefonen använder wifi. Kontrollera det själv innan du laddar upp.'),
    connected
      ? h('button', { onclick: () => { youtube.logout(); redraw(); } }, 'Logga ut från YouTube')
      : h('button', { className: 'primary', onclick: () => youtube.login() }, 'Logga in med Google'));
}
