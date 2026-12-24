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

export const header = (title, back, ...extra) => h('header', {},
  back && h('a', { href: back, className: 'back', ariaLabel: 'Tillbaka' }, '‹'),
  h('h1', {}, title), ...extra);

export const field = (label, input) => h('label', { className: 'field' }, h('span', {}, label), input);

export const formatDate = (date) => new Date(`${date}T12:00`).toLocaleDateString('sv-SE',
  { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const formatTime = (ms) => new Date(ms).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

/** Vald rad i en lista med knappar, t.ex. åkare. `null` är okänd åkare. */
export function racerChips(racers, selected, onSelect) {
  const chip = (id, label) => h('button', {
    type: 'button', className: 'chip', ariaPressed: String(id === selected), onclick: () => onSelect(id),
  }, label);
  return h('div', { className: 'chips' },
    racers.map((r) => chip(r.id, `${r.firstName} ${r.lastName}`.trim())), chip(null, 'Okänd åkare'));
}

export function filePicker({ label, accept, multiple, capture, className, onFiles }) {
  const input = h('input', {
    type: 'file', accept, multiple,
    onchange: () => { const files = [...input.files]; input.value = ''; if (files.length) onFiles(files); },
  });
  if (capture) input.setAttribute('capture', 'environment');
  return h('label', { className: `button ${className ?? ''}` }, label, input);
}
