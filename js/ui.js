// Små byggstenar för gränssnittet.

/** Skapar ett element. Text läggs alltid in som text, aldrig som HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

let toastTimer;
/** Kort meddelande längst ned, med en valfri knapp. */
export function toast(text, action, ms = 5000) {
  const el = document.getElementById('toast');
  clearTimeout(toastTimer);
  const hide = () => { el.hidden = true; };
  el.replaceChildren(h('span', {}, text), ...(action
    ? [h('button', { onclick: () => { hide(); action.run(); } }, action.label)] : []));
  el.hidden = false;
  toastTimer = setTimeout(hide, ms);
}

/** Frågar innan något raderas. */
export function confirmDialog(text, okLabel) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(dialog.returnValue === 'ok'); } },
      h('p', {}, text),
      h('form', { method: 'dialog', className: 'row' },
        h('button', { value: 'nej' }, 'Avbryt'),
        h('button', { value: 'ok', className: 'danger' }, okLabel)));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Frågar efter en text. `check` returnerar ett felmeddelande eller null. Avbryt ger null. */
export function promptDialog({ text, value, okLabel, check }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { value, ariaLabel: text, autocomplete: 'off', oninput: () => { error.textContent = ''; } });
    const error = h('p', { className: 'error', role: 'alert' });
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(result); } },
      h('p', {}, text),
      h('form', { onsubmit: (e) => {
        e.preventDefault();
        error.textContent = check(input.value) ?? '';
        if (!error.textContent) { result = input.value; dialog.close(); }
      } }, input, error,
      h('div', { className: 'row' },
        h('button', { type: 'button', onclick: () => dialog.close() }, 'Avbryt'),
        h('button', { className: 'primary' }, okLabel))));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Låter användaren välja ett av alternativen `[värde, text]`. Avbryt ger undefined. */
export function chooseDialog(text, options) {
  return new Promise((resolve) => {
    let result;
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(result); } },
      h('p', {}, text),
      h('div', { className: 'stack' },
        options.map(([value, label]) => h('button', { onclick: () => { result = value; dialog.close(); } }, label)),
        h('button', { onclick: () => dialog.close() }, 'Avbryt')));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Visar en bild som ligger i databasen. */
export function blobImage(blob, alt, className) {
  const url = URL.createObjectURL(blob);
  const done = () => URL.revokeObjectURL(url);
  return h('img', { className, src: url, alt, onload: done, onerror: done });
}

export const dot = (color) => {
  const el = h('span', { className: 'dot' });
  el.style.background = color;
  return el;
};

export const header = (title, back, ...extra) => h('header', {},
  back && h('a', { href: back, className: 'back', ariaLabel: 'Tillbaka' }, '‹'),
  h('h1', {}, title), ...extra);

export const field = (label, input) => h('label', { className: 'field' }, h('span', {}, label), input);

export const formatDate = (date) => new Date(`${date}T12:00`).toLocaleDateString('sv-SE',
  { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const formatTime = (ms) => new Date(ms).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

/** Vald rad i en lista med knappar, t.ex. åkare. `null` är okänd åkare. */
export function racerChips(racers, selected, onSelect, colorOf = () => null) {
  const chip = (id, label, color) => h('button', {
    type: 'button', className: 'chip', ariaPressed: String(id === selected), onclick: () => onSelect(id),
  }, color && dot(color), label);
  return h('div', { className: 'chips' },
    racers.map((r) => chip(r.id, `${r.firstName} ${r.lastName}`.trim(), colorOf(r))), chip(null, 'Okänd åkare'));
}

/** Flikar. `pages` är `[rubrik, innehåll]`. Returnerar flikraden och sidorna. */
export function tabs(selected, onSelect, pages) {
  const panels = pages.map(([, content]) => h('div', { role: 'tabpanel' }, content));
  const buttons = pages.map(([label], i) => h('button', { role: 'tab', onclick: () => { onSelect(i); show(i); } }, label));
  const show = (tab) => pages.forEach((_, i) => {
    panels[i].hidden = i !== tab;
    buttons[i].ariaSelected = String(i === tab);
  });
  show(selected);
  return [h('div', { role: 'tablist', className: 'tabs' }, buttons), ...panels];
}

export function filePicker({ label, accept, multiple, capture, className, onFiles }) {
  const input = h('input', {
    type: 'file', accept, multiple,
    onchange: () => { const files = [...input.files]; input.value = ''; if (files.length) onFiles(files); },
  });
  if (capture) input.setAttribute('capture', 'environment');
  return h('label', { className: `button ${className ?? ''}` }, label, input);
}
