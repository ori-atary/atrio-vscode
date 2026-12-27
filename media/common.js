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

/** Those counted as at work: a quiet one may be dead, so it is listed as quiet and left out of every count. */
function busySubs(subs) {
  return (subs || []).filter((a) => a.phase !== 'quiet');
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

/** Opens the page of one sub-agent, live or ended: the tab names the role and the sub-agent's id, never a path. */
function openAgent(r, a) {
  post({ type: 'openTab', tab: 'agent:' + r.seat + ':' + a.id });
}

/** Asks the host to open a sub-agent's own transcript, read-only: by the role and the sub-agent's id, never a path. */
function openSubTranscript(r, a) {
  post({ type: 'openSubAgent', seat: r.seat, id: a.id });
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

const PHASE_WORDS = { reading: 'Reading', building: 'Building', testing: 'Testing', committing: 'Committing', reporting: 'Reporting', quiet: 'Quiet' };

/** One live sub-agent in brief: what it is, its phase, how long, its latest step. The rest is on its page. */
function subAgentCard(r, a, now) {
  const facts = [];
  const why = [];
  if (a.phase === 'quiet') {
    facts.push(h('span', { class: 'quiet' }, 'quiet' + (a.lastWrite ? ' ' + spanText(now - a.lastWrite) : '')));
  } else if (a.phase) {
    why.push('the phase from its recent tool calls');
    facts.push(h('span', { title: 'inferred from its recent tool calls' }, PHASE_WORDS[a.phase].toLowerCase()));
  }
  facts.push(h('span', {}, a.startedAt ? 'running for ' + spanText(now - a.startedAt) : 'start not on record'));
  if (a.lane) {
    why.push('the lane ' + (LANE_FROM[a.laneFrom] || 'inferred').replace(/^inferred:? ?/, ''));
    facts.push(h('span', { title: LANE_FROM[a.laneFrom] || 'inferred' }, 'lane ' + a.lane));
  }
  const say = kindSaid(a) + ': ' + a.title;
  return h('article', { class: 'card subcard', 'aria-label': say },
    h('div', { class: 'subhead' },
      h('span', { class: 'tag ' + a.kind }, a.kind), kindMark(a), ' ',
      h('span', { class: 'subtitle' }, a.title),
      a.background ? h('span', { class: 'muted small' }, ' (background)') : null),
    h('div', { class: 'small subfacts' }, facts.map((f, i) => [i ? ' \u00b7 ' : null, f]),
      why.length ? h('span', { class: 'tag src', title: 'Inferred: ' + why.join('; ') }, 'inferred') : null),
    h('div', { class: 'small wrap substep' }, a.step
      ? [h('span', { class: 'muted' }, 'Latest step' + (a.step.at ? ' ' + clock(a.step.at) : '') + ': '), stepText(a.step)]
      : h('span', { class: 'muted' }, a.transcript ? 'No step in its transcript yet.' : 'Its transcript is not on this machine.')),
    h('div', { class: 'btns' },
      h('button', { class: 'btn mini', 'data-key': 'page:' + r.seat + ':' + a.id, 'aria-label': 'Open the page of the ' + say, onclick: () => openAgent(r, a) }, 'Open its page'),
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
  // The totals count all of them, past any cut of the cards.
  const at = r.subAgentsAtWork ?? busySubs(live).length;
  const quiet = (r.subAgentsTotal ?? live.length) - at;
  sec.appendChild(h('h3', {}, 'Sub-agents', live.length ? h('span', { class: 'count' }, [at ? at + ' running' : null, quiet ? quiet + ' quiet' : null].filter(Boolean).join(', ')) : null));
  if (live.length) {
    sec.appendChild(h('p', { class: 'note sub-kinds' }, SUB_KINDS));
    for (const a of live) {
      sec.appendChild(subAgentCard(r, a, now));
    }
    const more = (r.subAgentsTotal ?? live.length) - live.length;
    if (more > 0) {
      sec.appendChild(h('p', { class: 'note' }, 'and ' + more + ' more, not listed here.'));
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
          h('span', { class: 'tag ' + a.kind }, a.kind), kindMark(a), ' ',
          h('button', { class: 'link', 'data-key': 'page:' + r.seat + ':' + a.id, 'aria-label': 'Open the page of the ' + kindSaid(a) + ' ' + a.title, onclick: () => openAgent(r, a) }, a.title),
          a.lane ? h('span', { class: 'muted' }, ' \u00b7 lane ' + a.lane, h('span', { class: 'tag src', title: LANE_FROM[a.laneFrom] || 'inferred' }, 'inferred')) : null,
          ' \u00b7 ', h('span', { class: 'how how-' + a.how, title: how[1] }, how[0]), a.at ? ' at ' + clock(a.at) : '');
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
  if (d.desk) {
    // The asks that have an ID, plus the listed questions that have none; the host's totals hold none of the former.
    const listed = d.waitingTotal ?? (d.needs || []).filter((n) => n.listed).length;
    const waiting = d.desk.open.filter(needsYou);
    const broken = d.desk.open.filter((a) => a.state === 'unreadable').length;
    const decisions = waiting.length + listed;
    const other = (d.needsTotal ?? (d.needs || []).length) - listed;
    const next = d.ceoNextTotal ?? (d.ceoNext || []).length;
    const blocking = waiting.filter((a) => a.blocks).length;
    const headline = [decisions ? decisions + ' to answer' : null, blocking ? blocking + (blocking === 1 ? ' holds up work' : ' hold up work') : null,
      broken ? broken + ' cannot be read' : null, d.desk.ready ? d.desk.ready + ' to submit' : null, !decisions && next ? countOf(next, 'next step') : null].filter(Boolean).join(' \u00b7 ');
    return { decisions, listed, other, next, noList: null, word: 'ask', headline: headline || null };
  }
  const decisions = d.waitingTotal ?? (d.needs || []).filter((n) => n.listed).length;
  const other = (d.needsTotal ?? (d.needs || []).length) - decisions;
  const next = d.ceoNextTotal ?? (d.ceoNext || []).length;
  const noList = other && d.keepsList === false
    ? 'The board keeps no list of decisions waiting; ' + countOf(other, 'question') + (other === 1 ? ' is' : ' are') + ' named in a brief or a state file'
    : null;
  const first = noList ? countOf(other, 'question') : countOf(decisions, 'decision');
  return { decisions, listed: decisions, other, next, noList, word: 'decision', headline: noList || decisions || next ? first + ' · ' + countOf(next, 'next step') : null };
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
    // A draft whose question is gone is kept: a later answer in the same words is not this one going.
    const shown = (d.needs || []).some((n) => n.id === id);
    const went = shown && (d.steps || []).some((r) => r.kind === 'message' && r.sentAt >= p.at - 1000 && r.outcome !== 'not sent' && typeof r.text === 'string' && r.text.endsWith(': ' + p.text));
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

// ---------------------------------------------------------------------------------------------------------------
// The CEO's asks that have an ID: a card each, Commit, and one Submit for all of them. Both views draw them.
//
// What is typed and not committed is kept in the view's state, by project and ask: { words, choice: { label, print },
// print, question, editing, was }. `print` and `question` are the ask's text as it was typed or picked under, and
// `was` the time of the mark when Commit was pressed.

const ASK_KINDS = { decision: 'Decision', input: 'Your input', action: 'Only you can do' };
const CLOSED_AS = { answered: 'Answered', withdrawn: 'Withdrawn', overtaken: 'Overtaken by events' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function draftKey(d, id) {
  return d.project.folder + '|' + d.project.prefix + '|' + id;
}

function draftOf(d, ui, id) {
  ui.drafts = ui.drafts || {};
  return ui.drafts[draftKey(d, id)];
}

const typed = (draft) => !!(draft && draft.words && draft.words.trim());

function optionLabel(o) {
  return o.letter ? o.letter + (o.words ? ': ' + o.words : '') : o.words;
}

/** An action's one option reads "Done", without its letter. */
function choiceSaid(a, choice) {
  return a && a.type === 'action' ? choice.replace(/^A: (?=Done$)/, '') : choice;
}

/** The place of an option among the card's, from the words a choice was kept in; -1 where none has them. */
function optionAt(a, label) {
  const at = a.options.findIndex((o) => optionLabel(o) === label || o.words === label);
  return at >= 0 ? at : a.options.findIndex((o) => o.letter && String(label).split(':')[0] === o.letter);
}

/** "10:42", with the day where it is not today's. */
function whenText(ms, now) {
  const at = new Date(ms);
  const same = !now || at.toDateString() === new Date(now).toDateString();
  return (same ? '' : at.getDate() + ' ' + MONTHS[at.getMonth()] + ', ') + clock(ms);
}

/** "2026-12-19 12:00" -> "19 Dec 2026"; anything else as written. */
function dayText(t) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(t || '');
  return m && MONTHS[m[2] - 1] ? Number(m[3]) + ' ' + MONTHS[m[2] - 1] + ' ' + m[1] : t || '';
}

// Said to a screen reader. The region stands before anything is put in it and outlives the redraws, or nothing would
// be announced.
const liveRegion = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
document.body.appendChild(liveRegion);
function announce(text) {
  liveRegion.textContent = text;
}

/**
 * Whether an ask still waits for the CEO: nothing committed or submitted that stands. Every count of asks is this; one
 * whose record cannot be read he cannot answer, so it is counted apart.
 */
function needsYou(a) {
  return a.state !== 'unreadable' && (!a.mark || a.mark.state === 'held');
}

/** Whether the draft holds just what the mark does. */
function draftIsMark(a, m, x) {
  const label = x.choice && x.choice.print === a.print ? x.choice.label : '';
  return x.print === a.print && label === (m.choice || '') && (typed(x) ? x.words : '') === (m.words || '');
}

/** The asks with a pick or words that are not committed, by ID. */
function uncommitted(d, ui) {
  return d.desk.open.filter((a) => {
    const x = draftOf(d, ui, a.id);
    const m = a.mark;
    if (a.state === 'unreadable' || !x || !(typed(x) || x.choice)) {
      return false;
    }
    return !(m && m.state !== 'held' && (x.choice ? x.choice.label : '') === (m.choice || '') && (typed(x) ? x.words.trim() : '') === (m.words || '').trim());
  }).map((a) => a.id);
}

/** One with his earlier committed answer is in the message all the same, and is said to be. */
function uncommittedText(d, ui) {
  const carried = [];
  const out = [];
  for (const id of uncommitted(d, ui)) {
    const a = d.desk.open.find((x) => x.id === id);
    const m = a.mark;
    if (m && m.state === 'committed' && !d.desk.noSubmit) {
      const own = (m.words || '').replace(/\s+/g, ' ').trim();
      const had = m.choice ? choiceSaid(a, m.choice) : '\u201c' + own + '\u201d';
      carried.push(id + ': your new pick is not committed. The message carries your committed answer, ' + (had.length > 80 ? had.slice(0, 79) + '\u2026' : had) + '.');
    } else {
      out.push(id);
    }
  }
  return carried.concat(out.length ? [countOf(out.length, 'answer') + ' picked but not committed: ' + out.join(', ')] : []).join(' ');
}

/** Those that need an answer first, in the list's order, then the committed, then the submitted. */
function deskOrder(open) {
  const rank = (a) => (a.state === 'unreadable' || needsYou(a) ? 0 : a.mark.state === 'submitted' ? 2 : 1);
  return open.slice().sort((a, b) => rank(a) - rank(b));
}

/** A draft is dropped only once the host shows as committed just what it holds. */
function clearCommittedDrafts(d, ui, save) {
  for (const a of (d.desk && d.desk.open) || []) {
    const draft = draftOf(d, ui, a.id);
    const m = a.mark;
    if (!draft || !m || m.state === 'held' || !draftIsMark(a, m, draft)) {
      continue;
    }
    // A commit that landed has a time of its own; without one pressed, only a draft that is not being changed goes.
    const landed = draft.was !== undefined;
    if (landed ? m.at === draft.was : draft.editing) {
      continue;
    }
    delete ui.drafts[draftKey(d, a.id)];
    if (!landed) {
      save();
      continue;
    }
    if (ui.fold) {
      delete ui.fold['ask:' + a.id];
    }
    // On to the next one that needs an answer, after this one in the list, else the first.
    const waiting = d.desk.open.filter(needsYou);
    const next = waiting.find((x) => d.desk.open.indexOf(x) > d.desk.open.indexOf(a)) || waiting[0];
    // Not where he has gone on to something else in the meantime, one with no key of its own included.
    const at = document.activeElement;
    const away = !!at && at !== document.body && !(at.dataset.key || '').startsWith('desk:' + a.id + ':');
    ui.deskNext = away ? null : { from: a.id, to: next ? next.id : null };
    save();
    announce(a.id + ': Committed. ' + (next ? next.id + ' is next.' : 'Nothing else needs your answer.'));
  }
}

// What moved since the last look: the host remembers and marks; a view only tells it what was pressed.

// Not "Back" alone: on a button that reads as navigation.
const MARKS = { new: 'New', changed: 'Changed', back: 'Back again' };
const DROPPED_HOW = { withdrawn: 'Withdrawn', overtaken: 'Overtaken by events', gone: 'No longer on record' };

// Told to the host as seen and not yet answered: a second press before the redraw says nothing more.
const sawSent = new Set();

const seenKey = (d, a) => draftKey(d, a.id) + '|' + a.rev + '|' + a.print;

/** Whether this is the first word to the host of this marked ask, as it stands on the screen. */
function toTell(d, a) {
  if (!a.since || sawSent.has(seenKey(d, a))) {
    return false;
  }
  sawSent.add(seenKey(d, a));
  return true;
}

const seenAs = (a) => ({ id: a.id, rev: a.rev, print: a.print });

function sawAsk(d, a) {
  if (toTell(d, a)) {
    post(Object.assign({ type: 'sawAsk' }, seenAs(a)));
  }
}

/** A press on a marked card, or typing in it, is a look. Caught on the way down: a link in it stops the way up. */
function watchCard(el, d, a) {
  if (a.since) {
    el.addEventListener('click', (e) => {
      const sel = window.getSelection();
      // A drag that selects words ends in a click too, and the redraw would take the selection away.
      if (e.target.closest('button') || sel.isCollapsed || !el.contains(sel.anchorNode)) {
        sawAsk(d, a);
      }
    }, true);
    el.addEventListener('input', () => sawAsk(d, a), true);
  }
  return el;
}

/** The mark, in a word, and itself the way to say "seen" without opening anything. */
function sinceMark(d, a) {
  return a.since ? h('button', { class: 'btn mini since', 'data-key': 'desk:' + a.id + ':seen', title: 'Mark as seen',
    'aria-label': a.id + ': ' + MARKS[a.since] + '. Press to mark it as seen', onclick: () => sawAsk(d, a) }, MARKS[a.since]) : null;
}

/** "1 new, 2 back"; empty where there is none. */
function countsSaid(n) {
  return Object.keys(MARKS).filter((k) => n[k]).map((k) => n[k] + ' ' + k).join(', ');
}

/** An older host sends no counts: nothing moved. */
function sinceSentence(d) {
  const said = countsSaid((d.desk && d.desk.since) || {});
  return said ? 'Since you last looked: ' + said + '.' : '';
}

let saidSince = '';

/**
 * A screen reader hears the sentence when it changes, not at each redraw. `was` is what the live region held before
 * this redraw: something said since then, such as a commit, is said first and not lost.
 */
function announceSince(d, was) {
  const said = sinceSentence(d);
  // A failed reading changes nothing: the sentence after it is not news.
  if (!d.ok || said === saidSince) {
    return;
  }
  const quiet = liveRegion.textContent === was;
  if (said) {
    announce(quiet ? said : liveRegion.textContent + ' ' + said);
  } else if (quiet && was.endsWith(saidSince)) {
    // All seen: the region does not go on saying what is no longer so.
    announce('');
  }
  saidSince = said;
}

/**
 * One line for what left the list; opening it is the look. The view keeps no words of a dropped ask, only which ones it
 * opened, by project: the host goes on sending those, as they stand now and as `seen`. Of a private one only the ID and
 * how it ended are drawn.
 */
function droppedLine(d, store) {
  const project = draftKey(d, '');
  const dropped = d.desk.dropped || [];
  let opened = (store.ui.dropped || {})[project];
  // Open only while something of what was opened is still sent: after a new start, or once all of it left, it is folded.
  if (opened && !dropped.some((x) => opened.includes(x.id))) {
    delete store.ui.dropped[project];
    store.save();
    opened = undefined;
  }
  // One dropped while the line is open joins it, and is not told as seen: you did not press for it.
  const list = dropped.filter((x) => !x.seen || (opened && opened.includes(x.id)));
  if (!list.length) {
    return null;
  }
  const toggle = () => {
    store.ui.dropped = store.ui.dropped || {};
    if (opened) {
      delete store.ui.dropped[project];
      store.save();
    } else {
      const ids = list.map((x) => x.id);
      store.ui.dropped[project] = ids;
      store.save();
      post({ type: 'sawDropped', ids });
    }
    store.render();
  };
  return h('div', { class: 'dropped' },
    h('button', { class: 'link small', 'data-key': 'desk:dropped', 'aria-expanded': String(!!opened), onclick: toggle },
      (opened ? '\u25be ' : '\u25b8 ') + 'Dropped since you last looked (' + list.length + ')'),
    opened ? h('ul', { class: 'plain' }, list.map((x) => h('li', { class: 'wrap', 'data-dropped': x.id },
      h('b', {}, x.id), ' ', x.private ? 'private' : x.question,
      h('div', { class: 'small muted' }, DROPPED_HOW[x.how] + (!x.private && x.closed ? ' on ' + dayText(x.closed) : '')),
      !x.private && x.why ? h('div', { class: 'small' }, x.why) : null))) : null);
}

/** What stands over the list in both views; nothing where nothing moved. */
function deskMoved(d, store) {
  const said = sinceSentence(d);
  return [
    said ? h('div', { class: 'since-line small' }, h('span', {}, said),
      h('button', { class: 'link', 'data-key': 'desk:seenall', onclick: () => {
        const asks = d.desk.open.filter((a) => toTell(d, a)).map(seenAs);
        if (asks.length) {
          post({ type: 'sawAll', asks });
        }
      } }, 'Mark all as seen')) : null,
    droppedLine(d, store),
  ];
}

/** Focus stays where it was; where that button is gone, it moves to the next one of the same card. */
function restoreFocus(app, keep) {
  const all = [...app.querySelectorAll('[data-key]')];
  let again = all.find((x) => x.dataset.key === keep.key);
  const card = /^desk:([^:]+):/.exec(keep.key);
  if (!again && card) {
    again = all.find((x) => x.dataset.key.startsWith(card[0]) && !x.disabled);
  }
  // "Mark all as seen" goes with the marks: on to the first ask.
  if (!again && keep.key === 'desk:seenall') {
    again = all.find((x) => /^desk:[^:]+:(line|card)$/.test(x.dataset.key));
  }
  // The dropped line goes once there is nothing in it: to the heading over it, where the page has one.
  if (!again && /^desk:(seenall|dropped|head)$/.test(keep.key) && (again = app.querySelector('h1, h2'))) {
    again.setAttribute('tabindex', '-1');
    again.setAttribute('data-key', 'desk:head');
  }
  if (again) {
    again.focus({ preventScroll: true });
    if (again.setSelectionRange) {
      again.setSelectionRange(keep.a, keep.b);
      again.scrollTop = keep.top;
    }
  }
}

/** After Commit: to the next ask that needs an answer. After Change or "Add your own words": into the words. */
function focusDesk(app, ui, save, keep) {
  const find = (key) => [...app.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key);
  const next = ui.deskNext;
  if (next) {
    ui.deskNext = null;
    save();
    // Not where you have gone on to something else in the meantime.
    const el = !keep || keep.key.startsWith('desk:' + next.from + ':')
      ? next.to ? find('desk:' + next.to + ':line') || find('desk:' + next.to + ':card') : find('desk:submit') : null;
    if (el) {
      el.focus({ preventScroll: true });
      if (el.scrollIntoView) {
        el.scrollIntoView({ block: 'nearest' });
      }
    }
  }
  if (ui.deskGoto) {
    const card = [...app.querySelectorAll('[data-ask]')].find((x) => x.dataset.ask === ui.deskGoto);
    ui.deskGoto = null;
    save();
    if (card) {
      if (card.scrollIntoView) {
        card.scrollIntoView({ block: 'start' });
      }
      card.focus({ preventScroll: true });
    }
  }
  if (!ui.deskFocus) {
    return;
  }
  const id = ui.deskFocus;
  ui.deskFocus = null;
  save();
  const ta = find('desk:' + id + ':words');
  if (ta) {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}

function deskSentence(d, c) {
  const n = c.decisions;
  const b = d.desk.open.filter((a) => needsYou(a) && a.blocks).length;
  const broken = d.desk.open.filter((a) => a.state === 'unreadable').length;
  const ready = d.desk.ready;
  const first = !n ? 'Nothing needs your answer.' : countOf(n, 'ask') + (n === 1 ? ' needs' : ' need') + ' your answer' +
    (!b ? '.' : n === 1 ? ', and it holds up work.' : ', ' + b + ' of them ' + (b === 1 ? 'holds' : 'hold') + ' up work.');
  return first + (broken ? ' ' + countOf(broken, 'ask') + ' cannot be read; the CTO must repair ' + (broken === 1 ? 'its record.' : 'their records.') : '') + (ready ? ' ' + countOf(ready, 'answer') + (ready === 1 ? ' is' : ' are') + ' ready to submit.' : '');
}

/** Submit, and what was submitted and is not recorded yet. `stay` keeps it in sight while the page scrolls. */
function deskBar(d, stay, ui) {
  const desk = d.desk;
  const why = desk.noSubmit || (desk.ready ? '' : desk.submitted ? 'Nothing new to submit.' : 'Commit an answer first.');
  const again = desk.open.filter((a) => a.mark && a.mark.state === 'submitted' && !a.mark.held).length;
  const submit = btn('Submit committed answers' + (desk.ready ? ' (' + desk.ready + ')' : ''), () => {
    const ids = uncommitted(d, ui);
    post(Object.assign({ type: 'submitAnswers' }, ids.length ? { uncommitted: ids } : {}));
  }, 'primary', 'You see the whole message first. Nothing is sent: you copy it and paste it into the CTO\'s window.', !!why);
  submit.setAttribute('data-key', 'desk:submit');
  if (why) {
    submit.setAttribute('aria-describedby', 'desk-why');
  }
  return h('div', { class: 'deskbar' + (stay ? ' stay' : '') },
    submit,
    why ? h('span', { class: 'small muted', id: 'desk-why' }, why) : null,
    h('span', { class: 'small warn uncommitted' }, uncommittedText(d, ui)),
    desk.submitted ? h('span', { class: 'small sent' }, desk.submitted + ' submitted, not recorded yet ',
      again ? h('button', { class: 'link', 'data-key': 'desk:again', onclick: () => post({ type: 'copyAnswersAgain' }) }, 'Copy submitted answers again (' + again + ')') : null) : null);
}

/** What was answered, in a committed mark's own words, whole. */
function hadAnswered(a, m) {
  return h('div', { class: 'had wrap' },
    h('span', { class: 'muted' }, 'What you had answered: '),
    m.choice ? choiceSaid(a, m.choice) : null,
    m.choice && m.words ? ' \u00b7 ' : null,
    m.words ? h('span', { class: 'own' }, '\u201c' + m.words + '\u201d') : null);
}

function takeBackButton(d, store, a, m) {
  return h('button', { class: 'btn mini', 'data-key': 'desk:' + m.id + ':back', 'aria-label': 'Take back your answer to ' + m.id, onclick: () => {
    // The words go back into the box, so taking an answer back loses nothing typed.
    if (a && !typed(draftOf(d, store.ui, m.id)) && m.words) {
      // Words held back were typed under another text than the card's: it says so before they can be committed.
      // One that cannot be read now has no text to type under: the words come back to it when it can.
      store.ui.drafts[draftKey(d, m.id)] = { words: m.words, print: m.state === 'held' ? '' : a.print, question: m.question, editing: true };
      store.save();
    }
    post({ type: 'takeBack', id: m.id });
  } }, 'Take back');
}

function askHead(d, a) {
  return h('div', { class: 'ask-head small' },
    h('b', {}, a.id), a.rev >= 2 ? h('span', { class: 'muted' }, 'r' + a.rev) : null,
    sinceMark(d, a),
    a.type ? h('span', { class: 'tag' }, ASK_KINDS[a.type] || a.type) : null,
    a.blocks ? h('span', { class: 'tag blocks' }, 'Holds up work') : null);
}

/** One quiet line: what was given (waits, goes on), then the request, the records and where else it is asked. */
function askRecords(a, said) {
  const also = alsoInLine(a);
  const items = [
    said || null,
    ...(a.links || []).map((l) => (l.request || l.boardKey
      ? h('button', { class: 'link', 'data-key': 'desk:' + a.id + ':link:' + (l.request || l.boardKey), title: l.request ? 'Opens its page' : 'Opens it on the Board',
        onclick: () => post(l.request ? { type: 'openTab', tab: 'request:' + l.request } : { type: 'openTab', tab: 'board', focus: l.boardKey }) }, l.label)
      : l.label)),
    srcLink(a.src, 'record'),
    a.record ? srcLink({ file: a.record }, 'decision') : null,
    also,
  ].filter(Boolean);
  return h('div', { class: 'small muted ask-rest' }, items.map((x, i) => [i ? ' \u00b7 ' : null, x]));
}

/**
 * One committed or submitted answer on one line, with Change and Take back at its end. `bare`: the line above it (the
 * sidebar's) already names the ask.
 */
function committedCard(a, d, store, bare) {
  const m = a.mark;
  const draft = draftOf(d, store.ui, a.id);
  const sent = m.state === 'submitted';
  const own = (m.words || '').replace(/\s+/g, ' ').trim();
  const said = [m.choice ? choiceSaid(a, m.choice) : null, own ? '\u201c' + own + '\u201d' : null].filter(Boolean).join(' \u00b7 ');
  const state = sent ? 'Submitted at ' + whenText(m.submittedAt || m.at, d.builtAt) + ', not recorded yet' : 'Committed';
  const extra = typed(draft) && draft.words.trim() !== (m.words || '').trim();
  const change = () => {
    if (!extra) {
      const at = m.choice ? optionAt(a, m.choice) : -1;
      store.ui.drafts[draftKey(d, a.id)] = { words: m.words || '', choice: at >= 0 ? { label: optionLabel(a.options[at]), print: a.print } : undefined, print: a.print, question: a.question };
    }
    delete store.ui.drafts[draftKey(d, a.id)].was;
    store.ui.drafts[draftKey(d, a.id)].editing = true;
    store.ui.deskFocus = a.id;
    store.save();
    store.render();
  };
  const card = h('article', { class: 'card desk-card committed', tabindex: '-1', 'data-key': 'desk:' + a.id + ':card', 'data-ask': a.id, 'aria-label': a.id + ': ' + state },
    h('div', { class: 'done-row' },
      h('div', { class: 'done-line', title: [a.question, m.choice, m.words].filter(Boolean).join('\n') },
        h('span', { class: 'tick', 'aria-hidden': 'true' }, '\u2713'),
        bare ? null : [h('b', {}, a.id), ' \u00b7 '], state + (sent ? ' \u00b7 ' : ': '), said),
      bare ? null : sinceMark(d, a),
      h('button', { class: 'btn mini', 'data-key': 'desk:' + a.id + ':change', 'aria-label': 'Change your answer to ' + a.id, onclick: change }, 'Change'),
      takeBackButton(d, store, a, m)),
    questionLine(d, store, a),
    sent && m.held ? h('div', { class: 'small muted' }, m.held) : null,
    extra ? h('div', { class: 'small warn' }, 'You also typed words here that are not committed. Change shows them.') : null);
  return watchCard(card, d, a);
}

/** The question on one line, whole when opened. */
function questionLine(d, store, a) {
  const key = draftKey(d, a.id);
  const whole = !!(store.ui.whole && store.ui.whole[key]);
  return h('button', { class: 'link q-line small' + (whole ? ' whole' : ''), 'data-key': 'desk:' + a.id + ':q', 'aria-expanded': String(whole), onclick: () => {
    store.ui.whole = Object.assign({}, store.ui.whole, { [key]: !whole });
    store.save();
    store.render();
  } }, a.question);
}

/** One ask as a card: open to answer, one line once committed, or said to be unreadable. */
function deskCard(a, d, store, bare) {
  const m = a.mark;
  const ui = store.ui;
  const draft = draftOf(d, ui, a.id);
  const card = (cls, label, ...body) => watchCard(h('article', { class: 'card desk-card' + cls, tabindex: '-1', 'data-key': 'desk:' + a.id + ':card', 'data-ask': a.id, 'aria-label': a.id + ': ' + label }, body), d, a);
  if (a.state === 'unreadable') {
    return card(' unreadable', 'its record cannot be read',
      h('div', { class: 'ask-top' }, bare ? null : askHead(d, Object.assign({}, a, { type: '', rev: 1 })), a.question ? h('h3', {}, a.question) : null),
      m ? [m.held ? h('div', { class: 'small warn' }, m.held) : null, hadAnswered(a, m)] : null,
      typed(draft) ? h('div', { class: 'had' }, h('span', { class: 'muted' }, 'What you had typed:'), h('div', { class: 'wrap own' }, draft.words)) : null,
      askRecords(a, h('span', {}, h('span', { class: 'warn' }, 'Its record cannot be read'), a.problem ? ': ' + a.problem : null)),
      m || typed(draft) ? h('div', { class: 'btns' }, m ? takeBackButton(d, store, a, m) : null, typed(draft) ? discardButton(d, store, a.id) : null) : null);
  }
  if (m && m.state !== 'held' && !(draft && draft.editing)) {
    return committedCard(a, d, store, bare);
  }
  const held = m && m.state === 'held';
  const words = draft && draft.words !== undefined ? draft.words : held ? m.words || '' : '';
  // A choice counts only for the text it was made on.
  const picked = draft && draft.choice && draft.choice.print === a.print ? optionAt(a, draft.choice.label) : -1;
  const edit = () => {
    const key = draftKey(d, a.id);
    const x = ui.drafts[key] || (ui.drafts[key] = {});
    // With nothing in it yet, the draft is of the card shown now; after that it keeps the text it was made under.
    if (!typed(x) && !x.choice) {
      x.print = a.print;
      x.question = a.question;
    }
    // Typed on after Commit: the card stays open when the committed answer arrives.
    if (x.was !== undefined) {
      delete x.was;
      x.editing = true;
    }
    return x;
  };
  const changed = !!draft && draft.print !== a.print && (typed(draft) || !!draft.choice);
  const input = a.type === 'input';
  // Open at rest on the CEO page; the sidebar, which names the ask above the card, keeps it behind a button.
  const boxed = !bare || input || !!words.trim() || !!(draft && draft.box);
  // What is picked or written and not committed can be cleared; a committed answer being changed has its own way back.
  const clearable = () => {
    const x = draftOf(d, ui, a.id);
    return !(m && !held) && !!x && (typed(x) || !!x.choice);
  };
  const clearAnswer = h('button', { class: 'link small', 'data-key': 'desk:' + a.id + ':clear', 'aria-label': 'Clear this answer to ' + a.id, onclick: () => {
    delete ui.drafts[draftKey(d, a.id)];
    store.save();
    store.render();
  } }, 'Clear this answer');
  let ta = null;
  const text = () => (ta ? ta.value : words);
  const ready = () => picked >= 0 || !!text().trim();
  const commit = h('button', { class: 'btn commit', 'data-key': 'desk:' + a.id + ':commit', 'aria-label': 'Commit your answer to ' + a.id, onclick: () => {
    if (!ready()) {
      return;
    }
    const x = edit();
    x.words = text();
    x.was = m ? m.at : 0;
    store.save();
    // The focus leaves the button: a second Enter must press nothing, whatever the host answers.
    commit.closest('[data-ask]').focus({ preventScroll: true });
    post(Object.assign({ type: 'commitAnswer', id: a.id, print: x.print }, picked >= 0 ? { choice: picked } : {}, text().trim() ? { words: text() } : {}));
  } }, held ? 'Commit again' : 'Commit');
  const rebind = h('button', { class: 'btn commit', 'data-key': 'desk:' + a.id + ':rebind', onclick: () => {
    const x = ui.drafts[draftKey(d, a.id)];
    x.print = a.print;
    x.question = a.question;
    delete x.was;
    // A pick made on the old text is made again.
    if (x.choice && x.choice.print !== a.print) {
      delete x.choice;
    }
    store.save();
    store.render();
  } }, 'I have read the change: keep my words');
  const boxLabel = input ? 'In your own words' : 'In your own words, if you like';
  if (boxed) {
    ta = h('textarea', { 'data-key': 'desk:' + a.id + ':words', rows: 2, 'aria-label': boxLabel + ' (' + a.id + ')', oninput: (e) => {
      edit().words = e.target.value;
      store.save();
      commit.disabled = !ready();
      clearAnswer.hidden = !clearable();
      for (const el of document.querySelectorAll('.uncommitted')) {
        el.textContent = uncommittedText(d, ui);
      }
    } });
    ta.value = words;
  }
  commit.disabled = !ready();
  clearAnswer.hidden = !clearable();
  // An action's one row says Done: it needs no mark.
  const action = a.type === 'action';
  const pick = (o, i) => {
    const x = edit();
    x.words = text();
    x.choice = picked === i ? undefined : { label: optionLabel(o), print: a.print };
    store.save();
    store.render();
  };
  const options = optionRows(a, picked, pick);
  const marked = a.options.find((o) => o.recommended);
  const reason = String(a.recommended || '').replace(/^\**[A-Z]\**(\s*[:.,;)]\s*|\s+-\s+|$)/, '');
  // Advice that only says the recommended option again gives no reason, so no line says it.
  const unended = (s) => s.toLowerCase().replace(/(?<![.,;:!?\s])[.,;:!?\s]+$/, '');
  const advised = unended(reason.replace(/^\**\([A-Z]\)\**\s*[:.,;]?\s*/, ''));
  const chosen = marked ? unended(marked.words) : '';
  const again = !!marked && chosen.startsWith(advised) && /^($|[.!?]\s)/.test(chosen.slice(advised.length));
  const row = h('div', { class: 'choices actions' },
    boxed ? null : h('button', { class: 'link small add-words', 'data-key': 'desk:' + a.id + ':add', 'aria-label': 'Add your own words to ' + a.id, onclick: () => {
      edit().box = true;
      ui.deskFocus = a.id;
      store.save();
      store.render();
    } }, 'Add your own words'),
    changed ? rebind : commit,
    clearAnswer,
    m && !held ? h('button', { class: 'btn mini', 'data-key': 'desk:' + a.id + ':keep', onclick: () => {
      delete ui.drafts[draftKey(d, a.id)];
      store.save();
      store.render();
    } }, 'Keep it as it was') : null,
    held ? takeBackButton(d, store, a, m) : null);
  const g = d.glossary || [];
  return card(held ? ' again' : '', a.question,
    h('div', { class: 'ask-top' }, bare ? null : askHead(d, a), h('h3', {}, a.question)),
    changed ? h('div', { class: 'small warn' }, 'The question changed while you were answering. What you typed is still here: read it again before you commit.',
      draft.question && !a.private ? h('div', { class: 'muted wrap' }, 'When you began, it read: ' + draft.question) : null) : null,
    a.problem ? h('div', { class: 'small muted' }, 'The record has a small fault: ' + a.problem) : null,
    a.why ? h('div', { class: 'ask-why wrap' }, withLists(a.why, (x) => withTerms(x, g))) : null,
    // Where the held answer already says what changed, it is not said twice.
    a.rev >= 2 && a.changes && !(held && m.changes) ? h('div', { class: 'small muted wrap changes' }, 'What changed: ' + a.changes) : null,
    held ? h('div', { class: 'again-why small' },
      h('div', { class: 'wrap' }, h('span', { class: 'warn' }, m.held || 'The question changed since you answered.'), m.changes ? ' What changed: ' + m.changes : null),
      hadAnswered(a, m)) : null,
    moreParts(d, store, a),
    a.forExactly ? [h('div', { class: 'small muted' }, 'What your yes covers'), h('pre', { class: 'exact mono' }, a.forExactly)] : null,
    options,
    ta ? h('label', { class: 'own-label small' }, boxLabel, ta) : null,
    row,
    m && !held ? h('div', { class: 'small muted' }, (m.state === 'submitted' ? 'Your submitted' : 'Your committed') + ' answer stands until you commit again.') : null,
    reason && !again && !(action && /^(done\.?)?$/i.test(reason)) ? h('div', { class: 'small muted' }, (action ? '' : marked ? 'Why it is recommended: ' : 'Recommended: ') + (action ? reason.charAt(0).toUpperCase() + reason.slice(1) : reason)) : null,
    a.waits ? h('div', { class: 'small waits' }, h('b', {}, 'Waits: '), a.waits) : null,
    a.goesOn ? h('div', { class: 'small waits' }, h('b', {}, 'Goes on: '), a.goesOn) : null,
    askRecords(a));
}

// A full stop after one of these ends no sentence.
const SHORT_FORM = /(^|[\s("'\u201c\u2018])(St|Dr|Mr|Mrs|Ms|Prof|Inc|Ltd|Co|Corp|[Vv]s|[Ee]tc|[Aa]pprox|[Cc]a|[Ee]\.g|[Ii]\.e|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)$/;

/**
 * An option's words up to the first full stop that ends a sentence, and the rest, which says what it means. No full
 * stop is lost.
 */
function optionSaid(a, o) {
  const words = o.words || '';
  let end = -1;
  for (const m of words.matchAll(/\.(?=\s+["'\u201c\u2018\p{Lu}\p{N}])/gu)) {
    const before = words.slice(0, m.index);
    // Nor does one after a day's number ("24. December"), after another stop, or "No." before a number.
    if (!/[^.\s]$/.test(before) || /(^|[\s(])\d{1,2}$/.test(before) || SHORT_FORM.test(before) || (/(^|\s)No$/.test(before) && /^\.\s+\d/.test(words.slice(m.index)))) {
      continue;
    }
    end = m.index + 1;
    break;
  }
  const head = end < 0 ? words : words.slice(0, end);
  return { head: choiceSaid(a, o.letter ? o.letter + (head ? ': ' + head : '') : head), rest: end < 0 ? '' : words.slice(end).trim() };
}

/**
 * The options as one radio group, each the whole of a row he picks; side by side where they are short and none says
 * more. The arrows move, space picks, and a second press clears.
 */
function optionRows(a, picked, pick) {
  if (!a.options.length) {
    return null;
  }
  const said = a.options.map((o) => optionSaid(a, o));
  const rows = said.some((x) => x.rest || x.head.length > 40);
  const move = (e) => {
    const by = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) {
      return;
    }
    e.preventDefault();
    const all = [...e.currentTarget.parentNode.children];
    const next = all[(all.indexOf(e.currentTarget) + by + all.length) % all.length];
    for (const x of all) {
      x.tabIndex = x === next ? 0 : -1;
    }
    next.focus();
  };
  return h('div', { class: 'options' + (rows ? ' rows' : ''), role: 'radiogroup', 'aria-label': 'Your answer to ' + a.id },
    a.options.map((o, i) => h('button', { class: 'btn choice', role: 'radio', 'aria-checked': String(picked === i), tabindex: i === Math.max(picked, 0) ? '0' : '-1',
      'data-key': 'desk:' + a.id + ':o' + i, onclick: () => pick(o, i), onkeydown: move },
    h('span', { class: 'dot', 'aria-hidden': 'true' }),
    h('span', { class: 'choice-text' },
      h('b', {}, said[i].head),
      o.recommended && a.type !== 'action' ? [' ', h('span', { class: 'rec' }, 'Recommended')] : null,
      said[i].rest ? h('span', { class: 'means' }, said[i].rest) : null))));
}

/** The parts with other names, each under its own; a long one folded, its name the button and its first line in sight. */
function moreParts(d, store, a) {
  return (a.more || []).map((part, i) => {
    const name = part.name || 'More';
    const long = part.text.length > 240 || part.text.trim().split('\n').length > 3;
    if (!long) {
      return [h('div', { class: 'small muted' }, name), h('pre', { class: 'exact' }, part.text)];
    }
    const key = draftKey(d, a.id) + '|' + i;
    const open = !!(store.ui.more && store.ui.more[key]);
    return [h('div', { class: 'small more-head' },
      h('button', { class: 'link', 'data-key': 'desk:' + a.id + ':part' + i, 'aria-expanded': String(open), onclick: () => {
        store.ui.more = Object.assign({}, store.ui.more, { [key]: !open });
        store.save();
        store.render();
      } }, (open ? '\u25be ' : '\u25b8 ') + name),
      open ? null : h('span', { class: 'muted ellipsis first-line' }, part.text.trim().split('\n')[0])),
    open ? h('pre', { class: 'exact' }, part.text) : null];
  });
}

function discardButton(d, store, id) {
  return h('button', { class: 'btn mini', 'data-key': 'desk:' + id + ':drop', onclick: () => {
    delete store.ui.drafts[draftKey(d, id)];
    store.save();
    store.render();
  } }, 'Discard these words');
}

/** His committed or submitted answers whose ask is closed or gone, as the host keeps them. */
function markStrays(d, store) {
  return d.desk.strays.map((m) => h('article', { class: 'card desk-card again small', 'data-stray': m.id },
    h('div', {}, h('b', {}, m.id), ' \u00b7 ', m.question),
    // Where its ask was dropped, the reason stands in place of what an earlier revision changed.
    h('div', { class: 'wrap' }, h('span', { class: 'warn' }, m.held || 'This question is no longer open.'), !m.why && m.changes ? ' What changed: ' + m.changes : null),
    m.why ? h('div', { class: 'wrap' }, m.why) : null,
    h('div', { class: 'stray-end' }, hadAnswered(null, m), takeBackButton(d, store, null, m))));
}

/** What was picked or typed in this view for a question that is no longer open: read and discarded here. */
function draftStrays(d, store) {
  const prefix = draftKey(d, '');
  return Object.entries(store.ui.drafts || {}).flatMap(([key, draft]) => {
    const id = key.slice(prefix.length);
    const mark = d.desk.strays.find((m) => m.id === id);
    if (!key.startsWith(prefix) || !(typed(draft) || draft.choice) || d.desk.open.some((a) => a.id === id) || (mark && (mark.words || '') === (draft.words || ''))) {
      return [];
    }
    return [h('article', { class: 'card desk-card again', 'data-stray': mark ? undefined : id, 'data-draft': id },
      h('div', { class: 'warn' }, id + ' is no longer open. You did not commit this:'),
      // Its ask is gone from the list, so nothing says it was not private: only the letter, where it has one.
      draft.choice ? h('div', {}, /^[A-Z]: /.test(draft.choice.label) ? draft.choice.label[0] : draft.choice.label) : null,
      typed(draft) ? h('div', { class: 'wrap own' }, draft.words) : null,
      h('div', { class: 'btns' }, discardButton(d, store, id)))];
  });
}

function closedList(desk) {
  const more = desk.closedTotal - desk.closed.length;
  return h('div', {},
    h('ul', { class: 'plain closed-asks' }, desk.closed.map((a) => h('li', { class: 'wrap', 'data-closed': a.id },
      h('b', {}, a.id), ' ', a.question,
      h('div', { class: 'small muted' }, (CLOSED_AS[a.state] || 'Closed') + (a.closed ? ' on ' + dayText(a.closed) : '')),
      a.answer ? h('div', { class: 'small wrap' }, a.answer) : null,
      a.problem ? h('div', { class: 'small warn' }, a.problem) : null,
      askRecords(a)))),
    more > 0 ? h('p', { class: 'note' }, 'The newest ' + desk.closed.length + ' of ' + desk.closedTotal + ' are shown here; the older ones stay in their records.') : null);
}

const PANEL_MARK = { committed: ['\u2713', 'committed'], submitted: ['copied', 'submitted'], held: ['\u26a0', 'not sent: look again'], unreadable: ['\u26a0', 'cannot be read'] };

/**
 * What stays in sight beside the asks: the count, every open ask, the message as it grows, and Submit. Narrower than
 * two columns it is a bar with the count and the button, the message folded under it.
 */
function deskPanel(d, store) {
  const desk = d.desk;
  const ui = store.ui;
  // Those still his to commit: what is submitted, and what cannot be read, count apart.
  const mine = desk.open.filter((a) => a.state !== 'unreadable' && !(a.mark && a.mark.state === 'submitted'));
  const done = mine.filter((a) => a.mark && a.mark.state === 'committed').length;
  const list = h('ul', { class: 'plain panel-asks' }, desk.open.map((a) => {
    const state = a.state === 'unreadable' ? 'unreadable' : a.mark ? a.mark.state : '';
    const mark = PANEL_MARK[state];
    const text = a.short || (a.question ? headline(a.question) : 'Its record cannot be read');
    const since = a.since ? MARKS[a.since] : '';
    return h('li', {}, h('button', { class: 'panel-ask ' + state, 'data-key': 'panel:' + a.id, title: a.question, 'aria-label': a.id + ': ' + text + (mark ? ', ' + mark[1] : '') + (since ? ', ' + since.toLowerCase() : ''), onclick: () => {
      sawAsk(d, a);
      ui.deskGoto = a.id;
      // A card of one line shows its question whole.
      ui.whole = Object.assign({}, ui.whole, { [draftKey(d, a.id)]: true });
      store.save();
      store.render();
    } },
    h('span', { class: 'panel-mark', 'aria-hidden': 'true' }, mark ? mark[0] : ''),
    h('b', {}, a.id),
    since ? h('span', { class: 'tag since' }, since) : null,
    h('span', { class: 'ellipsis' }, text)));
  }));
  const shown = !!ui.showMessage;
  const message = h('textarea', { class: 'mono', 'data-key': 'desk:message', readonly: true, rows: 4, 'aria-label': 'The message, exactly as Submit would copy it', placeholder: 'Nothing is committed yet.' });
  message.value = desk.message || '';
  return h('aside', { class: 'deskpanel' + (shown ? ' message-open' : ''), 'aria-label': 'Your answers so far' },
    h('div', { class: 'panel-count' }, h('span', { class: 'big' }, String(done)), ' of ' + mine.length + ' committed'),
    // Right under the count, so that it is in sight at every height; the list and the message share what is left.
    deskBar(d, false, ui),
    list,
    h('button', { class: 'link small panel-toggle', 'data-key': 'desk:showmessage', 'aria-expanded': String(shown), onclick: () => {
      ui.showMessage = !shown;
      store.save();
      store.render();
    } }, shown ? 'Hide the message' : 'Show the message'),
    h('div', { class: 'panel-message' + (shown ? ' open' : '') },
      h('div', { class: 'small muted' }, 'The message. Nothing is sent from here: you copy it and paste it into the CTO\'s window.'),
      message));
}

/** The head of the CEO page: the sentence; then the asks, the strays and the closed ones, with the panel beside them. */
function deskPage(page, d, c, store, folded) {
  const desk = d.desk;
  page.classList.add('desk');
  page.appendChild(h('p', { class: 'lead' }, deskSentence(d, c)));
  append(page, deskMoved(d, store));
  const main = h('div', { class: 'desk-main' }, deskOrder(desk.open).map((a) => deskCard(a, d, store)), markStrays(d, store), draftStrays(d, store),
    desk.closedTotal ? folded('closed', 'Closed asks (' + desk.closedTotal + ')', closedList(desk)) : null);
  page.appendChild(h('div', { class: 'desk-cols' }, deskPanel(d, store), main));
}

/** The first few asks, and the one that is open, wherever the order has moved it. */
function deskShown(d, ui, top) {
  // One with a pick or words not committed stays in the view that holds them.
  const mine = uncommitted(d, ui);
  return deskOrder(d.desk.open).filter((a, i) => i < top || !!(ui.fold && ui.fold['ask:' + a.id]) || mine.includes(a.id) || (a.state === 'unreadable' && typed(draftOf(d, ui, a.id))));
}

/** The sidebar's short form: a line per ask, one open at a time with the same card inside, then Submit. */
function deskSidebar(into, d, shown, accordion, store) {
  const desk = d.desk;
  const ui = store.ui;
  const words = { committed: 'committed', submitted: 'submitted', held: 'look again' };
  for (const a of shown) {
    const key = 'ask:' + a.id;
    const open = !!(ui.fold && ui.fold[key]);
    const state = a.mark ? a.mark.state : '';
    const line = h('button', { class: 'xfold ask-line', 'data-key': 'desk:' + a.id + ':line', 'aria-expanded': String(open), title: a.question || 'Its record cannot be read',
      onclick: () => {
        if (open) {
          setFold([key], false, store);
        } else {
          sawAsk(d, a);
          openOnly(key, accordion, store);
        }
      } },
    h('span', { class: 'chev' }, open ? '\u25be' : '\u25b8'),
    state === 'committed' || state === 'submitted' ? h('span', { class: 'tick', 'aria-hidden': 'true' }, '\u2713') : null,
    h('b', {}, a.id),
    open ? [a.rev >= 2 ? h('span', { class: 'muted' }, 'r' + a.rev) : null,
      a.state !== 'unreadable' ? h('span', { class: 'tag' }, ASK_KINDS[a.type] || a.type) : null]
      : h('span', { class: 'grow ellipsis' }, a.question || 'Its record cannot be read'),
    state ? h('span', { class: state === 'held' ? 'warn' : 'muted' }, words[state]) : null,
    a.blocks ? h('span', { class: 'tag blocks' }, 'holds up work') : null);
    into.appendChild(h('div', { class: 'desk-item' }, line, sinceMark(d, a), open ? deskCard(a, d, store, true) : null));
  }
  const rest = desk.open.filter((a) => !shown.includes(a));
  if (rest.length) {
    const blocking = rest.filter((a) => needsYou(a) && a.blocks).length;
    const done = rest.filter((a) => a.mark && a.mark.state === 'committed').length;
    const again = rest.filter((a) => a.mark && a.mark.state === 'held').length;
    const of = [blocking ? blocking + (blocking === 1 ? ' holds up work' : ' hold up work') : null,
      done ? countOf(done, 'committed answer') : null,
      again ? countOf(again, 'answer') + ' to look at again' : null,
      countsSaid(rest.reduce((n, a) => (a.since ? Object.assign(n, { [a.since]: (n[a.since] || 0) + 1 }) : n), {}))].filter(Boolean).join(', ');
    into.appendChild(h('button', { class: 'link small', 'data-key': 'desk:more', onclick: () => post({ type: 'openTab', tab: 'ceo' }) },
      'and ' + rest.length + ' more on the CEO page' + (of ? ': ' + of : '')));
  }
  append(into, [draftStrays(d, store)]);
  const strays = desk.strays.length;
  if (strays) {
    into.appendChild(h('button', { class: 'link small warn', 'data-key': 'desk:strays', onclick: () => post({ type: 'openTab', tab: 'ceo' }) },
      countOf(strays, 'answer') + ' to a question no longer open: see the CEO page'));
  }
  if (desk.open.length || desk.ready || desk.submitted) {
    into.appendChild(deskBar(d, false, ui));
  }
}
