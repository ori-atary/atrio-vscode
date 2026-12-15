// Shared helpers for both webviews. Everything is built with createElement and textContent: a record's text is
// never parsed as markup. A button only posts an ask to the extension, which checks it.
/* eslint-disable no-unused-vars */
'use strict';

const vscodeApi = acquireVsCodeApi();
const SVGNS = 'http://www.w3.org/2000/svg';

function post(msg) {
  vscodeApi.postMessage(msg);
}

/** h('div', {class: 'x', onclick: fn, title: 't'}, 'text', child) */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVGNS, tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) {
      continue;
    }
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2), v);
    } else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        el.style.setProperty(sk, String(sv));
      }
    } else {
      el.setAttribute(k, v === true ? '' : String(v));
    }
  }
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) {
      continue;
    }
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

function clear(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function btn(label, onclick, cls, title, disabled) {
  return h('button', { class: 'btn ' + (cls || ''), onclick: disabled ? undefined : onclick, title, disabled: !!disabled, 'aria-disabled': disabled ? 'true' : undefined }, label);
}

/** A link that opens a record at its line. */
function srcLink(src, label) {
  if (!src || !src.file) {
    return null;
  }
  const text = label || (src.file + (src.line ? ':' + src.line : ''));
  return h('button', { class: 'link small', title: 'Open ' + src.file + (src.line ? ' at line ' + src.line : ''), onclick: (e) => { e.stopPropagation(); post({ type: 'open', src }); } }, text);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function clock(ms) {
  if (!ms) {
    return '';
  }
  const d = new Date(ms);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function ago(ms, now) {
  if (!ms) {
    return '';
  }
  const sec = Math.max(0, Math.round(((now || Date.now()) - ms) / 1000));
  if (sec < 60) {
    return sec + 's ago';
  }
  if (sec < 3600) {
    return Math.round(sec / 60) + 'm ago';
  }
  if (sec < 86400 * 2) {
    return Math.round(sec / 3600) + 'h ago';
  }
  return Math.round(sec / 86400) + 'd ago';
}

const ACTIVITY_CLASS = {
  working: 'working',
  idle: 'idle',
  'handed over': 'handed',
  'booting again': 'handed',
  'gauge fault': 'fault',
  'no reading': '',
  'no seat': '',
};

function pctClass(r) {
  if (r.pct === null || r.pct === undefined) {
    return '';
  }
  if (r.alarm || r.pct >= r.lineAt) {
    return 'over';
  }
  return r.pct >= r.soonAt ? 'soon' : '';
}

/** The gauge bar with marks at the 55% and 60% lines (or the role's own lines). */
function gaugeBar(r) {
  const pct = r.pct === null || r.pct === undefined ? 0 : r.pct;
  return h('div', { class: 'gauge', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), title: (r.pct === null ? 'No reading since the last compaction' : r.pct + '% of the context window in use') + '; notice at ' + r.soonAt + '%, hand-over at ' + r.lineAt + '%' },
    h('div', { class: 'fill ' + pctClass(r), style: { width: pct + '%' } }),
    h('div', { class: 'mark', style: { left: r.soonAt + '%' } }),
    h('div', { class: 'mark line', style: { left: r.lineAt + '%' } }));
}

function pctText(r) {
  if (!r.session) {
    return '';
  }
  if (r.pct === null || r.pct === undefined) {
    return r.handedOff ? 'handed over' : 'no reading';
  }
  return r.pct + '%';
}

/** The three reset buttons and the message button, the same in the sidebar and on a role's page. */
function roleButtons(r, settings, mini) {
  const m = mini ? ' mini' : '';
  const noSeat = !r.session;
  const why = noSeat ? 'No seat file names a window for this role.' : undefined;
  const safeOff = !settings.safeReset;
  const safeTitle = noSeat ? why : safeOff
    ? 'Experimental and off: turn on atrio.ctoPanel.experimental.safeReset. Sends /compact, only after a recorded hand-over.'
    : !r.handedOff ? 'Needs a recorded hand-over first (Save before reset).' : 'Sends /compact to this window, after its recorded hand-over. Experimental.';
  return h('div', { class: 'btns' },
    btn('Prepare to reset', () => post({ type: 'step', kind: 'prepare', seat: r.seat }), m, why || 'The ' + r.soonAt + '% notice by hand: start no long step. Shows the text before it goes.', noSeat),
    btn('Save before reset', () => post({ type: 'step', kind: 'save', seat: r.seat }), m, why || 'Sends /' + r.oldtonew + ': the hand-over, as at the ' + r.lineAt + '% line. Shows the text before it goes.', noSeat),
    btn('Safe reset', () => post({ type: 'step', kind: 'safeReset', seat: r.seat }), 'danger' + m + (safeOff ? ' off' : ''), safeTitle, noSeat),
    btn('Message', () => post({ type: 'message', seat: r.seat }), m, why || 'Your own words to this window. Shows them before they go.', noSeat));
}

function subAgentLine(r) {
  if (!r.subAgents || !r.subAgents.length) {
    return null;
  }
  const w = r.subAgents.filter((a) => a.kind === 'worker').length;
  const v = r.subAgents.filter((a) => a.kind === 'reviewer').length;
  const o = r.subAgents.length - w - v;
  const parts = [];
  if (w) parts.push(w + ' worker' + (w > 1 ? 's' : ''));
  if (v) parts.push(v + ' reviewer' + (v > 1 ? 's' : ''));
  if (o) parts.push(o + ' other');
  return parts.join(', ') + ' running';
}

function subAgentList(r) {
  if (!r.subAgents || !r.subAgents.length) {
    return null;
  }
  return h('ul', { class: 'subs' }, r.subAgents.map((a) => h('li', {},
    h('span', { class: 'tag ' + a.kind }, a.kind), ' ', a.title, a.background ? h('span', { class: 'muted' }, ' (background)') : null,
    a.startedAt ? h('span', { class: 'muted' }, ' since ' + clock(a.startedAt)) : null)));
}

function stepLine(st) {
  const label = { prepare: 'Prepare to reset', save: 'Save before reset', safeReset: 'Safe reset', message: 'Message' }[st.kind] || st.kind;
  const cls = st.outcome === 'recorded' ? 'ok' : st.outcome === 'not recorded' || st.outcome === 'not sent' ? 'warn' : '';
  return h('li', { class: cls }, h('b', {}, label), ' for the ', st.role, ' (' + clock(st.sentAt) + '): ', st.note);
}
