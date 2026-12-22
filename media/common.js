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
// A div or SVG group that acts as a button: reachable by Tab, and Enter or Space runs it.
function pressable(fn, label) {
  return { role: 'button', tabindex: '0', 'aria-label': label, onclick: fn,
    onkeydown: (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); fn(); } } };
}

// The first sentence, short enough for a headline. Dated or path-like file names and commit hashes are left out,
// since the record's link already gives the source; a plain name such as CLAUDE.md stays.
function headline(text) {
  let t = String(text || '').replace(/`/g, '')
    .replace(/[^\s(),]*[/\d][^\s(),]*\.(md|json|ts|js|py)\b/g, '')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g, '')
    .replace(/\(\s*(see|in|from|at)?[,;\s]*\)/gi, '')
    .replace(/\s+([,;:)])/g, '$1')
    .replace(/\s+/g, ' ').trim();
  t = t.split(/(?<=[.;!?])\s/)[0].replace(/[.;:,]$/, '');
  // Whatever was left out is marked: the whole text is on hover and a click away.
  const all = String(text || '').replace(/`/g, '').replace(/\s+/g, ' ').trim().replace(/[.;:,]$/, '');
  return t.length > 64 ? t.slice(0, 62).replace(/[\s,;:(]+\S*$/, '') + '\u2026' : t && t !== all ? t + '\u2026' : t;
}

/**
 * A record's text for a manager's eye: a bracket that holds nothing but references (a record's file, a message or brief
 * id, a branch, a commit) is set small and quiet. Nothing is ever left out: what looks like a reference can be the
 * very thing a decision is about.
 */
const REF_ONLY = new RegExp('^\\s*(?:(?:see|in|at|by|per|record|records|brief|branch|branches|head|commit|consult|one|two|three|four|five|six|\\d{1,2})\\s+)?(?:' +
  '[^\\s()]*(?:\\/|\\d)[^\\s()]*\\.(?:md|json|ts|js|py|html)(?::\\d+)?|(?:issue|issues|design|feature|fix|bugfix|hotfix|release|docs|chore|origin|claude|duet)\\/[\\w./*-]+|\\/(?:cto|tl|architect)\\/\\d+|' +
  '[a-z][a-z0-9-]*-\\d{8}-\\d+(?:\\/[\\w/-]+)?|(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40})\\s*$', 'i');
function quiet(text, inline) {
  const mark = inline || ((x) => x);
  const out = [];
  let at = 0;
  const t = String(text || '');
  for (const m of t.matchAll(/\(([^()]*)\)/g)) {
    if (m[1].split(/[,;]|\sand\s/).every((x) => REF_ONLY.test(x))) {
      out.push(mark(t.slice(at, m.index)), h('span', { class: 'ref' }, m[0]));
      at = m.index + m[0].length;
    }
  }
  out.push(mark(t.slice(at)));
  return out;
}

/** Whether the recommendation says more than the button marked for it: a condition or an exception is then shown. */
function saysMore(sm) {
  const plain = (x) => String(x || '').toLowerCase().replace(/[.\s]+$/, '');
  const marked = (sm.options || []).find((o) => o.recommended);
  const said = plain(sm.recommendation);
  return !marked || !(said === plain(marked.label) || said === plain(marked.label).split(': ')[0] || said === plain(marked.label).split(': ')[1]);
}


/** A brief's id without its project prefix: atrio-20261214-8 and ceo-trio-20261211-2 read 20261214-8, 20261211-2. */
function shortId(id) {
  return String(id).replace(/^[a-z][a-z0-9-]*?-(?=\d{8}-\d)/, '');
}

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
  supervising: 'working',
  idle: 'idle',
  'handed over': 'handed',
  booting: 'handed',
  compacting: 'handed',
  'past the short-step line': 'working',
  'at the hand-over line': 'working',
  draining: 'working',
  'gauge fault': 'fault',
  'no reading': '',
  'no seat': '',
};

/** The activity in words: "supervising 1 worker, 1 reviewer" where the view model words it, else the activity. */
function activityWord(r) {
  return r.activityLabel || r.activity;
}

/**
 * Lane lines without machine paths: a worktree folder or an absolute path ("started in .worktrees/x-export",
 * "D:\tmp\..."), with the "in" or "at" before it, is left out. A path in backticks or quotes is taken whole, spaces
 * and all. A bare path is taken only where it plainly ends (at the end, before punctuation, or before a word with no
 * slash in it); otherwise, as with "C:\Program Files\x", the text stays as written: better a path shown than a word
 * cut. The record's link and the hover keep the line whole.
 */
const PATH_START = '(?:[A-Za-z]:[\\\\/]|/(?:tmp|home|Users|mnt|var|private|srv|opt)/|[\\w.-]*worktrees?[\\\\/])';
const PATH_TOKEN = '(?:`' + PATH_START + '[^`]*`|"' + PATH_START + '[^"]*"|' +
  PATH_START + '(?:[^\\s`"\',;)]*[^\\s`"\',;).])?(?=$|[,.;:)]|\\s+(?!\\S*[\\\\/])))';
function noPaths(text) {
  return String(text || '')
    .replace(new RegExp('\\s+(?:in|at|under|from|into)\\s+' + PATH_TOKEN, 'g'), '')
    .replace(new RegExp('(^|[\\s(])' + PATH_TOKEN, 'g'), '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * The role guard as a small status dot, its sentence on hover: set (the hook and ATRIO_PY), part set (the hook
 * without ATRIO_PY in the local settings), or not set.
 */
function guardDot(g) {
  const state = !g.hookInSettings ? 'off' : g.interpreterSet ? 'on' : 'part';
  const sentence = !g.hookInSettings
    ? 'Role guard: no hook is set in the project settings.'
    : 'Role guard: the hook is set in ' + g.src.file + (g.interpreterSet ? '.' : ', but ATRIO_PY is not set in the local settings.');
  // The state is in a word too, not only in the dot's colour or the hover; the span takes focus for the keyboard.
  const word = { on: 'on', part: 'partly set', off: 'off' }[state];
  return h('span', { class: 'guard', title: sentence, tabindex: '0', 'aria-label': sentence },
    h('span', { class: 'dot guard-' + state, 'aria-hidden': 'true' }), ' Role guard ', h('span', { class: 'muted' }, word));
}

function pctClass(r) {
  if (r.pct === null || r.pct === undefined) {
    return '';
  }
  if (r.alarm || r.pct >= r.lineAt) {
    return 'over';
  }
  if (r.pct >= r.soonAt) {
    return 'soon';
  }
  return r.heavyAt !== undefined && r.pct >= r.heavyAt ? 'heavy' : '';
}

/** The words for a hover on the percentage or the bar: tokens in use, the line passed, then every line. */
function gaugeTitle(r) {
  const head = r.gaugeHead ? r.gaugeHead : r.pct === null || r.pct === undefined
    ? 'No reading since the last compaction'
    : r.pct + '% of the context window in use' + (r.tokens ? ' (' + r.tokens + ')' : '');
  const lines = (r.marks || []).map((m) => m.label);
  return [head, r.past || null, r.windowSize ? 'Window: ' + r.windowSize : null, '', 'Lines:'].concat(lines).filter((x) => x !== null).join('\n');
}

/**
 * The gauge bar with a mark at each line, each with its words on hover. A v2.7 seat's marks are the gauge's own named
 * lines, placed by tokens; the bar prints no percent for it, and with no lines yet it has no marks.
 */
function gaugeBar(r) {
  const pct = r.pct === null || r.pct === undefined ? 0 : r.pct;
  const named = r.form === 'v2.7';
  const marks = named ? r.marks || [] : r.marks && r.marks.length ? r.marks : [{ at: r.soonAt, kind: 'soon', label: r.soonAt + '%' }, { at: r.lineAt, kind: 'line', label: r.lineAt + '%' }];
  const valueText = named ? pctText(r) : pct + '%';
  // A v2.7 bar is a meter in tokens: from 0 to the window, at the reading.
  const max = named && r.meterMax ? String(r.meterMax) : '100';
  const now = named ? (r.meterNow !== undefined && r.meterNow !== null ? String(r.meterNow) : '0') : String(pct);
  return h('div', { class: 'gauge', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': max, 'aria-valuenow': now, 'aria-valuetext': valueText + (r.past ? ', ' + r.past : ''), title: gaugeTitle(r) },
    h('div', { class: 'fill ' + pctClass(r), style: { width: pct + '%' } }),
    marks.map((m) => h('div', { class: 'mark ' + m.kind, style: { left: m.at + '%' }, title: m.label })));
}

/** One line under the bar once the reading passes a line: what that line asks. */
function pastLine(r) {
  return r.session && r.past ? h('div', { class: 'small past ' + pctClass(r) }, r.past) : null;
}

function pctText(r) {
  // A sub-project's Team Lead has no gauge: its context in tokens, by its own transcript, or nothing.
  if (r.sub) {
    return r.readingText || '';
  }
  if (!r.session) {
    return '';
  }
  if (r.pct === null || r.pct === undefined) {
    return r.noReadingText || (r.handedOff ? 'handed over' : 'no reading');
  }
  return r.readingText || r.pct + '%';
}

/** The reading for a tab's or a node's label: the percent, or a v2.7 seat's tokens; empty with no reading. */
function readingShort(r) {
  return r.pct === null || r.pct === undefined ? '' : r.readingText || r.pct + '%';
}

/** The percentage, with tokens in use and the lines on hover. */
function pctSpan(r) {
  return h('span', { class: 'pct ' + pctClass(r), title: r.session && !r.sub ? gaugeTitle(r) : null }, pctText(r));
}

const STEP_NAMES = { prepare: 'Prepare to reset', save: 'Save before reset', compact: 'Compact' };

/** What a press of an open step does, for its hover. */
function stepHint(r, kind) {
  if (kind === 'prepare') {
    return (r.form === 'v2.7' ? 'The short-step line\'s notice by hand' : 'The ' + r.soonAt + '% notice by hand') + ': start no long step. Asks yes or no first, then shows the text before it goes.';
  }
  return kind === 'save' ? 'Sends /' + r.oldtonew + ': the hand-over, as at the hand-over line. Shows the text before it goes.' : 'Sends /compact: the window compacts and boots again as the same role. Shows the text before it goes. Not yet proven by hand.';
}

/**
 * The compact-roleopt set, the same in the sidebar and on a role's page: three steps in order, each ticked only on a
 * record (the host works it out; this only draws it). A step that may not be pressed stays reachable by the keyboard,
 * says why on hover and to a screen reader, and does nothing.
 */
function compactSet(r, mini) {
  const c = r.compact;
  if (!c) {
    return null;
  }
  const m = mini ? ' mini' : '';
  const items = c.steps.map((st, i) => {
    const id = 'step-' + r.seat + '-' + st.kind;
    const locked = st.state === 'locked';
    const done = st.state === 'done';
    const press = () => post({ type: 'step', kind: st.kind, seat: r.seat });
    const button = h('button', {
      class: 'btn step' + m + (locked ? ' off' : ''),
      'data-key': id,
      title: locked ? st.why : stepHint(r, st.kind),
      'aria-disabled': locked ? 'true' : undefined,
      'aria-describedby': id + (locked ? '-why ' + id + '-say' : '-say'),
      onclick: locked ? undefined : press,
    }, String(i + 1) + ' ' + STEP_NAMES[st.kind], st.kind === 'compact' ? h('span', { class: 'unproven' }, ' (not yet proven by hand)') : null);
    return h('li', { class: 'cstep ' + st.state },
      h('div', { class: 'cstep-head' },
        h('span', { class: 'tick', 'aria-hidden': 'true' }, done ? '\u2713' : ''),
        button),
      h('div', { class: 'small cstep-say' + (done ? '' : ' muted'), id: id + '-say' }, st.say),
      locked ? h('span', { class: 'sr-only', id: id + '-why' }, st.why) : null,
      st.note ? h('div', { class: 'small muted cstep-say' }, st.note) : null,
      st.confirm ? h('button', {
        class: 'link small cstep-confirm',
        'data-key': id + '-confirm',
        title: (st.kind === 'save' ? 'Only if you know the file is pushed, or needs no push.' : 'Only if you saw the window take the notice.') + ' You are asked once more.',
        onclick: () => post({ type: st.kind === 'save' ? 'confirmPush' : 'confirmPrepare', seat: r.seat }),
      }, st.kind === 'save' ? 'Confirm it yourself' : 'It answered: confirm') : null);
  });
  return h('div', { class: 'compact-set', role: 'group', 'aria-label': 'compact-roleopt for the ' + r.label },
    h('div', { class: 'compact-title' }, 'compact-roleopt'),
    h('ol', { class: 'csteps' }, items),
    c.last ? h('div', { class: 'note' }, c.last) : null);
}

function subAgentLine(r) {
  if (!r.subAgents || !r.subAgents.length) {
    return null;
  }
  const w = r.subAgents.filter((a) => a.kind === 'worker').length;
  const v = r.subAgents.filter((a) => a.kind === 'reviewer').length;
  const hp = r.subAgents.filter((a) => a.kind === 'helper').length;
  const o = r.subAgents.length - w - v - hp;
  const parts = [];
  if (w) parts.push(w + ' worker' + (w > 1 ? 's' : ''));
  if (v) parts.push(v + ' reviewer' + (v > 1 ? 's' : '') + inferredCount(r.subAgents, v));
  if (hp) parts.push(hp + ' helper' + (hp > 1 ? 's' : ''));
  if (o) parts.push(o + ' other');
  return parts.join(', ') + ' running';
}

/** " (inferred)" where each of the `of` counted was read from a title, " (1 inferred)" where only some were. */
function inferredCount(subs, of) {
  const n = subs.filter((a) => a.kindFrom).length;
  return !n ? '' : n === of ? ' (inferred)' : ' (' + n + ' inferred)';
}

/** The kind in words, for a label that carries no tag. */
function kindSaid(a) {
  return a.kind + (a.kindFrom ? ' (inferred)' : '');
}

/** A role by its seat, or a sub-project's Team Lead by its id. */
function findRole(d, seat) {
  return d.roles.find((x) => x.seat === seat) || (d.teamLeads || []).find((x) => x.seat === seat);
}

const KIND_FROM = 'inferred: its agent type says nothing, and its title says it reviews';

/** Said beside a kind that was read from the title. */
function kindMark(a) {
  return a.kindFrom ? h('span', { class: 'tag src', title: KIND_FROM }, 'inferred') : null;
}

const NO_GAUGE = 'no gauge in this window';
const NO_STEPS = 'A sub-project\'s Team Lead has no gauge: the panel offers it no hand-over steps and prepares no text for it';
const LEAD_LIMIT = NO_STEPS + ', and its window is inferred.';

/** Where a sub-project's status line comes from: a record that opens, or the transcript, said in words. */
function leadSource(r) {
  if (!r.statusSrc) {
    return null;
  }
  return /^transcript/.test(r.statusSrc.file) ? h('span', { class: 'muted small' }, '(from its transcript on this machine)') : srcLink(r.statusSrc, 'source');
}

/** "no gauge in this window", with the window marked inferred; how it was matched is on hover. */
function leadWindow(r) {
  if (!r.sub.windowFound) {
    return null;
  }
  return h('span', { title: LEAD_LIMIT }, NO_GAUGE, ' \u00b7 window ', h('span', { class: 'tag src', title: r.sub.why }, 'inferred'));
}

/** Opens a role's tab on its Sub-agents section. */
function openSubAgents(r) {
  post({ type: 'openTab', tab: 'role:' + r.seat, focus: 'subagents' });
}

/** Asks the host to open a sub-agent's own transcript, read-only: by the role and the sub-agent's id, never a path. */
function openSubTranscript(r, a) {
  post({ type: 'openSubAgent', seat: r.seat, id: a.id });
}

/** The sidebar's list: each row its kind, its lane and its latest step, briefly; a row opens its transcript. */
function subAgentList(r) {
  if (!r.subAgents || !r.subAgents.length) {
    return null;
  }
  return h('ul', { class: 'subs' }, r.subAgents.map((a) => {
    const step = a.step ? stepText(a.step) : '';
    const say = kindSaid(a) + (a.lane ? ', lane ' + a.lane : '') + ': ' + a.title + (step ? '. Latest step: ' + step : '');
    const open = a.transcript ? pressable(() => openSubTranscript(r, a), 'Open the transcript of the ' + say) : {};
    return h('li', { class: 'subrow', title: say + (a.transcript ? '\nOpens its transcript, read-only' : '') },
      h('div', Object.assign({ class: 'subrow-main' }, open),
        h('span', { class: 'tag ' + a.kind }, a.kind), kindMark(a), ' ',
        a.lane ? h('b', { class: 'sublane' }, a.lane) : h('span', { class: 'ellipsis' }, a.title),
        step ? h('span', { class: 'muted ellipsis substep' }, ' \u00b7 ' + step) : null),
      a.boardKey ? h('button', { class: 'link small', title: 'Open lane ' + a.lane + ' on the Board', 'aria-label': 'Open lane ' + a.lane + ' on the Board', onclick: (e) => { e.stopPropagation(); post({ type: 'openTab', tab: 'board', focus: a.boardKey }); } }, 'board') : null);
  }));
}

const SUB_KINDS = 'A worker builds one lane in its own worktree; a reviewer checks one change, fresh, and gives a verdict; a helper reads for its role.';

/** "Bash: Run the unit tests", or the sentence alone. */
function stepText(st) {
  return (st.tool ? st.tool + (st.text ? ': ' : '') : '') + (st.text || '');
}

/** "2 h 6 min", "45 min", "under a minute". */
function spanText(ms) {
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) {
    return 'under a minute';
  }
  const hr = Math.floor(min / 60);
  return hr ? hr + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '') : min + ' min';
}

function grouped(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const LANE_FROM = {
  title: 'inferred from its title',
  board: 'inferred: a lane on the Board named in its title',
};
const BRIEF_FROM = {
  prompt: 'inferred from the first lines of its prompt',
  board: 'inferred: the brief of its lane on the Board',
};

/** One live sub-agent: what it is, what it runs on, how long, its latest step and the context it holds. */
function subAgentCard(r, a, now) {
  const k = (label) => h('span', { class: 'k' }, label);
  const inferred = (why) => h('span', { class: 'tag src', title: why }, 'inferred');
  const rows = [];
  if (a.lane) {
    rows.push(k('Lane'), h('span', {}, a.lane, inferred(LANE_FROM[a.laneFrom] || 'inferred')));
  }
  if (a.brief) {
    rows.push(k('Brief'), h('span', {}, h('span', { class: 'mono' }, a.brief), inferred(BRIEF_FROM[a.briefFrom] || 'inferred')));
  }
  if (a.model || a.agentType) {
    rows.push(k('Model'), h('span', {},
      a.model ? (a.modelFrom === 'meta' ? 'model asked for: ' + a.model : a.model) : 'not on record',
      a.agentType ? h('span', { class: 'muted' }, ' \u00b7 ' + a.agentType) : null));
  }
  rows.push(k('Running for'), h('span', {}, a.startedAt ? spanText(now - a.startedAt) + ', since ' + clock(a.startedAt) : 'not on record'));
  if (a.lastWrite) {
    rows.push(k('Last written'), h('span', {}, clock(a.lastWrite) + ' (' + ago(a.lastWrite, now) + ')'));
  }
  rows.push(k('Latest step'), a.step
    ? h('span', { class: 'wrap' }, a.step.at ? h('span', { class: 'muted' }, clock(a.step.at) + ' \u00b7 ') : null, a.step.tool ? h('span', { class: 'mono' }, a.step.tool) : null, a.step.tool && a.step.text ? ': ' : null, a.step.text || '')
    : h('span', { class: 'muted' }, a.transcript ? 'none in its transcript yet' : 'its transcript is not on this machine'));
  rows.push(k('Context'), contextPart(a, !!r.sub));
  const say = kindSaid(a) + ': ' + a.title;
  return h('article', { class: 'card subcard', 'aria-label': say },
    h('div', { class: 'subhead' },
      h('span', { class: 'tag ' + a.kind }, a.kind), kindMark(a), ' ',
      h('span', { class: 'subtitle' }, a.title),
      a.background ? h('span', { class: 'muted small' }, ' (background)') : null),
    h('div', { class: 'kv' }, rows),
    h('div', { class: 'btns' },
      a.transcript ? btn('Open its transcript', () => openSubTranscript(r, a), 'mini', 'Opens its own transcript, read-only') : null,
      a.boardKey ? btn('Lane ' + a.lane + ' on the Board', () => post({ type: 'openTab', tab: 'board', focus: a.boardKey }), 'mini', 'Opens the Board on the card that holds this lane') : null));
}

/** The context in use against the cap its definition declares; tokens only, said so, when none is declared. */
function contextPart(a, sibling) {
  // A sub-project's definitions lie in its repository: a link would open this project's file of that name, so the
  // file is named in words.
  const named = (src, label) => (sibling ? label + ' in its repository' : srcLink(src, label));
  const c = a.context;
  if (!c) {
    return h('span', { class: 'muted' }, a.transcript ? 'no usage in its transcript yet' : 'not known without its transcript');
  }
  if (!c.cap) {
    const def = c.capSrc ? c.capSrc.file : '.claude/agents/' + (a.agentType || '<type>') + '.md';
    return h('span', {}, grouped(c.tokens) + ' tokens',
      h('span', { class: 'muted' }, '; no cap is declared (' + (c.capSrc ? 'no autoCompactWindow in ' + def + (sibling ? ' in its repository' : '') : 'no definition ' + def + (sibling ? ' in its repository' : ' in the project')) + ')'),
      c.capSrc && !sibling ? [' ', srcLink(c.capSrc, 'definition')] : null);
  }
  // Tokens against the cap, no percent: the project declares no lines on this bar, so it has one neutral fill.
  const fill = Math.min(100, Math.round((c.tokens / c.cap) * 1000) / 10);
  const said = grouped(c.tokens) + ' of ' + grouped(c.cap) + ' tokens';
  return h('span', { class: 'subctx' },
    h('span', {}, said),
    h('div', { class: 'gauge subgauge', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(c.cap), 'aria-valuenow': String(c.tokens), 'aria-valuetext': said + ' of its backstop', title: said + ' of the backstop its definition declares (autoCompactWindow)' },
      h('div', { class: 'fill', style: { width: fill + '%' } })),
    h('span', { class: 'note' }, 'Backstop from ', named(c.capSrc, c.capSrc.file.split('/').pop() + (c.capSrc.line ? ':' + c.capSrc.line : ''))));
}

const HOW_WORDS = {
  completed: ['completed', 'Its end notification says completed.'],
  failed: ['failed', 'Its end notification says failed.'],
  killed: ['killed', 'Its end notification says killed.'],
  stopped: ['stopped', 'Its end notification says stopped.'],
  finished: ['finished', 'Its end was recorded, but not how it ended.'],
};

/**
 * A role's Sub-agents section: what a worker and a reviewer are, a card per live sub-agent, and those ended today
 * folded under one line. `store` keeps whether the ended list is open.
 */
function subAgentSection(r, now, store) {
  const live = r.subAgents || [];
  const ended = r.endedToday || [];
  const sec = h('section', { class: 'subagents', id: 'subagents', tabindex: '-1', 'aria-label': 'Sub-agents of the ' + r.label });
  sec.appendChild(h('h3', {}, 'Sub-agents', live.length ? h('span', { class: 'count' }, String(live.length) + ' running') : null));
  if (live.length) {
    sec.appendChild(h('p', { class: 'note sub-kinds' }, SUB_KINDS));
    for (const a of live) {
      sec.appendChild(subAgentCard(r, a, now));
    }
  } else {
    sec.appendChild(h('p', { class: 'note' }, 'None running, as far as the transcript shows.' + (r.recentSubAgentFiles ? ' ' + r.recentSubAgentFiles + ' sub-agent transcripts were written to recently.' : '')));
  }
  if (ended.length) {
    const ui = store.ui;
    ui.open = ui.open || {};
    const key = 'ended:' + r.seat;
    const open = !!ui.open[key];
    sec.appendChild(h('button', { class: 'link small ended-toggle', 'aria-expanded': String(open), onclick: () => { ui.open[key] = !open; store.save(); store.render(); } },
      (open ? '\u25be ' : '\u25b8 ') + 'Ended today (' + ended.length + ')'));
    if (open) {
      sec.appendChild(h('ul', { class: 'plain small ended' }, ended.map((a) => {
        const how = HOW_WORDS[a.how] || [a.how, ''];
        return h('li', {},
          h('span', { class: 'tag ' + a.kind }, a.kind), kindMark(a), ' ', a.title,
          a.lane ? h('span', { class: 'muted' }, ' \u00b7 lane ' + a.lane, h('span', { class: 'tag src', title: LANE_FROM[a.laneFrom] || 'inferred' }, 'inferred')) : null,
          ' \u00b7 ', h('span', { class: 'how how-' + a.how, title: how[1] }, how[0]), a.at ? ' at ' + clock(a.at) : '',
          a.transcript ? [' ', h('button', { class: 'link small', 'aria-label': 'Open the transcript of the ' + kindSaid(a) + ' ' + a.title, onclick: () => openSubTranscript(r, a) }, 'transcript')] : null);
      })));
    }
  }
  return sec;
}

function stepLine(st) {
  const label = STEP_NAMES[st.kind] || (st.kind === 'message' ? 'Your answer' : st.kind);
  const cls = st.outcome === 'recorded' ? 'ok' : st.outcome === 'not recorded' || st.outcome === 'not sent' ? 'warn' : '';
  return h('li', { class: cls }, h('b', {}, label), ' for the ', st.role, ' (' + clock(st.sentAt) + '): ', st.note);
}

/** "1 decision", "3 next steps". */
function countOf(n, word) {
  return n + ' ' + word + (n === 1 ? '' : 's');
}

const NOTHING_WAITING = 'No record shows anything waiting on you.';

const NAMED_ELSEWHERE = 'Named in a brief or a state file: may come later, or be answered already';

/**
 * Needs you in two counted groups: decisions to answer (those on the board's list), and your next steps (the CEO
 * page's "Next for the CEO", which ask nothing yet). The headline names both, "0 decisions · 3 next steps"; null when
 * both are empty. `other` counts the questions a brief or a state file names, which are not said to wait. Where the
 * board keeps no list, the headline counts those instead, as questions, and `noList` says why in words.
 */
function needsCounts(d) {
  const decisions = d.waitingTotal ?? (d.needs || []).filter((n) => n.listed).length;
  const other = (d.needsTotal ?? (d.needs || []).length) - decisions;
  const next = d.ceoNextTotal ?? (d.ceoNext || []).length;
  const noList = other && d.keepsList === false
    ? 'The board keeps no list of decisions waiting; ' + countOf(other, 'question') + (other === 1 ? ' is' : ' are') + ' named in a brief or a state file'
    : null;
  const first = noList ? countOf(other, 'question') : countOf(decisions, 'decision');
  return { decisions, other, next, noList, headline: noList || decisions || next ? first + ' · ' + countOf(next, 'next step') : null };
}

/**
 * Your next steps: what to do first, then what it is for or covers, and why it matters: the line's own "So what:", else
 * the words of the backlog item it names. The record's whole line is on hover and behind "source". No answer box, since
 * nothing is asked yet.
 */
function nextStepsList(items, cls) {
  return h('ul', { class: 'plain next-ceo ' + (cls || '') }, items.map((x) => h('li', { class: 'wrap', title: x.text },
    h('span', { class: 'step' }, quiet(x.step || x.text)), ' ', srcLink(x.src, 'source'),
    (x.alsoIn || []).map((s) => [' \u00b7 ', srcLink(s, 'also here')]),
    x.about ? h('div', {}, quiet(x.about)) : null,
    x.soWhat ? h('div', {}, h('b', {}, 'So what: '), quiet(x.soWhat)) : null,
    x.why ? h('div', { class: 'small muted' }, quiet(x.why.text), ' ', srcLink(x.why.src, x.why.said)) : null)));
}

/** "Also in": the other records that ask the same question, folded into this card; each opens its record. */
function alsoInLine(n) {
  // A malformed entry (no file) is left out rather than breaking the page.
  const srcs = Array.isArray(n.alsoIn) ? n.alsoIn.filter((src) => src && typeof src.file === 'string' && src.file) : [];
  if (!srcs.length) {
    return null;
  }
  const links = [];
  srcs.forEach((src, i) => {
    if (i) {
      links.push(', ');
    }
    links.push(srcLink(src, src.file.split('/').pop() + (src.line ? ':' + src.line : '')));
  });
  return h('div', { class: 'small also-in', title: 'The same question is asked in these records too; it is shown and counted once.' },
    h('span', { class: 'muted' }, 'Also in '), links);
}

function roleName(kind) {
  return { cto: 'CTO', architect: 'Architect', tl: 'Team Lead' }[kind] || kind;
}

/**
 * The CEO's answer to a question, typed right under it. (VS Code's own input box opens at the top edge of the
 * window, far from the question.) The draft is kept in the view's state, so a redraw or a cancelled dialog loses
 * nothing; it is cleared once the step record shows the answer went. `store` is { ui, save, render }.
 */
function answerBox(n, d, store) {
  // Nothing is pressed for him on a question that is not said to wait.
  const main = n.listed ? 'primary mini' : 'mini';
  const ui = store.ui;
  ui.answers = ui.answers || {};
  const a = ui.answers[n.id] || (ui.answers[n.id] = { text: '' });
  const who = roleName(n.askRole);
  const close = () => {
    ui.answering = null;
    store.save();
    store.render();
  };
  const ta = h('textarea', {
    'data-key': 'answer-' + n.id,
    rows: 3,
    placeholder: 'Your own words to the ' + who + '. The question goes in quotes in front of them.',
    'aria-label': 'Your answer to the ' + who,
    oninput: (e) => { a.text = e.target.value; store.save(); },
    onkeydown: (e) => {
      if (e.key === 'Escape') {
        close();
      }
    },
  });
  ta.value = a.text || '';
  const send = (via) => {
    const text = ta.value.trim();
    if (!text) {
      ta.focus();
      return;
    }
    a.pending = { text, at: Date.now() };
    store.save();
    post({ type: 'answer', needId: n.id, text, via });
  };
  const ask = d.settings.delivery === 'ask';
  return h('div', { class: 'answer' },
    ta,
    h('div', { class: 'btns' },
      ask
        ? btn('Copy', () => send('clipboard'), main, 'Copies the question and your words, for you to paste into the ' + who + ' window. You see the whole text first.')
        : btn('Send...', () => send(), main, 'Delivers it as the atrio.delivery setting says. You see the whole text first.'),
      ask && d.trusted ? btn('Type into its terminal', () => send('terminal'), 'mini', 'Types it into the terminal that runs the ' + who + ' window, without Enter. You see the whole text first.') : null,
      btn('Cancel', close, 'mini')),
    h('div', { class: 'note' }, 'Nothing goes until you confirm the whole text, and you press Enter in the window yourself.'));
}

/** The Answer button, or the answer box when it is open for this question. */
function answerPart(n, d, store, label) {
  if (store.ui.answering === n.id) {
    return answerBox(n, d, store);
  }
  return btn(label, () => {
    store.ui.answering = n.id;
    store.ui.focusAnswer = true;
    store.save();
    store.render();
  }, 'primary mini', 'Type your answer here, under the question.');
}

/** Focus a newly opened answer box. */
function focusAnswer(app, ui, save) {
  if (!ui.focusAnswer || !ui.answering) {
    return;
  }
  ui.focusAnswer = false;
  save();
  const ta = app.querySelector('textarea[data-key="answer-' + ui.answering + '"]');
  if (ta) {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}

/** Drop the drafts of answers that the step records show were sent; a cancelled send keeps its draft. */
function clearSentAnswers(d, ui, save) {
  for (const id of Object.keys(ui.answers || {})) {
    const a = ui.answers[id];
    const p = a.pending;
    if (!p) {
      continue;
    }
    const went = (d.steps || []).some((r) => r.kind === 'message' && r.sentAt >= p.at - 1000 && r.outcome !== 'not sent' && typeof r.text === 'string' && r.text.endsWith(': ' + p.text));
    if (went) {
      delete ui.answers[id];
      if (ui.answering === id) {
        ui.answering = null;
      }
      save();
    } else if (Date.now() - p.at > 10 * 60 * 1000) {
      delete a.pending;
      save();
    }
  }
}

/**
 * Text with the project's glossary terms marked: each term's first use, as a whole word, is underlined and carries
 * its meaning on hover. Longest terms first, so "lane file" wins over "lane". Built from text nodes only.
 */
function withTerms(text, glossary) {
  if (!text || !glossary || !glossary.length) {
    return text;
  }
  const terms = glossary.filter((g) => g.term && g.term.length >= 2).slice().sort((a, b) => b.term.length - a.term.length);
  const out = [];
  let rest = String(text);
  const used = new Set();
  for (;;) {
    let best = null;
    for (const g of terms) {
      if (used.has(g.term.toLowerCase())) {
        continue;
      }
      const re = new RegExp('(^|[^\\w-])(' + g.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\w-])', 'i');
      const m = re.exec(rest);
      if (m && (!best || m.index + m[1].length < best.at)) {
        best = { at: m.index + m[1].length, len: m[2].length, g };
      }
    }
    if (!best) {
      break;
    }
    used.add(best.g.term.toLowerCase());
    out.push(rest.slice(0, best.at));
    out.push(h('abbr', { class: 'term', title: best.g.term + ': ' + best.g.meaning, tabindex: 0 }, rest.slice(best.at, best.at + best.len)));
    rest = rest.slice(best.at + best.len);
  }
  out.push(rest);
  return out;
}

/**
 * A record's text with its Markdown list drawn as a list, every part still set as text. The list is the record's
 * own: items on their own lines ("- a", "* b", "1. c"), two at least; a list ends at a line that is neither an
 * item nor indented, and the text after it shows after the list. Dashes inside one line ("Choose: - ship
 * 2026-12-15 - 2026-12-17 - hold") stay as written: where items break there is a guess, and a wrong guess cuts a
 * date range or a line of code. `inline` marks each part (the glossary's terms); by default the text goes in as is.
 */
function withLists(text, inline) {
  const t = String(text || '');
  const mark = inline || ((x) => x);
  const ITEM = /^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/;
  const ls = t.split(/\r?\n/);
  if (ls.filter((l) => ITEM.test(l)).length < 2) {
    return mark(t);
  }
  // Blocks in order: text (lines joined) and lists. A list ends at a line that is neither an item nor indented;
  // an indented line is a wrapped item and goes on with it, even after a blank line.
  const blocks = [];
  let para = [];
  let list = null;
  const flushText = () => {
    if (para.length) {
      blocks.push({ text: para.join(' ') });
      para = [];
    }
  };
  for (const l of ls) {
    if (ITEM.test(l)) {
      flushText();
      if (!list) {
        list = { ordered: /^\s*\d/.test(l), items: [] };
        blocks.push(list);
      }
      list.items.push(l.replace(ITEM, '').trim());
    } else if (!l.trim()) {
      flushText();
    } else if (list && /^\s+\S/.test(l)) {
      list.items[list.items.length - 1] += ' ' + l.trim();
    } else {
      list = null;
      para.push(l.trim());
    }
  }
  flushText();
  return blocks.map((x, i) => (x.items
    ? h(x.ordered ? 'ol' : 'ul', { class: 'rec-list' }, x.items.map((it) => h('li', {}, mark(it))))
    : i === 0 ? mark(x.text) : h('div', { class: 'rec-para' }, mark(x.text))));
}

/**
 * One decision waiting on the CEO, as an executive summary: the feature and its effect on top, then What, So what
 * and Now what (the options, his own words, and Grill me first when that is on). The record's full text, the source
 * and any caveat fold away under Details, which also says which parts were read from free words, not a labelled field.
 * `store` is { ui, save, render }; `who` names the button that opens the answer box.
 */
/**
 * Whether a decision shows whole. In the sidebar a decision is one line until the CEO opens it (opts.fold); the
 * choice is kept per decision across refreshes. One being answered always shows whole.
 */
function needUnfolded(n, ui) {
  return ui.answering === n.id || !!(ui.fold && ui.fold[n.id]);
}

/** Opens one decision; with a list (the sidebar), the others in it fold. */
function openOnly(id, others, store) {
  store.ui.fold = store.ui.fold || {};
  for (const o of others || []) {
    if (o !== id) {
      delete store.ui.fold[o];
    }
  }
  if (store.ui.answering && store.ui.answering !== id) {
    store.ui.answering = null;
  }
  setFold([id], true, store);
}

function setFold(ids, open, store) {
  store.ui.fold = store.ui.fold || {};
  for (const id of ids) {
    if (open) {
      store.ui.fold[id] = true;
    } else {
      delete store.ui.fold[id];
    }
  }
  store.save();
  store.render();
}

const PART_NAMES = { feature: 'the feature', what: 'What', soWhat: 'So what', options: 'the options' };

function needCard(n, d, store, opts) {
  const ui = store.ui;
  const fold = !!(opts && opts.fold);
  const read = n.summary || { what: n.question, options: [], derived: ['what'] };
  // A brief the ask only names is not its feature, and its aim is not this ask's reason: the question heads the card.
  const cited = read.feature && !n.inferred && (read.derived || []).indexOf('feature') >= 0 ? read.feature : null;
  const sm = cited ? Object.assign({}, read, { feature: undefined }) : read;
  const derived = (part) => (sm.derived || []).indexOf(part) >= 0;
  // Only a decision on the board's list is said to wait: no other card has a button marked as the one to press.
  const waits = !!n.listed;
  const g = d.glossary || [];
  const open = !!(ui.open && ui.open['need:' + n.id]);
  const answering = ui.answering === n.id;
  const startAnswer = (prefill) => {
    ui.answers = ui.answers || {};
    const a = ui.answers[n.id] || (ui.answers[n.id] = { text: '' });
    if (prefill !== undefined && !a.text.trim()) {
      a.text = prefill;
    }
    ui.answering = n.id;
    ui.focusAnswer = true;
    store.save();
    store.render();
  };
  const toggle = () => {
    ui.open = ui.open || {};
    ui.open['need:' + n.id] = !open;
    store.save();
    store.render();
  };
  const row = (label, body) => h('div', { class: 'xrow' }, h('div', { class: 'xlabel' }, label), h('div', { class: 'xbody wrap' }, body));

  // With no feature the question heads the card; What is left out when that headline already says all of it.
  const what = sm.what;
  const short = what.replace(/[.;:,]$/, '');
  const whole = !sm.feature && !n.inferred && short.length <= 320 ? short : '';
  const head = sm.feature
    ? h('div', { class: 'xhead' },
      h('div', { class: 'xfeature' }, quiet(sm.feature.name, (x) => withTerms(x, g)), derived('feature') ? h('span', { class: 'tag src', title: 'The line only names this brief, or was read from the CTO\'s state file: the panel tied them' }, 'inferred') : null),
      sm.feature.impact ? h('div', { class: 'ximpact' }, quiet(sm.feature.impact, (x) => withTerms(x, g))) : null)
    : h('div', { class: 'xhead' }, h('div', { class: 'xfeature' }, quiet(whole || headline(what) || 'A decision', (x) => withTerms(x, g)),
      n.inferred ? h('span', { class: 'tag src', title: 'Read from the CTO\'s state file; no feature is named' }, 'inferred') : null));

  const options = (sm.options || []).map((o) =>
    btn(o.label + (waits && o.recommended ? ' (recommended)' : ''), () => startAnswer(o.label + '. '), (waits && o.recommended ? 'primary ' : '') + 'mini', 'Starts your answer with this choice. You can add your own words, and you see the whole text before it goes.'));
  const nowWhat = h('div', {},
    sm.todo && !answering ? h('div', { class: 'todo' }, sm.todo) : null,
    sm.recordAdds ? h('div', { class: 'small muted' }, 'The record adds: \u201c' + sm.recordAdds + '\u201d') : null,
    sm.recommendation && (!waits || saysMore(sm)) ? h('div', { class: 'small' }, h('span', { class: 'muted' }, 'Recommended: '), quiet(sm.recommendation, (x) => withTerms(x, g))) : null,
    answering ? answerBox(n, d, store) : h('div', { class: 'btns' },
      options,
      btn(options.length ? 'Other answer' : 'Answer the ' + roleName(n.askRole), () => startAnswer(), options.length || !waits ? 'mini' : 'primary mini', 'Type your answer here, under the question.'),
      d.settings.grillMe ? btn('Grill me first', () => post({ type: 'grill', needId: n.id }), 'mini', 'Asks the ' + roleName(n.askRole) + ' to question you on this decision, one hard question at a time, before you answer. You see the whole text first.') : null),
  );

  const line = sm.feature ? sm.feature.name + (sm.feature.impact ? ' \u00b7 ' + sm.feature.impact : '') : sm.what;
  if (fold && !needUnfolded(n, ui)) {
    return h('div', { class: 'card ask exec folded', 'data-need': n.id },
      h('button', { class: 'xfold', 'aria-expanded': 'false', title: line, onclick: () => openOnly(n.id, opts && opts.accordion, store) },
        h('span', { class: 'chev' }, '\u25b8'),
        h('span', { class: 'grow ellipsis' },
          sm.feature ? h('span', { class: 'xfeature' }, sm.feature.name) : h('span', {}, headline(sm.what) || sm.what),
          sm.feature && sm.feature.impact ? h('span', { class: 'muted' }, ' \u00b7 ' + sm.feature.impact) : null)));
  }
  return h('div', { class: 'card ask exec', 'data-need': n.id },
    fold ? h('button', { class: 'xfold', 'aria-expanded': 'true', title: 'Fold to one line', onclick: () => { if (ui.answering === n.id) { ui.answering = null; } setFold([n.id], false, store); } },
      h('span', { class: 'chev' }, '\u25be'), h('span', { class: 'grow' }, head)) : head,
    whole ? null : row('What', withLists(what, (x) => quiet(x, (y) => withTerms(y, g)))),
    sm.soWhat ? row('So what', [withLists(sm.soWhat, (x) => quiet(x, (y) => withTerms(y, g))),
      sm.soWhatFrom ? h('div', { class: 'small muted from' }, 'The ask gives no reason of its own. Read from ', srcLink(sm.soWhatFrom.src, sm.soWhatFrom.said), '.') : null,
      !sm.soWhatFrom && derived('soWhat') ? h('div', { class: 'small muted from' }, 'In the ask\'s own words.') : null,
      sm.stands ? h('div', { class: 'small muted' }, sm.stands) : null])
      : sm.soWhatMissing ? row('So what', [h('span', { class: 'missing', title: 'The record asks you this without saying why it reached you or what it affects. You can ask the ' + roleName(n.askRole) + ' for the reason before you answer.' }, 'Not given'), ' ',
        answering ? null : h('button', { class: 'link small', title: 'Starts your answer with the question; you see the whole text before it goes', onclick: () => startAnswer('Why does this need me, and what happens if I leave it? ') }, 'Ask why'),
        cited ? h('div', { class: 'small muted' }, 'It names the brief \u201c' + cited.name + '\u201d.') : null,
        sm.stands ? h('div', { class: 'small muted' }, sm.stands) : null])
      : null,
    row('Now what', nowWhat),
    alsoInLine(n),
    h('div', { class: 'btns' },
      h('button', { class: 'link small', 'aria-expanded': open ? 'true' : 'false', onclick: toggle }, open ? 'Hide details' : 'Details'),
      srcLink(n.src)),
    open ? h('div', { class: 'xdetails' },
      h('div', { class: 'note wrap' }, withLists(n.question)),
      n.detail ? h('div', { class: 'note wrap' }, withLists(n.detail)) : null,
      sm.feature ? h('div', { class: 'note' }, 'Feature and effect: brief ' + sm.feature.briefId + ', ', srcLink(sm.feature.src)) : null,
      cited ? h('div', { class: 'note' }, 'It names brief ' + cited.briefId + ', \u201c' + cited.name + '\u201d, ', srcLink(cited.src)) : null,
      n.inferred ? h('div', { class: 'note' }, 'Read from the CTO\'s state file, not a recorded decision; it may be out of date.') : null,
      (sm.derived || []).length ? h('div', { class: 'note' }, 'Read from the record\'s own words, not from a labelled field: ' + sm.derived.filter((x) => x !== 'feature' || sm.feature).map((x) => PART_NAMES[x] || x).join(', ') + '.' + (derived('options') && (sm.options || []).length ? ' The options are read from the question\'s wording.' : '')) : null) : null);
}
