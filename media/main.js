// The editor panel: Activity map, Timeline, CEO page and one tab per role. State kept across reloads: the open tab,
// the open role tabs and the selected event.
'use strict';

const app = document.getElementById('app');
const ui = Object.assign({ tab: 'map', roles: [], agents: [], requests: [], agentNames: {}, sel: null }, vscodeApi.getState() || {});
/** The open sub-agent pages, by tab, and the open request pages. */
const agentPages = {};
const requestPages = {};
let data = null;
const explanations = {};

function save() {
  vscodeApi.setState(ui);
}

const store = { ui, save, render: () => render() };

window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m) {
    return;
  }
  if (m.type === 'data') {
    data = m.data;
    sawSent.clear();
    if (m.tab) {
      if (m.tab === 'board' && typeof m.focus === 'string') {
        focusCard(m.focus);
      } else if (m.tab === 'ceo' && typeof m.focus === 'string') {
        ui.scrollTo = m.focus;
        save();
      } else if (m.tab.startsWith('role:') && m.focus === 'subagents') {
        // The sidebar's line for a role's sub-agents: its tab, on the Sub-agents section.
        ui.scrollTo = 'subagents';
        save();
      }
      openTab(m.tab, true);
    }
    render();
    scrollToFocus();
  } else if (m.type === 'tab') {
    openTab(m.tab, false);
  } else if (m.type === 'agentPage') {
    // A page that arrives after its tab was closed is dropped.
    if (!ui.agents.includes(m.data.tab)) {
      return;
    }
    agentPages[m.data.tab] = m.data;
    if (m.data.agent) {
      ui.agentNames[m.data.tab] = m.data.agent.kind + (m.data.agent.lane ? ' ' + m.data.agent.lane : '');
      save();
    }
    if (m.data.tab === ui.tab) {
      render();
    }
  } else if (m.type === 'requestPage') {
    if (ui.requests.includes(m.data.tab)) {
      requestPages[m.data.tab] = m.data;
      if (m.data.tab === ui.tab) {
        render();
      }
    }
  } else if (m.type === 'explanation') {
    explanations[m.data.eventId] = m.data;
    render();
  }
});
post({ type: 'ready' });

function openTab(tab, quiet) {
  if (tab.startsWith('role:') && !ui.roles.includes(tab)) {
    ui.roles.push(tab);
  }
  if (tab.startsWith('agent:') && !ui.agents.includes(tab)) {
    ui.agents.push(tab);
  }
  if (tab.startsWith('request:') && !ui.requests.includes(tab)) {
    ui.requests.push(tab);
  }
  ui.tab = tab;
  save();
  post({ type: 'tabShown', tab });
  if (!quiet) {
    render();
  }
}

/** The sidebar opened a card: show it on the Board, open and marked, even where the filter would hide it. */
function focusCard(key) {
  ui.boardFocus = key;
  ui.boardOpen = ui.boardOpen || {};
  ui.boardOpen[key] = true;
  const c = (data && data.board || []).find((x) => x.key === key);
  const filter = (ui.boardFilter || '').trim().toLowerCase();
  if (c && filter && !(c.id + ' ' + c.title + ' ' + c.stage).toLowerCase().includes(filter)) {
    ui.boardFilter = '';
  }
  ui.scrollTo = key;
  save();
}

function scrollToFocus() {
  if (ui.tab === 'ceo' && String(ui.scrollTo).startsWith('ask:')) {
    const ask = [...app.querySelectorAll('[data-ask]')].find((x) => x.dataset.ask === ui.scrollTo.slice(4));
    ui.scrollTo = null;
    save();
    if (ask) {
      if (ask.scrollIntoView) {
        ask.scrollIntoView({ block: 'start' });
      }
      ask.focus({ preventScroll: true });
    }
    return;
  }
  if (ui.scrollTo === 'subagents' && ui.tab.startsWith('role:')) {
    ui.scrollTo = null;
    save();
    const sec = app.querySelector('#subagents');
    if (sec) {
      if (sec.scrollIntoView) {
        sec.scrollIntoView({ block: 'start' });
      }
      sec.focus({ preventScroll: true });
    }
    return;
  }
  if (!ui.scrollTo || ui.tab !== 'board') {
    return;
  }
  const el = [...app.querySelectorAll('.bcard')].find((x) => x.dataset.key === ui.scrollTo);
  ui.scrollTo = null;
  save();
  if (el) {
    if (el.scrollIntoView) {
      el.scrollIntoView({ block: 'center' });
    }
    const b = el.querySelector('.bsum');
    if (b) {
      b.focus({ preventScroll: true });
    }
  }
}

function closeTab(tab) {
  ui.roles = ui.roles.filter((t) => t !== tab);
  ui.agents = ui.agents.filter((t) => t !== tab);
  ui.requests = ui.requests.filter((t) => t !== tab);
  delete requestPages[tab];
  delete ui.agentNames[tab];
  delete agentPages[tab];
  if (ui.tab === tab) {
    ui.tab = 'map';
    // The host reads a sub-agent's file for the tab it shows, and brings that tab back on a reload.
    post({ type: 'tabShown', tab: ui.tab });
  }
  save();
  render();
}

const NODE = {
  ceo: { x: 440, y: 32, label: 'You (CEO)' },
  cto: { x: 440, y: 160, label: 'CTO' },
  architect: { x: 170, y: 268, label: 'Architect' },
  tl: { x: 680, y: 268, label: 'Team Lead' },
  workers: { x: 580, y: 372, label: 'Workers' },
  reviewers: { x: 780, y: 372, label: 'Reviewers' },
};
const NW = 128;
const NH = 40;

function hoursText() {
  const n = data.settings.activityHours;
  return !n ? 'hours set' : n % 24 === 0 && n > 24 ? (n / 24) + ' days' : n === 24 ? '24 hours' : n + (n === 1 ? ' hour' : ' hours');
}

function pickPair(k) {
  ui.pair = ui.pair === k ? null : k;
  ui.sel = null;
  save();
  render();
}

let drawnTab = null;

function render() {
  if (!data) {
    return;
  }
  // Each data message redraws the page; keep the CEO's place in a text box they are typing in.
  const act = document.activeElement;
  const keep = act && (act.tagName === 'TEXTAREA' || act.tagName === 'INPUT' || act.tagName === 'BUTTON' || act.tagName === 'ARTICLE' || act.tagName === 'H1') && act.dataset.key ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd, top: act.scrollTop } : null;
  const was = liveRegion.textContent;
  clearSentAnswers(data, ui, save);
  clearCommittedDrafts(data, ui, save);
  // The sentence is on the CEO page: heard there, not over another tab.
  // That nothing has moved is taken from the region whatever is shown.
  if (ui.tab === 'ceo' || !sinceSentence(data)) {
    announceSince(data, was);
  }
  // A redraw keeps where the CEO had scrolled each Board column and the page.
  const same = drawnTab === ui.tab;
  const scrolls = same ? [...app.querySelectorAll('.bcol')].map((c) => [c.dataset.col, c.querySelector('.blist') ? c.querySelector('.blist').scrollTop : 0]) : [];
  const pageY = same ? (document.scrollingElement || document.documentElement).scrollTop : 0;
  // And where the panel's own list and message were.
  const panel = same ? ['.panel-asks', '.panel-message textarea'].map((sel) => [sel, app.querySelector(sel) ? app.querySelector(sel).scrollTop : 0]) : [];
  drawnTab = ui.tab;
  clear(app);
  draw();
  for (const [col, top] of scrolls) {
    const l = app.querySelector('.bcol[data-col="' + col + '"] .blist');
    if (l) {
      l.scrollTop = top;
    }
  }
  (document.scrollingElement || document.documentElement).scrollTop = pageY;
  for (const [sel, top] of panel) {
    if (app.querySelector(sel)) {
      app.querySelector(sel).scrollTop = top;
    }
  }
  if (keep) {
    restoreFocus(app, keep);
  }
  focusAnswer(app, ui, save);
  focusDesk(app, ui, save, keep);
  sizePanel();
  if (ui.tab === 'map' && ui.sel && !explanations[ui.sel] && !asked[ui.sel]) {
    asked[ui.sel] = true;
    post({ type: 'explain', eventId: ui.sel });
  }
}

/**
 * The panel with Submit stays in sight below the tabs, whatever their height, and is as high as what is left of the
 * window from where it stands: lower before the page is scrolled to where it sticks.
 */
function sizePanel() {
  const panel = app.querySelector('.deskpanel');
  if (!panel) {
    return;
  }
  const tabs = app.querySelector('.tabs').offsetHeight;
  panel.style.setProperty('--tabs', tabs + 'px');
  panel.style.setProperty('--top', Math.max(tabs, Math.round(panel.getBoundingClientRect().top)) + 'px');
}
window.addEventListener('scroll', sizePanel, { passive: true });
window.addEventListener('resize', sizePanel);

const asked = {};

function draw() {
  app.appendChild(tabBar());
  const page = h('div', { class: 'page' });
  app.appendChild(page);
  if (ui.tab === 'help') {
    helpPage(page);
    return;
  }
  if (!data.ok) {
    page.appendChild(h('div', { class: 'banner bad' }, 'The panel could not read the project: ', data.error || 'unknown error'));
    return;
  }
  if (ui.tab === 'timeline') {
    timeline(page);
  } else if (ui.tab === 'board') {
    boardPage(page);
  } else if (ui.tab === 'ceo') {
    ceoPage(page);
  } else if (ui.tab.startsWith('role:')) {
    rolePage(page, ui.tab.slice(5));
  } else if (ui.tab.startsWith('agent:')) {
    agentPage(page, ui.tab);
  } else if (ui.tab.startsWith('request:')) {
    requestPage(page, ui.tab);
  } else {
    map(page);
  }
}

function tabBar() {
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const tab = (id, label, closable) => h('button', { class: 'tab' + (ui.tab === id ? ' on' : ''), role: 'tab', 'aria-selected': String(ui.tab === id), onclick: () => openTab(id) },
    label,
    closable ? h('span', { class: 'x', title: 'Close', onclick: (e) => { e.stopPropagation(); closeTab(id); } }, '\u00d7') : null);
  bar.appendChild(tab('map', 'Activity map'));
  bar.appendChild(tab('timeline', 'Timeline'));
  bar.appendChild(tab('board', 'Board'));
  for (const t of ui.roles) {
    const r = findRole(data, t.slice(5));
    bar.appendChild(tab(t, (r ? r.label : t.slice(5)) + (r && readingShort(r) ? ' ' + readingShort(r) : ''), true));
  }
  for (const t of ui.agents) {
    bar.appendChild(tab(t, ui.agentNames[t] || 'sub-agent', true));
  }
  for (const t of ui.requests) {
    bar.appendChild(tab(t, 'Request ' + t.slice(8), true));
  }
  const c = needsCounts(data);
  const counted = c.noList ? countOf(c.other, 'question') : c.decisions;
  bar.appendChild(tab('ceo', 'CEO page' + (counted ? ' (' + counted + ')' : '')));
  bar.appendChild(tab('help', '?'));
  bar.lastChild.setAttribute('title', 'Help: questions, tips, a bug report');
  bar.lastChild.setAttribute('aria-label', 'Help');
  return bar;
}

// ---------------------------------------------------------------------------------------------------------------
// Activity map

/** Every sub-agent of these roles that is at work, each with the role it works for; the quiet ones are not. */
function atWork(roles) {
  return roles.flatMap((r) => busySubs(r.subAgents).map((a) => ({ r, a })));
}

function nodeState(id) {
  const kindOf = { cto: 'cto', architect: 'architect', tl: 'tl' };
  if (kindOf[id]) {
    const r = data.roles.find((x) => x.seat === id);
    if (!r) {
      return { cls: '', sub: '' };
    }
    const sub = nodeWords(r);
    const whole = (readingShort(r) ? readingShort(r) + ' \u00b7 ' : '') + activityWord(r);
    return { cls: ACTIVITY_CLASS[r.activity] || '', sub, full: sub === whole ? '' : whole, role: r };
  }
  if (id === 'workers' || id === 'reviewers') {
    const kind = id === 'workers' ? 'worker' : 'reviewer';
    const at = atWork(data.roles.filter((r) => r.kind === 'tl')).filter((x) => x.a.kind === kind);
    const quiet = data.roles.filter((r) => r.kind === 'tl').flatMap((r) => r.subAgents).filter((a) => a.kind === kind).length - at.length;
    const live = at.map((x) => x.a);
    const open = at.length === 1 ? () => openAgent(at[0].r, at[0].a) : at.length ? () => openSubAgents(at[0].r) : undefined;
    return { cls: live.length ? 'working' : '', sub: live.length ? live.length + ' running' + inferredCount(live, live.length) : quiet ? quiet + ' quiet' : 'none running', live, open };
  }
  const c = needsCounts(data);
  return { cls: c.decisions ? 'handed' : '', sub: c.noList ? countOf(c.other, 'question') : c.decisions ? countOf(c.decisions, c.word) : '' };
}

/**
 * A role's line under its name on the map. Where a count in it rests on a title, the words are cut short so that the
 * mark stays inside the node, and the reading gives way when both do not fit.
 */
function nodeWords(r) {
  const reading = readingShort(r).replace(/ tokens$/, '');
  if (!/inferred\)/.test(activityWord(r))) {
    return (readingShort(r) ? readingShort(r) + ' \u00b7 ' : '') + activityWord(r);
  }
  const at = busySubs(r.subAgents);
  const n = r.subAgentsAtWork ?? at.length;
  const short = n + (n === 1 ? ' sub' : ' subs') + inferredCount(at, at.length);
  const both = reading ? reading + ' \u00b7 ' + short : short;
  return both.length <= 24 ? both : short;
}

function curve(a, b, offset) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const ux = dx / len;
  const uy = dy / len;
  // Start and end just outside the boxes, so an arrowhead touches its box rather than hiding under it.
  const pad = Math.min(Math.abs(ux) > 1e-6 ? NW / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? NH / 2 / Math.abs(uy) : Infinity) + 3;
  const p1 = { x: a.x + ux * pad, y: a.y + uy * pad };
  const p2 = { x: b.x - ux * pad, y: b.y - uy * pad };
  const c = { x: (p1.x + p2.x) / 2 + nx * offset, y: (p1.y + p2.y) / 2 + ny * offset };
  const mid = { x: 0.25 * p1.x + 0.5 * c.x + 0.25 * p2.x, y: 0.25 * p1.y + 0.5 * c.y + 0.25 * p2.y };
  return { d: 'M' + p1.x.toFixed(1) + ' ' + p1.y.toFixed(1) + ' Q' + c.x.toFixed(1) + ' ' + c.y.toFixed(1) + ' ' + p2.x.toFixed(1) + ' ' + p2.y.toFixed(1), mid };
}

function markerFor(kind) {
  return kind === 'Review' ? 'm-ok' : kind === 'Decision' || kind === 'Accepted' ? 'm-warn' : kind === 'Merged' ? 'm-merge' : 'm-acc';
}

function map(page) {
  const events = data.activity.slice().reverse(); // newest first
  const numbered = events.map((e, i) => Object.assign({ n: i + 1 }, e));
  if (ui.pair && !numbered.some((e) => e.from + '>' + e.to === ui.pair)) {
    ui.pair = null;
  }
  const drawn = numbered.filter((e) => e.from !== e.to);
  const sel = numbered.find((e) => e.id === ui.sel);

  page.appendChild(h('div', { class: 'row' },
    h('h1', { class: 'grow' }, 'Activity map'),
    h('span', { class: 'muted small' }, 'From the commits on ' + data.project.branch + ' and the board records, the last ' + hoursText() + '. One line per direction: \u00d7N on a line is how many moves it carries, a plain number is that move in the list.')));
  if (data.activityNote) {
    page.appendChild(h('p', { class: 'note' }, data.activityNote));
  }

  const svg = s('svg', { class: 'map', viewBox: '0 0 880 400', role: 'img', 'aria-label': 'The organisation and its recent moves' });
  const defs = s('defs', {});
  for (const [id, color] of [['m-acc', 'var(--acc)'], ['m-ok', 'var(--ok)'], ['m-warn', 'var(--warn)'], ['m-merge', '#b48ead']]) {
    defs.appendChild(s('marker', { id, viewBox: '0 0 10 10', refX: '8', refY: '5', markerWidth: '9', markerHeight: '9', markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' },
      s('path', { d: 'M0 0 L10 5 L0 10 z', style: { fill: color } })));
  }
  svg.appendChild(defs);
  for (const [a, b] of [['ceo', 'cto'], ['cto', 'architect'], ['cto', 'tl'], ['tl', 'workers'], ['tl', 'reviewers']]) {
    svg.appendChild(s('line', { class: 'tree', x1: NODE[a].x, y1: NODE[a].y, x2: NODE[b].x, y2: NODE[b].y }));
  }
  // Edges: one line per direction between two nodes, however many moves went that way, so a busy day stays
  // readable. The badge counts the moves; a click on it lists them. The newest move gives the line its colour.
  const groups = new Map();
  for (const e of drawn) {
    if (!NODE[e.from] || !NODE[e.to]) {
      continue;
    }
    const k = e.from + '>' + e.to;
    if (!groups.has(k)) {
      groups.set(k, []);
    }
    groups.get(k).push(e);
  }
  const edgeLayer = s('g', {});
  const numLayer = s('g', {});
  for (const [k, list] of groups) {
    const e = list[0];
    const a = NODE[e.from];
    const b = NODE[e.to];
    const back = groups.has(e.to + '>' + e.from);
    // The curve bends to the left of its own direction, so the two directions of a pair part by themselves.
    const offset = back ? 36 : 6;
    const c = curve(a, b, offset);
    const has = sel && list.some((x) => x.id === sel.id);
    const on = has || ui.pair === k;
    const cls = 'edge k-' + e.kind + (on ? ' sel' : sel || ui.pair ? ' dim' : '');
    const tip = list.length === 1 ? '#' + e.n + ' ' + e.kind + ': ' + e.what
      : list.length + ' moves, ' + nodeName(e.from) + ' \u2192 ' + nodeName(e.to) + ':\n' + list.slice(0, 8).map((x) => '#' + x.n + ' ' + x.kind + ': ' + x.what).join('\n') + (list.length > 8 ? '\n...' : '');
    const pick = list.length === 1 ? () => select(e.id) : () => pickPair(k);
    const path = s('path', { class: cls, d: c.d, 'marker-end': 'url(#' + markerFor(e.kind) + ')', onclick: pick, style: { 'stroke-width': String(Math.min(1.6 + (list.length - 1) * 0.35, 4)) } });
    path.appendChild(s('title', {}, tip));
    edgeLayer.appendChild(path);
    const label = list.length === 1 ? String(e.n) : '\u00d7' + list.length;
    const g = s('g', { class: 'num k-' + e.kind + (list.length > 1 ? ' many' : '') + (on ? ' sel' : ''), onclick: pick, transform: 'translate(' + c.mid.x.toFixed(1) + ' ' + c.mid.y.toFixed(1) + ')' },
      list.length > 1 ? s('rect', { x: -13, y: -8, width: 26, height: 16, rx: 8 }) : s('circle', { r: '8' }), s('text', {}, label));
    g.appendChild(s('title', {}, tip));
    numLayer.appendChild(g);
  }
  svg.appendChild(edgeLayer);
  for (const [id, p] of Object.entries(NODE)) {
    const st = nodeState(id);
    const hover = st.live && st.live.length ? st.live.map((a) => a.title).join('\n') : st.role ? [st.full, st.role.status].filter(Boolean).join('\n') : '';
    const g = s('g', { class: 'node ' + st.cls + (sel && (sel.from === id || sel.to === id) ? ' sel' : ''), transform: 'translate(' + (p.x - NW / 2) + ' ' + (p.y - NH / 2) + ')', style: { cursor: st.role || st.open ? 'pointer' : 'default' },
      ...(st.role ? pressable(() => openTab('role:' + id), 'Open the ' + p.label + ' tab') : id === 'ceo' ? pressable(() => openTab('ceo'), 'Open the CEO page')
        : st.open ? pressable(st.open, st.live.length === 1 ? 'Open the page of the ' + kindSaid(st.live[0]) + ': ' + st.live[0].title : 'Show the ' + p.label.toLowerCase() + ' at work') : {}) },
    s('rect', { width: NW, height: NH, rx: '7' }),
    s('text', { x: NW / 2, y: st.sub ? 16 : 24 }, p.label),
    st.sub ? s('text', { class: 'sub', x: NW / 2, y: 31 }, st.sub) : null);
    if (hover) {
      g.appendChild(s('title', {}, hover));
    }
    svg.appendChild(g);
  }
  svg.appendChild(numLayer);

  const cols = h('div', { class: 'cols' });
  const left = h('div', {}, svg,
    h('div', { class: 'legend' },
      h('span', {}, h('span', { class: 'swatch', style: { background: 'var(--acc)' } }), 'brief, plan, consult, docs'),
      h('span', {}, h('span', { class: 'swatch', style: { background: 'var(--ok)' } }), 'review'),
      h('span', {}, h('span', { class: 'swatch', style: { background: 'var(--warn)' } }), 'decision, acceptance'),
      h('span', {}, h('span', { class: 'swatch', style: { background: '#b48ead' } }), 'merge')));
  const shownEvents = ui.pair ? numbered.filter((e) => e.from + '>' + e.to === ui.pair) : numbered;
  const head = ui.pair
    ? h('h3', { class: 'row' }, h('span', { class: 'grow' }, shownEvents.length + ' moves, ' + nodeName(ui.pair.split('>')[0]) + ' \u2192 ' + nodeName(ui.pair.split('>')[1]) + ', newest first'),
      btn('Show all moves', () => pickPair(ui.pair), 'mini'))
    : h('h3', {}, events.length ? events.length + ' moves in the last ' + hoursText() + ', newest first' : 'No moves in the last ' + hoursText());
  const list = h('div', { class: 'events' }, head);
  for (const e of shownEvents.slice(0, 60)) {
    const verdict = e.verdict && !e.what.includes(e.verdict) ? ' (' + e.verdict + ')' : '';
    const who = nodeName(e.from) + (e.from === e.to ? '' : ' \u2192 ' + nodeName(e.to));
    list.appendChild(h('div', { class: 'ev' + (sel && sel.id === e.id ? ' sel' : ''), onclick: () => select(e.id), tabindex: '0', onkeydown: (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); select(e.id); } } },
      h('span', { class: 'n' }, String(e.n)),
      h('span', { class: 'k' }, e.kind),
      h('span', { class: 'muted ellipsis', title: who }, who),
      h('span', { class: 'ellipsis', title: e.what + verdict }, e.what + verdict),
      h('span', { class: 't', title: 'commit ' + e.commit }, clock(e.at) + ' \u00b7 ' + e.commit.slice(0, 7))));
  }
  left.appendChild(list);
  cols.appendChild(left);
  cols.appendChild(detail(sel));
  page.appendChild(cols);
}

function nodeName(id) {
  return (NODE[id] && NODE[id].label) || id;
}

function select(id) {
  ui.sel = ui.sel === id ? null : id;
  save();
  if (ui.sel && !explanations[id]) {
    post({ type: 'explain', eventId: id });
  }
  render();
}

function detail(e) {
  const box = h('div', { class: 'detail' });
  if (!e) {
    box.appendChild(h('p', { class: 'muted' }, data.activity.length ? 'Choose a move on the map or in the list to read it.' : 'No move in the last ' + hoursText() + ', so there is nothing to read yet.'));
    box.appendChild(h('p', { class: 'muted small' }, 'The map reads git: who moved what from the commit\'s files (a review record is the reviewers\' move to the Team Lead, a merge the Team Lead\'s to the CTO, and so on). A role\'s move inside its own records is listed, not drawn.'));
    return box;
  }
  const x = explanations[e.id];
  box.appendChild(h('div', { class: 'row' }, h('b', { class: 'grow' }, '#' + e.n + ' ' + e.kind), h('span', { class: 'muted small' }, clock(e.at))));
  box.appendChild(h('div', { class: 'muted small' }, nodeName(e.from) + (e.from === e.to ? '' : ' \u2192 ' + nodeName(e.to))));
  box.appendChild(h('p', {}, e.what));
  if (e.verdict) {
    box.appendChild(h('p', {}, 'Verdict: ', h('b', {}, e.verdict)));
  }
  if (!x) {
    box.appendChild(h('p', { class: 'muted small' }, data.trusted ? 'Reading the record...' : 'Trust the folder to read the record behind it.'));
  } else {
    box.appendChild(h('h3', {}, 'From the record'));
    for (const l of x.long) {
      box.appendChild(h('p', { class: 'small wrap' }, l));
    }
    if (x.from.length) {
      box.appendChild(h('div', { class: 'note' }, 'Read from ' + x.from.join('; ') + '.'));
    }
    if (x.summary) {
      box.appendChild(h('h3', {}, 'A model\'s summary ', h('span', { class: 'tag exp' }, 'experimental')));
      box.appendChild(h('p', { class: 'small wrap' }, x.summary.text));
      box.appendChild(h('div', { class: 'note' }, 'Written by your Claude Code from the text above at ' + clock(x.summary.at) + '; check it against the record.'));
    }
  }
  const btns = h('div', { class: 'btns' });
  for (const f of e.files.slice(0, 4)) {
    btns.appendChild(srcLink({ file: f }, f.split('/').slice(-2).join('/')));
  }
  if (data.settings.modelSummaries && x && !x.summary) {
    btns.appendChild(btn('Summarise with Claude Code', () => post({ type: 'summarize', eventId: e.id }), 'mini', 'Experimental. Asks first, with the budget.'));
  }
  box.appendChild(btns);
  if (e.files.length > 4) {
    box.appendChild(h('div', { class: 'note' }, (e.files.length - 4) + ' more files in the commit'));
  }
  return box;
}

// ---------------------------------------------------------------------------------------------------------------
// Timeline

// The Timeline as the queue, top to bottom: in progress, next, the CTO's plan checked against the board, the CTO's
// forecast, then the five days where a record dates something. Every row links to the line it was read from.
const WORD_CLASS = {
  merged: 'st-ok', done: 'st-ok', folded: 'st-ok', 'part merged': 'st-run', 'in review': 'st-run', built: 'st-run',
  'being built': 'st-run', 'fix round': 'st-warn', signed: 'st-run', accepted: 'st-run', 'not yet opened': '', 'state not read': 'st-bad',
};

const FINISHED_WORDS = ['merged', 'done', 'folded'];

/** "16 merged, 1 folded, 1 done": the finished lanes counted by word, in the order the words first come. */
function finishedCounts(lanes) {
  const n = {};
  for (const l of lanes) {
    n[l.word] = (n[l.word] || 0) + 1;
  }
  return FINISHED_WORDS.filter((w) => n[w]).map((w) => n[w] + ' ' + w).join(', ');
}

function laneLine(l, brief) {
  return h('li', { class: 'q-row q-lane' },
    h('span', { class: 'strong' }, 'Lane ' + l.name), brief ? h('span', { class: 'muted small' }, ' (' + shortId(brief) + ')') : null, ' ',
    l.undeclared ? h('span', { class: 'tag q-undeclared', title: 'A state line is labelled with this lane, but the lane file\'s list of lanes does not name it' }, 'not in the lane list') : null, l.undeclared ? ' ' : null,
    h('span', { class: 'stage ' + (WORD_CLASS[l.word] || ''), title: l.word === 'state not read' ? 'No state word fits the lane\'s latest line; the panel does not guess' : 'Read from the lane\'s latest state line' }, l.word), ' ',
    l.merged ? h('span', { class: 'muted small' }, 'merge recorded ', srcLink(l.merged.src, l.merged.at ? 'on its line of ' + l.merged.at : 'on an earlier line'), '; latest: ') : null,
    h('span', { class: 'small ellipsis q-said', title: l.said }, l.said), ' ',
    l.at ? h('span', { class: 'mono muted small' }, '\u00b7 line of ' + l.at + ' ') : null,
    srcLink(l.src));
}

function timeline(page) {
  const t = data.timeline;
  const q = t.queue;
  page.appendChild(h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Timeline'), h('span', { class: 'muted small' }, 'The queue, from the board\'s records' + (t.order || t.source === 'roadmap' ? ' and the CTO\'s roadmap plan' : ''))));
  if (q) {
    // 1. In progress: the backlog's In flight list, each brief's lanes in its lane file's order.
    page.appendChild(h('h3', {}, 'In progress'));
    page.appendChild(h('p', { class: 'note' }, q.inFlightSrc ? h('span', {}, 'The backlog\'s In flight list decides what is in flight ', srcLink(q.inFlightSrc), '. ') : null,
      'Each lane\'s state is one word read from its latest state line, with the date that line carries.'));
    if (!q.inProgress.length) {
      page.appendChild(h('p', { class: 'muted q-empty' }, 'No brief is in flight.'));
    }
    for (const b of q.inProgress) {
      // What moves first, in the lane file's order; the finished lanes folded into one line below them.
      const moving = b.lanes.filter((l) => !FINISHED_WORDS.includes(l.word));
      const finished = b.lanes.filter((l) => FINISHED_WORDS.includes(l.word));
      const counts = b.lanes.length ? moving.length + ' open, ' + finished.length + ' finished' : '';
      const box = h('div', { class: 'q-brief' }, h('div', { class: 'q-row' }, h('span', { class: 'strong' }, b.id), ' ', h('span', {}, b.title), ' ',
        counts ? h('span', { class: 'muted small q-counts' }, '(' + counts + ') ') : null, srcLink(b.src)));
      if (b.noLanes) {
        box.appendChild(h('p', { class: 'note' }, b.noLanes));
      }
      if (moving.length) {
        box.appendChild(h('ol', { class: 'plain small q-lanes q-moving' }, moving.map((l) => laneLine(l))));
      }
      if (finished.length) {
        ui.qOpen = ui.qOpen || {};
        const fold = h('details', { class: 'q-finished', open: !!ui.qOpen[b.id], ontoggle: (e) => { ui.qOpen[b.id] = e.target.open; save(); } },
          h('summary', { class: 'small' }, 'Finished: ' + finishedCounts(finished)),
          h('ol', { class: 'plain small q-lanes' }, finished.map((l) => laneLine(l))));
        box.appendChild(fold);
      }
      page.appendChild(box);
    }
    // 2. Next: the backlog's open rows in rank order.
    page.appendChild(h('h3', {}, 'Next'));
    page.appendChild(h('p', { class: 'note' }, 'The backlog\'s ranked table, in rank order, the first ' + q.next.length + ' not in progress. A condition is the row\'s own words, quoted.'));
    if (!q.next.length) {
      page.appendChild(h('p', { class: 'muted q-empty' }, 'No open ranked row.'));
    } else {
      page.appendChild(h('ol', { class: 'plain small q-next' }, q.next.map((n) => h('li', { class: 'q-row' },
        h('span', { class: 'strong' }, (n.num ? 'item ' + n.num : '') + (n.level ? ' \u00b7 ' + n.level : '') + (n.size ? ' \u00b7 ' + n.size : '')), ' ',
        h('span', {}, n.title), ' ',
        n.after ? h('span', { class: 'muted' }, '\u00b7 the row says: \u201c' + n.after + '\u201d ') : null,
        srcLink(n.src)))));
    }
    if (q.nextNote) {
      page.appendChild(h('p', { class: 'note' }, q.nextNote));
    }
  }
  // 3. The CTO's plan, in hours of running work: its steps in order, each checked against the board by name.
  if (t.order && t.order.steps.length) {
    const hrs = (n) => (n === undefined ? '' : String(Math.round(n * 10) / 10));
    page.appendChild(h('h3', {}, 'The CTO\'s plan'));
    page.appendChild(h('p', { class: 'note q-age' }, t.order.unitLabel + ', from ', srcLink({ file: t.order.file }), q && q.planAge ? ', ' + q.planAge : t.order.asOf ? ' as of ' + t.order.asOf : '', '. No step has a date: the plan gives none.'));
    if (q && q.planBehind) {
      page.appendChild(h('p', { class: 'note q-behind' }, q.planBehind.text, ' ', srcLink(q.planBehind.src)));
    }
    page.appendChild(h('ol', { class: 'plain small plan-order' }, t.order.steps.map((st) =>
      h('li', { class: 'q-row' + (st.milestone ? ' milestone' : '') },
        h('span', { class: 'mono muted' }, st.milestone ? (st.at !== undefined ? 'at ' + hrs(st.at) : '') : st.from !== undefined ? hrs(st.from) + (st.to !== undefined ? ' to ' + hrs(st.to) : '') : ''),
        ' ', h('span', { class: 'swatch bar ' + st.kind + (st.milestone ? ' milestone' : ''), style: { margin: '0 4px' } }),
        h('span', { class: st.key ? 'strong' : '' }, st.label), ' ',
        h('span', { class: 'muted' }, st.who + (st.text ? ' \u00b7 ' + st.text : '')), ' ',
        st.board ? h('span', { class: 'q-match', title: 'Inferred: matched by ' + st.board.how },
          st.board.done ? h('span', { class: 'stage st-ok' }, 'done per the board') : h('span', { class: 'muted' }, 'on the board: ' + st.board.word),
          ' ', h('span', { class: 'muted' }, '(matched by name, inferred: '), srcLink(st.board.src, st.board.what), h('span', { class: 'muted' }, ') ')) : null,
        srcLink(st.src)))));
    if (q && q.notInPlan.length) {
      page.appendChild(h('h4', {}, 'In progress, not in the plan'));
      page.appendChild(h('ol', { class: 'plain small q-notinplan' }, q.notInPlan.map((l) => laneLine(l, l.brief))));
    }
  }
  // 4. Forecast: the CTO's own numbers, as written, with their age.
  if (q) {
    page.appendChild(h('h3', {}, 'Forecast'));
    page.appendChild(h('p', { class: 'note' }, q.forecastNote || ''));
    if (q.forecast.length) {
      page.appendChild(h('ul', { class: 'plain small q-forecast' }, q.forecast.map((f) => h('li', { class: 'q-row' },
        h('span', { class: 'strong' }, f.label + ': '), h('span', {}, f.text), ' ',
        f.asOf || f.age ? h('span', { class: 'muted' }, '\u00b7 ' + [f.asOf, f.age].filter(Boolean).join(', ') + ' ') : null,
        srcLink(f.src)))));
    }
  }
  // 5. The next five days, drawn only when a record dates something in them.
  const nDays = t.days.length === 5 ? 'five' : String(t.days.length);
  page.appendChild(h('h3', {}, 'The next ' + nDays + ' days'));
  if (t.note) {
    page.appendChild(h('p', { class: 'note' }, t.note, t.source === 'board' && !t.order ? h('span', {}, ' ', h('button', { class: 'link', onclick: () => post({ type: 'openSettings', key: 'atrio.roadmapFile' }) }, 'Set a plan file')) : null));
  }
  if (!t.rows.length) {
    page.appendChild(h('p', { class: 'muted tl-empty' }, 'No record dates anything in the next ' + nDays + ' days, so no days are drawn.'));
    return;
  }
  if (t.daysNote) {
    page.appendChild(h('p', { class: 'note' }, t.daysNote));
  }
  const grid = h('div', { class: 'tl', style: { 'grid-template-columns': 'minmax(180px, 2fr) repeat(' + t.days.length + ', minmax(70px, 1fr))' } });
  grid.appendChild(h('div', { class: 'hd' }, 'Work'));
  t.days.forEach((d, i) => grid.appendChild(h('div', { class: 'hd' + (i === 0 ? ' today' : '') }, d + (i === 0 ? ' (today)' : ''))));
  for (const r of t.rows) {
    grid.appendChild(h('div', { class: 'lbl', title: r.label, ...(r.src ? pressable(() => post({ type: 'open', src: r.src }), 'Open ' + r.label) : {}) },
      h('div', { class: 'ellipsis' }, r.label), h('div', { class: 'muted small ellipsis' }, r.who)));
    const row = h('div', { class: 'cell', style: { 'grid-column': '2 / -1', display: 'grid', 'grid-template-columns': 'repeat(' + t.days.length + ', 1fr)' } });
    row.appendChild(h('div', { class: 'bar ' + r.kind + (r.milestone ? ' milestone' : ''), title: r.label + (r.text ? ' \u00b7 ' + r.text : ''), style: { 'grid-column': (r.start + 1) + ' / ' + (r.end + 2) }, onclick: () => r.src && post({ type: 'open', src: r.src }) }, r.text || ''));
    grid.appendChild(row);
  }
  page.appendChild(grid);
  page.appendChild(h('div', { class: 'legend' },
    h('span', {}, h('span', { class: 'swatch bar run', style: { margin: 0 } }), 'running'),
    h('span', {}, h('span', { class: 'swatch', style: { border: '1.5px dashed var(--acc)' } }), 'planned'),
    h('span', {}, h('span', { class: 'swatch', style: { background: 'var(--warn)' } }), 'waits on you'),
    h('span', {}, h('span', { class: 'swatch', style: { background: '#b48ead' } }), 'merge'),
    h('span', {}, h('span', { class: 'swatch', style: { background: 'rgba(128,128,128,.35)' } }), 'done')));
}

// ---------------------------------------------------------------------------------------------------------------
// The page of one sub-agent, live or ended

const AGENT_GONE = {
  untrusted: 'This folder is not trusted, so no transcript is read. Trust the folder to see what this sub-agent does.',
  off: 'Reading transcripts is off (atrio.readTranscripts), so nothing is known of this sub-agent.',
  noTranscript: 'The transcript of the role it works for is not on this machine.',
  unknown: 'No longer listed.',
};

const OUTCOMES = { passed: 'passed', failed: 'failed', unknown: 'outcome not on record', running: 'no result yet', refused: 'stopped before it ran' };

function agentPage(page, tab) {
  const p = agentPages[tab];
  if (!p) {
    page.appendChild(h('p', { class: 'muted' }, 'Reading its transcript...'));
    return;
  }
  const r = findRole(data, p.seat) || { seat: p.seat };
  const toRole = p.role ? h('button', { class: 'link', 'data-key': 'agent-role', onclick: () => openTab('role:' + p.seat) }, p.role) : null;
  const a = p.agent;
  if (p.state !== 'ok' || !a) {
    page.appendChild(h('h1', {}, 'Sub-agent'));
    page.appendChild(h('p', { class: 'note agent-none' }, AGENT_GONE[p.state] || AGENT_GONE.unknown));
    if (toRole && r.label) {
      page.appendChild(h('p', {}, 'Its role: ', toRole));
    }
    return;
  }
  const act = p.activity;
  const over = !!p.ended;
  const phase = over ? undefined : a.phase || (act && act.phase);
  const lastWrite = (act && act.lastWrite) || a.lastWrite;
  const started = a.startedAt || (act && !act.partial && act.firstAt);
  const until = over ? p.ended.at : p.now;
  // With no end on record there is no span to claim: only when it was last written.
  const unrecorded = over && p.ended.how === 'unrecorded';
  const span = started && until && !unrecorded ? spanText(until - started) : null;
  const mark = (why) => (why.length ? h('span', { class: 'tag src', title: 'Inferred: ' + why.join('; ') }, 'inferred') : null);

  // Who, and its state beside the title: one mark covers all that is inferred on the line.
  const why = a.kindFrom ? ['the kind from its title, as its agent type says nothing'] : [];
  let state;
  if (over) {
    const how = p.ended.how === 'unrecorded'
      ? ['No longer listed; no end on record', 'Nothing in the records says that it ended, or how.']
      : HOW_WORDS[p.ended.how] || [p.ended.how, ''];
    state = h('span', { class: 'agent-phase how-' + p.ended.how, title: how[1] }, how[0].charAt(0).toUpperCase() + how[0].slice(1) + (p.ended.at && p.ended.how !== 'unrecorded' ? ' at ' + clock(p.ended.at) : ''));
  } else if (phase === 'quiet') {
    state = h('span', { class: 'agent-phase quiet' }, 'Quiet' + (lastWrite ? ' ' + spanText(p.now - lastWrite) : ''));
  } else {
    if (phase) {
      why.push('the phase from its recent tool calls');
    }
    state = h('span', { class: 'agent-phase' }, phase ? PHASE_WORDS[phase] : 'Phase not known');
  }
  page.appendChild(h('div', { class: 'agent-head' },
    h('h1', { class: 'agent-title' }, h('span', { class: 'tag ' + a.kind, title: a.kindFrom ? KIND_FROM : undefined }, a.kind), ' ', a.title),
    h('div', { class: 'agent-state' }, state, mark(why))));
  const latest = (act && act.latest) || (a.step ? { at: a.step.at, text: stepText(a.step) } : null);
  page.appendChild(h('p', { class: 'agent-latest wrap' },
    span ? (over ? 'ran for ' : 'running for ') + span : null,
    latest ? [span ? ' \u00b7 ' : null, h('span', { class: 'muted' }, 'Latest step: '), stepSaid(latest, over), latest.at ? h('span', { class: 'muted' }, ' \u00b7 ' + ago(latest.at, p.now)) : null] : null));
  if (phase === 'quiet') {
    page.appendChild(h('p', { class: 'note' }, 'Nothing has been written to its transcript' + (lastWrite ? ' since ' + clock(lastWrite) : ' for ten minutes or more') + '. It may be in a long test run, or its window may have closed.'));
  }
  const from = [];
  if (a.lane) {
    from.push('the lane ' + (LANE_FROM[a.laneFrom] || 'inferred').replace(/^inferred:? ?/, ''));
  }
  if (a.brief) {
    from.push('the brief ' + (BRIEF_FROM[a.briefFrom] || 'inferred').replace(/^inferred:? ?/, ''));
  }
  page.appendChild(h('p', { class: 'agent-who' },
    toRole ? ['Works for the ', toRole] : null,
    a.lane ? [' \u00b7 ', h('span', { title: LANE_FROM[a.laneFrom] || 'inferred' }, 'lane ' + a.lane)] : null,
    a.brief ? [' \u00b7 ', h('span', { title: BRIEF_FROM[a.briefFrom] || 'inferred' }, 'brief ', h('span', { class: 'mono' }, a.brief))] : null,
    mark(from),
    a.boardKey ? [' \u00b7 ', h('button', { class: 'link', 'data-key': 'agent-board', onclick: () => post({ type: 'openTab', tab: 'board', focus: a.boardKey }) }, a.lane ? 'Lane ' + a.lane + ' on the Board' : 'On the Board')] : null,
    a.background ? h('span', { class: 'muted' }, ' \u00b7 in the background') : null));
  if (p.requests && p.requests.length) {
    for (const [reviews, said] of [[false, 'Works on '], [true, 'Reviews work on ']]) {
      const some = p.requests.filter((q) => !!q.reviews === reviews);
      if (some.length) {
        page.appendChild(h('p', { class: 'agent-requests' }, said, some.map((q, i) => [i ? ', ' : null,
          h('button', { class: 'link', 'data-key': 'agent-request-' + q.number, onclick: () => openTab('request:' + q.number) }, 'request ' + q.number),
          q.inferred ? h('span', { class: 'tag src', title: 'Inferred: its lane is read from its title or the Board; no state line names its id' }, 'inferred') : null])));
      }
    }
  }

  // Its last steps on the left, the newest first; its numbers and files on the right. In one column, in that order.
  const left = h('section', { class: 'agent-main', 'aria-label': 'Its last steps' });
  const right = h('section', { class: 'agent-side', 'aria-label': 'Its numbers and files' });
  page.appendChild(h('div', { class: 'agent-cols' }, left, right));
  if (!act) {
    left.appendChild(h('p', { class: 'note agent-none' }, 'Its own transcript is not on this machine, so there is no record here of what it did.'));
  } else {
    left.appendChild(h('h3', {}, 'Last steps, newest first'));
    if (!act.recent.length) {
      left.appendChild(h('p', { class: 'note' }, 'No step in its transcript yet.'));
    } else {
      left.appendChild(h('ol', { class: 'plain small agent-steps' }, act.recent.slice().reverse().map((st) => h('li', {},
        h('span', { class: 'muted when' }, st.at ? clock(st.at) : ''),
        h('span', { class: 'wrap' }, stepSaid(st, over))))));
    }
  }

  const tile = (label, value, attrs) => h('div', Object.assign({ class: 'tile' }, attrs), h('span', { class: 'k' }, label), h('span', { class: 'v' }, value));
  const written = lastWrite ? 'Last written ' + clock(lastWrite) + ' (' + ago(lastWrite, p.now) + ')' : '';
  const tiles = unrecorded ? [] : [tile(over ? 'Ran for' : 'Running for', span || 'not on record', { title: [started ? 'Since ' + clock(started) : '', written].filter(Boolean).join('. ') || undefined })];
  if ((phase === 'quiet' || unrecorded) && lastWrite) {
    tiles.push(tile('Last written', clock(lastWrite)));
  }
  if (act) {
    const last = act.tests.last;
    tiles.push(tile('Steps', grouped(act.steps)));
    tiles.push(tile('Files changed', String(act.filesTotal)));
    tiles.push(tile('Test runs', [String(act.tests.runs), last
      ? h('span', { class: 'sub ' + (last.outcome === 'failed' ? 'bad' : '') }, last.outcome === 'running' && !over ? 'one running' : 'last ' + outcomeSaid(last.outcome, over))
      : null, last && last.passed !== undefined ? h('span', { class: 'sub' }, testCounts(last)) : null]));
    tiles.push(tile('Commits', [String(act.commits.made), act.commits.unsure ? h('span', { class: 'sub' }, '+' + act.commits.unsure + ' not on record') : null]));
    tiles.push(tile('Errors', String(act.errors), { title: 'Tool results marked as errors' }));
  }
  right.appendChild(h('h3', {}, act && act.partial ? 'Numbers, in the part read' : 'Numbers'));
  right.appendChild(h('div', { class: 'agent-numbers' }, tiles));
  const c = a.context;
  right.appendChild(h('div', { class: 'small agent-context' }, h('span', { class: 'muted' }, 'Context held: '), c && !c.cap
    // With no cap the tokens stand alone; why there is none is on hover.
    ? h('span', { title: c.capSrc ? 'No cap is declared: no autoCompactWindow in ' + c.capSrc.file : p.sibling ? 'Its definition in its own repository was not read for a cap.' : 'No cap is declared: no definition .claude/agents/' + (a.agentType || '<type>') + '.md in the project.' }, grouped(c.tokens) + ' tokens')
    : contextPart(a, p.sibling)));
  if (a.model || a.agentType) {
    right.appendChild(h('div', { class: 'small muted agent-model' }, 'Model: ', a.model ? (a.modelFrom === 'meta' ? 'asked for ' + a.model : a.model) : 'not on record', a.agentType ? ' \u00b7 ' + a.agentType : null));
  }
  if (act && act.partial) {
    right.appendChild(h('p', { class: 'note' }, 'Its transcript is long and only the end of it was read: the counts and lists are of that part.'));
  }
  if (act) {
    right.appendChild(h('h3', {}, 'Files it changed'));
    if (!act.files.length) {
      right.appendChild(h('p', { class: 'note' }, 'None by its editing tools. A change made by a shell command is not counted.'));
    } else {
      right.appendChild(h('ul', { class: 'plain small agent-files' }, act.files.map((f) => h('li', {}, h('span', { class: 'mono' }, f.name), f.times > 1 ? h('span', { class: 'muted' }, ' ' + f.times + ' times') : null))));
      if (act.filesTotal > act.files.length) {
        right.appendChild(h('p', { class: 'note' }, 'and ' + (act.filesTotal - act.files.length) + ' more'));
      }
    }
  }

  if (a.transcript) {
    page.appendChild(h('p', { class: 'agent-foot' }, h('button', { class: 'link small', 'data-key': 'agent-transcript', title: 'Opens its own transcript, read-only', onclick: () => openSubTranscript(r, p) }, 'Open its transcript')));
  }
}

/** An ended sub-agent's call with no result will never have one. */
function outcomeSaid(o, over) {
  return OUTCOMES[over && o === 'running' ? 'unknown' : o];
}

/** "120 passed, 4 failed", from the runner's own summary. */
function testCounts(t) {
  return grouped(t.passed) + ' passed, ' + grouped(t.failed) + ' failed';
}

function stepSaid(st, over) {
  // While it is live and the record has no result, a test run or a commit is going on.
  const going = st.doing && st.outcome === 'running' && !over;
  return [going ? st.doing : st.text,
    st.outcome && !going ? [', ', st.count ? 'the last ' : null, h('span', { class: 'outcome ' + st.outcome }, outcomeSaid(st.outcome, over)), st.passed === undefined ? null : ' (' + testCounts(st) + ')'] : null,
    st.note ? h('span', { class: 'muted' }, ' \u00b7 ' + st.note) : null];
}

// ---------------------------------------------------------------------------------------------------------------
// A role's page

function rolePage(page, seat) {
  const r = findRole(data, seat);
  if (!r) {
    page.appendChild(h('p', { class: 'muted' }, 'The panel knows no role window called ' + seat + '.'));
    return;
  }
  if (r.sub) {
    leadPage(page, r);
    return;
  }
  page.appendChild(h('div', { class: 'row' },
    h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: activityWord(r) }),
    h('h1', { class: 'grow' }, r.label),
    pctSpan(r)));
  if (r.session) {
    page.appendChild(gaugeBar(r));
    const past = pastLine(r);
    if (past) {
      page.appendChild(past);
    }
  }
  page.appendChild(h('p', {}, h('span', { class: 'muted' }, activityWord(r) + ' \u00b7 '), r.status || '', ' ', srcLink(r.statusSrc, 'source')));
  if (r.gaugeNote) {
    page.appendChild(h('p', { class: 'note gauge-note' }, 'Gauge: ' + r.gaugeNote + '.'));
  }
  // Its sub-agents at the top of the page while any runs; otherwise in the side column, with those ended today.
  const subs = r.subAgents.length || r.kind === 'tl' || (r.endedToday || []).length ? subAgentSection(r, data.builtAt, store) : null;
  if (subs && r.subAgents.length) {
    page.appendChild(subs);
  }
  page.appendChild(compactSet(r, false));
  page.appendChild(h('div', { class: 'btns' },
    btn('Choose its terminal', () => post({ type: 'chooseWindow', seat: r.seat }), 'mini', 'Bind a VS Code terminal to this window for typed delivery')));

  const steps = data.steps.filter((x) => x.seat === r.seat);
  if (steps.length) {
    page.appendChild(h('h3', {}, 'Your steps for this window'));
    page.appendChild(h('ul', { class: 'plain small steps' }, steps.map(stepLine)));
  }

  const cols = h('div', { class: 'cols' });
  const left = h('div', {});
  left.appendChild(h('h3', {}, 'Recent conversation'));
  if (r.transcriptNote) {
    left.appendChild(h('p', { class: 'note' }, r.transcriptNote));
  }
  if (!r.messages.length && !r.transcriptNote) {
    left.appendChild(h('p', { class: 'note' }, data.settings.readTranscripts ? 'No transcript is on file for this window\'s session.' : 'Reading transcripts is off (atrio.readTranscripts).'));
  }
  const msgs = h('div', { class: 'msgs' });
  for (const m of r.messages) {
    msgs.appendChild(h('div', { class: 'msg ' + m.who }, h('div', { class: 'who' }, (m.who === 'user' ? 'Typed into the window' : r.label) + (m.at ? ' \u00b7 ' + clock(m.at) : '')), h('div', { class: 'wrap' }, m.text)));
  }
  left.appendChild(msgs);
  cols.appendChild(left);

  const right = h('div', {});
  right.appendChild(h('h3', {}, 'Window'));
  right.appendChild(h('div', { class: 'kv' },
    h('span', { class: 'k' }, 'Session'), h('span', { class: 'mono' }, r.session || 'none on record'),
    h('span', { class: 'k' }, 'Generation'), h('span', {}, r.generation !== undefined ? String(r.generation) : '-'),
    h('span', { class: 'k' }, 'Compactions seen'), h('span', {}, String(r.compactions)),
    h('span', { class: 'k' }, 'Gauge read'), h('span', {}, r.readAt ? clock(r.readAt) + ' (' + ago(r.readAt, data.builtAt) + ')' : '-'),
    r.formText ? h('span', { class: 'k' }, 'Gauge') : null, r.formText ? h('span', { class: 'gauge-form' }, r.formText) : null,
    h('span', { class: 'k' }, r.form === 'v2.7' ? 'Lines' : 'Hand-over line'), h('span', { class: 'lines' }, r.lineText || (r.lineAt + '% (notice at ' + r.soonAt + '%)')),
    r.cycleWord ? h('span', { class: 'k' }, 'Cycle') : null, r.cycleWord ? h('span', {}, r.cycleWord) : null,
    r.windowSize ? h('span', { class: 'k' }, 'Window size') : null, r.windowSize ? h('span', {}, r.windowSize) : null,
    h('span', { class: 'k' }, 'Its hand-over'), h('span', { class: 'mono' }, '/' + r.oldtonew),
    r.model ? h('span', { class: 'k' }, 'Model') : null, r.model ? h('span', {}, r.model) : null));
  if (r.seatSrc) {
    right.appendChild(h('div', { class: 'note' }, 'Seat file: ', srcLink(r.seatSrc)));
  }
  if (r.form === 'v2.7') {
    right.appendChild(h('h3', {}, 'The cycle\'s last moves'));
    right.appendChild(cycleMoves(r));
  }
  if (subs && !r.subAgents.length) {
    right.appendChild(subs);
  }
  stateSection(right, r);
  cols.appendChild(right);
  page.appendChild(cols);
}

/** A role's state file, each item with a link to its line. */
function stateSection(right, r) {
  if (r.state) {
    right.appendChild(h('h3', {}, 'State file'));
    right.appendChild(h('div', { class: 'note' }, srcLink({ file: r.state.file })));
    if (r.state.lastEvent) {
      right.appendChild(h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Last event covered: '), r.state.lastEvent.text));
    }
    const list = (title, items) => {
      if (!items.length) {
        return;
      }
      right.appendChild(h('div', { class: 'small muted', style: { 'margin-top': '6px' } }, title));
      right.appendChild(h('ul', { class: 'plain small' }, items.map((it) => h('li', {}, h('span', { class: 'wrap' }, it.text.length > 360 ? it.text.slice(0, 360) + '...' : it.text), ' ', srcLink({ file: r.state.file, line: it.line }, 'line ' + it.line)))));
    };
    list('Work in flight', r.state.inFlight);
    list('Messages not yet handled', r.state.received);
    list('Open checklist', r.state.openChecklist);
  }
}

/**
 * A sub-project's Team Lead's page: what the records and its transcript show. No gauge, no hand-over steps, no
 * terminal to choose and no text to send; its messages are not kept.
 */
function leadPage(page, r) {
  page.appendChild(h('div', { class: 'row' },
    h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: activityWord(r) }),
    h('h1', { class: 'grow' }, r.label),
    pctSpan(r)));
  page.appendChild(h('p', {}, h('span', { class: 'muted' }, activityWord(r) + ' \u00b7 '), r.status || '', ' ', leadSource(r)));
  if (r.sub.doubt && r.sub.doubt !== r.status) {
    page.appendChild(h('p', { class: 'note' }, r.sub.doubt));
  }
  if (r.sub.windowFound) {
    const c = r.sub.context;
    page.appendChild(h('p', {}, leadWindow(r)));
    page.appendChild(h('p', { class: 'lead-context' }, c
      ? 'Context: ' + grouped(c.tokens) + ' tokens, by its own last message' + (c.at ? ' at ' + clock(c.at) : '') + '.'
      : 'Context: not known from its transcript.'));
  }
  // How the window was matched, or why there is none, unless a line above has said it already.
  const why = r.sub.doubt ? r.sub.why.replace(' ' + r.sub.doubt, '') : r.sub.why;
  if (why !== r.status) {
    page.appendChild(h('p', { class: 'note' }, why));
  }
  page.appendChild(h('p', { class: 'note' }, r.sub.windowFound ? LEAD_LIMIT : NO_STEPS + '.'));

  const cols = h('div', { class: 'cols' });
  const left = h('div', {});
  if (r.sub.windowFound) {
    left.appendChild(subAgentSection(r, data.builtAt, store));
    left.appendChild(h('p', { class: 'note' }, 'The panel keeps none of this window\'s messages, only its latest line.'));
  } else {
    left.appendChild(h('p', { class: 'note' }, 'With no window, no sub-agent and no context is shown.'));
  }
  cols.appendChild(left);

  const right = h('div', {});
  right.appendChild(h('h3', {}, 'Window'));
  right.appendChild(h('div', { class: 'kv' },
    h('span', { class: 'k' }, 'Session'), h('span', { class: 'mono' }, r.session || 'none found'),
    h('span', { class: 'k' }, 'Command'), h('span', { class: 'mono' }, r.sub.command || 'none named'),
    h('span', { class: 'k' }, 'Repository'), h('span', { class: 'mono' }, r.sub.repository || 'none named'),
    r.sub.windowFound ? h('span', { class: 'k' }, 'Compactions seen') : null, r.sub.windowFound ? h('span', {}, String(r.compactions)) : null,
    r.model ? h('span', { class: 'k' }, 'Model') : null, r.model ? h('span', {}, r.model) : null));
  right.appendChild(h('div', { class: 'note' }, 'Named on the board: ', srcLink(r.sub.rowSrc)));
  if (r.state) {
    stateSection(right, r);
    const st = r.state;
    if (!st.lastEvent && !st.inFlight.length && !st.received.length && !st.openChecklist.length) {
      right.appendChild(h('p', { class: 'note' }, 'The panel read nothing from it. It looks for a line that opens "Last event covered", and for open list items right under Work in flight, Messages received and Checklist.'));
    }
  } else if (r.sub.folder === 'found') {
    right.appendChild(h('p', { class: 'note' }, 'No state file at board/state/tl.md in its repository.'));
  }
  cols.appendChild(right);
  page.appendChild(cols);
}

/**
 * A v2.7 seat's last moves, from the gauge's event log, each with its time: "handed off 22:57 \u2192 compacting 22:58
 * \u2192 booting 23:02 \u2192 working 23:10". The log is on this machine, outside the project, so it is named, not linked.
 */
function cycleMoves(r) {
  const moves = r.moves || [];
  const box = h('div', { class: 'cycle-moves' });
  if (moves.length) {
    const line = h('p', { class: 'small moves' });
    moves.forEach((m, i) => {
      if (i) {
        line.appendChild(h('span', { class: 'muted', 'aria-hidden': 'true' }, ' \u2192 '));
      }
      line.appendChild(h('span', { class: 'move', title: 'Event: ' + m.event + (m.at ? ', ' + new Date(m.at).toLocaleString() : '') }, m.word + (m.at ? ' ' + clock(m.at) : '')));
    });
    box.appendChild(line);
  } else {
    box.appendChild(h('p', { class: 'note' }, 'No moves on record.'));
  }
  const from = r.movesSrc ? 'From the ' + r.movesSrc.file + ' (on this machine, outside the project).' : '';
  box.appendChild(h('div', { class: 'note' }, [from, r.movesNote || ''].filter(Boolean).join(' ')));
  return box;
}

// ---------------------------------------------------------------------------------------------------------------
// The page of one request

const REQUEST_STATE = { waiting: 'waiting', 'in work': 'in work', done: 'done', dropped: 'dropped', unreadable: 'its record cannot be read' };
const ASK_STATE = { open: '', unreadable: 'its record cannot be read', answered: 'answered', withdrawn: 'withdrawn', overtaken: 'overtaken by events' };

function workerLine(w) {
  const now = w.ended ? (HOW_WORDS[w.ended] || [w.ended])[0] : w.phase ? PHASE_WORDS[w.phase].toLowerCase() : '';
  if (!w.tab) {
    return h('div', { class: 'req-worker muted' }, 'worker ' + w.short + ', not listed now');
  }
  return h('div', { class: 'req-worker' },
    h('button', { class: 'link', 'data-key': 'req-' + w.tab, onclick: () => openTab(w.tab) }, w.kind + ': ' + w.title),
    w.inferred ? h('span', { class: 'tag src', title: 'Inferred: its lane is read from its title or the Board; no state line names its id' }, 'inferred') : null,
    now || w.step ? h('span', { class: 'muted' }, ' \u00b7 ' + [now, w.step].filter(Boolean).join(': ')) : null);
}

function requestPage(page, tab) {
  page.classList.add('request');
  const p = requestPages[tab];
  if (!p) {
    page.appendChild(h('p', { class: 'muted' }, 'Reading the records...'));
    return;
  }
  const g = data.glossary || [];
  const said = (text) => withLists(text, (x) => withTerms(x, g));
  const r = p.record;
  const state = r ? REQUEST_STATE[r.state] : p.row && p.row.stage;
  const title = (r && r.title) || (p.row && p.row.title);
  page.appendChild(h('div', { class: 'agent-head' },
    h('h1', {}, 'Request ' + p.number),
    state ? h('span', { class: 'stage st-' + stageClass(state) }, state) : null,
    r && r.asked ? h('span', { class: 'muted' }, 'asked on ' + dayText(r.asked)) : null,
    p.private && !(r && r.unopened) ? h('span', { class: 'tag' }, 'private') : null,
    p.row ? h('span', { class: 'muted' }, [p.row.level, p.row.size].filter(Boolean).join(', ')) : null));
  // A file that could not be opened may be private: its number and that alone.
  if (r && r.unopened) {
    return;
  }
  if (title) {
    page.appendChild(h('h2', { class: 'req-title' }, title));
  }
  if (r && r.problem) {
    page.appendChild(h('p', { class: 'note' }, r.problem, ' ', srcLink(r.src, 'the record')));
  }
  if (p.private) {
    page.appendChild(h('p', {}, 'Its words are private. ', srcLink(r.src, 'the record')));
    return;
  }
  if (!r) {
    page.appendChild(h('p', { class: 'note' }, p.row ? 'This request has no page of its own yet; this is what the backlog says.' : 'This request has no page of its own yet, and the backlog has no open row with its number.'));
  }
  const part = (name, body) => (body ? [h('h3', {}, name), body] : null);
  for (const note of p.notes || []) {
    page.appendChild(h('p', { class: 'note' }, note));
  }
  if (p.row && p.row.said) {
    append(page, [part('What the backlog says', h('div', { class: 'wrap' }, p.row.said))]);
  }
  if (r && r.state !== 'unreadable') {
    append(page, [
      part('What was asked', r.what ? h('blockquote', { class: 'wrap' }, r.what) : null),
      part('Why', r.why ? h('div', { class: 'wrap' }, said(r.why)) : null),
      part('Done when', r.doneWhen ? h('div', { class: 'wrap' }, said(r.doneWhen)) : null),
      part('Result', h('div', { class: 'wrap' }, r.result ? said(r.result) : 'Nothing yet.')),
    ]);
  }
  if (p.lanes.length) {
    // "Now" is said only while something runs.
    const over = state === 'done' || state === 'dropped' || state === 'accepted';
    const running = p.lanes.some((l) => l.workers.some((w) => w.tab && !w.ended));
    page.appendChild(h('h3', {}, over ? 'Who worked on it' : running ? 'Who works on it now' : 'Lanes and workers'));
    page.appendChild(h('ul', { class: 'plain req-lanes' }, p.lanes.map((l) => h('li', {},
      h('div', { class: 'wrap' }, h('button', { class: 'link', 'data-key': 'req-lane-' + l.brief + '-' + l.name, title: 'Open the lane file of brief ' + l.brief, onclick: () => post({ type: 'open', src: l.src }) }, laneLabel(l.name)),
        h('span', { class: 'muted' }, ' \u00b7 ' + (noPaths(l.state) || 'state not read'))),
      l.workers.length ? l.workers.map(workerLine) : h('div', { class: 'req-worker muted' }, 'no worker on record')))));
  }
  const ask = (a) => h('li', { class: 'wrap' },
    a.open
      ? h('button', { class: 'link', 'data-key': 'req-' + a.id, 'aria-label': 'Open ' + a.id + ' on the CEO page', onclick: () => post({ type: 'openTab', tab: 'ceo', focus: 'ask:' + a.id }) }, a.id)
      : h('b', {}, a.id),
    ' ', a.question,
    a.blocks && a.open ? h('span', { class: 'tag blocks' }, 'holds up work') : null,
    !a.open || ASK_STATE[a.state] ? h('span', { class: 'muted' }, ' \u00b7 ' + (ASK_STATE[a.state] || a.state) + (a.closed ? ' on ' + dayText(a.closed) : '')) : null,
    ' ', srcLink(a.src, 'record'));
  const open = p.asks.filter((a) => a.open);
  const closed = p.asks.filter((a) => !a.open);
  if (p.asks.length) {
    page.appendChild(h('h3', {}, 'Asks'));
    if (open.length) {
      page.appendChild(h('ul', { class: 'plain' }, open.map(ask)));
    }
    if (closed.length) {
      page.appendChild(folded('asks:' + p.number, 'Closed (' + closed.length + ')', h('ul', { class: 'plain' }, closed.map(ask))));
    }
  }
  const row = p.row && srcLink(p.row.src, 'its row on the backlog');
  if (p.briefs.length || r || row) {
    page.appendChild(h('h3', {}, 'Briefs and records'));
    page.appendChild(h('ul', { class: 'plain' },
      p.briefs.map((b) => h('li', { class: 'wrap' }, srcLink(b.src, b.title || b.id), h('span', { class: 'muted' }, ' \u00b7 ' + [b.title ? b.id : '', b.state].filter(Boolean).join(' \u00b7 ')))),
      r ? h('li', {}, srcLink(r.src, 'the request\'s record')) : null,
      row ? h('li', {}, row) : null));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The CEO page

/** The CEO's page: what needs him first, in plain words; then how things stand; then the reference parts, folded. */
function ceoPage(page) {
  page.classList.add('ceo');
  page.appendChild(h('h1', {}, 'CEO page'));
  // Needs you in two counted groups: Decisions (each with its answer box) and Your next steps (no box).
  const c = needsCounts(data);
  const desk = data.desk;
  if (desk) {
    deskPage(page, data, c, store, folded);
  } else {
    page.appendChild(h('p', { class: 'lead' }, leadLine(c)));
    page.appendChild(h('h2', { class: 'needs-head' }, 'Needs you', c.headline ? h('span', { class: 'count' + (c.decisions ? ' hot' : '') }, c.headline) : null));
    if (!c.headline && !c.other) {
      page.appendChild(h('p', { class: 'muted' }, NOTHING_WAITING));
    }
  }
  if (desk && (c.listed || c.other)) {
    page.appendChild(h('h2', { class: 'needs-head' }, 'Also asked, with no ID'));
  }
  // The board's list waits; what a brief or a state file names comes after it, in a group of its own.
  const group = (title, total, needs) => {
    if (!total) {
      return;
    }
    page.appendChild(h('h3', {}, title + ' (' + total + ')'));
    for (const n of needs) {
      page.appendChild(needCard(n, data, store));
    }
    if (total > needs.length) {
      page.appendChild(h('p', { class: 'note' }, 'The first ' + needs.length + ' of ' + total + ' are shown here; ' + (total - needs.length) + (total - needs.length === 1 ? ' is left out.' : ' are left out.')));
    }
  };
  group('Decisions', c.listed, data.needs.filter((n) => n.listed));
  group(NAMED_ELSEWHERE, c.other, data.needs.filter((n) => !n.listed));
  if (c.listed || c.other) {
    page.appendChild(h('p', { class: 'note' }, 'The panel never answers for you: you see your words, quoted against the question, before they go to the window that asked.'));
  }
  if (c.next) {
    // The CEO page's "Next for the CEO": what heads your way, not asked yet, so there is no answer box.
    page.appendChild(h('h3', {}, 'Your next steps (' + c.next + ')'));
    const steps = data.ceoNext.filter((x) => !x.saysDone);
    const check = data.ceoNext.filter((x) => x.saysDone);
    if (steps.length) {
      page.appendChild(nextStepsList(steps));
    }
    const bare = steps.filter((x) => !x.why && !x.soWhat).length;
    if (bare) {
      page.appendChild(h('p', { class: 'note' }, bare === steps.length ? 'The record gives no reason for these.' : 'The record gives no reason for ' + bare + ' of these.'));
    }
    if (check.length) {
      page.appendChild(h('p', { class: 'note' }, 'The CTO wrote these as done. Some may still leave you something, so they stay in sight:'));
      page.appendChild(nextStepsList(check, 'small'));
    }
    if (c.next > data.ceoNext.length) {
      page.appendChild(h('p', { class: 'note' }, 'The first ' + data.ceoNext.length + ' of ' + c.next + ' are shown here.'));
    }
  }
  standing(page);
  const p = data.ceoPage;
  const g = (data.glossary || []).length;
  page.appendChild(g ? folded('glossary', 'Glossary (' + g + ')', glossaryList()) : h('div', {}, h('h3', {}, 'Glossary (0)'), noGlossary()));
  // The CTO's own page, whole, for when the short version is not enough.
  if (p && p.url) {
    page.appendChild(h('p', { class: 'whole' }, 'The CTO keeps your page outside the repository. ', btn('Open it in the browser', () => post({ type: 'openCeoPage' }), 'mini'), ' ', srcLink(p.src, 'where it is named')));
  } else if (p && p.file) {
    page.appendChild(h('p', { class: 'whole' }, 'All of this comes from the CTO\'s records. The CTO\'s own page, whole: ', srcLink({ file: p.file }), ' ', btn('Open its preview', () => post({ type: 'openCeoPage' }), 'mini')));
  } else {
    page.appendChild(h('p', { class: 'muted whole' }, 'No CEO page is on record: no board/BOARD.md, and no "CEO pages" line in the CTO\'s state file.'));
  }
}

/** The page in one sentence: what waits on the CEO, counted from the records. */
function leadLine(c) {
  if (c.noList) {
    return c.noList + (c.next ? '; ' + countOf(c.next, 'step') + (c.next === 1 ? ' is' : ' are') + ' on your list' : '') + '.';
  }
  if (!c.decisions && !c.next && !c.other) {
    return 'Nothing needs you right now, as far as the records show.';
  }
  const d = c.decisions ? countOf(c.decisions, 'decision') + (c.decisions === 1 ? ' waits' : ' wait') + ' for your answer' : 'No decision waits for your answer';
  const n = c.next ? countOf(c.next, 'step') + (c.next === 1 ? ' is' : ' are') + ' on your list' : '';
  const o = !c.decisions && c.other ? countOf(c.other, 'question') + ' from a brief or a state file ' + (c.other === 1 ? 'is' : 'are') + ' listed apart' : '';
  const parts = [d, o, n].filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1] : parts[0]) + '.';
}

/** A part folded to its title; whether it is open is kept across redraws and reloads. */
function folded(key, title, body) {
  ui.ceoOpen = ui.ceoOpen || {};
  return h('details', { class: 'fold', 'data-fold': key, open: !!ui.ceoOpen[key], ontoggle: (e) => { ui.ceoOpen[key] = e.target.open; save(); } }, h('summary', {}, h('h3', {}, title)), body);
}

/** How things stand: the briefs in flight with their lanes finished, then what is blocked and the risks, as written. */
function standing(page) {
  const flying = data.inFlight || [];
  const blocked = data.ceoBlocked || [];
  const risks = data.ceoRisks || [];
  if (!flying.length && !blocked.length && !risks.length) {
    return;
  }
  page.appendChild(h('h2', { class: 'needs-head' }, 'How things stand'));
  const list = (items) => h('ul', { class: 'plain' }, items.map((x) => h('li', { class: 'wrap', title: x.text }, quiet(x.text), ' ', srcLink(x.src, 'source'))));
  if (flying.length) {
    page.appendChild(h('h3', {}, 'Under way'));
    page.appendChild(h('p', { class: 'note' }, 'The briefs in flight, as the backlog lists them.'));
    page.appendChild(h('ul', { class: 'plain' }, flying.map((b) => h('li', {}, h('span', { title: b.id }, quiet(b.title)),
      h('span', { class: 'muted' }, b.lanes.length ? ' \u00b7 ' + b.finished + ' of ' + b.lanes.length + ' lanes finished' : ''), ' ', srcLink(b.src, 'brief')))));
    if (data.inFlightMore) {
      page.appendChild(h('p', { class: 'note' }, data.inFlightMore + ' more on the Board.'));
    }
  }
  if (blocked.length) {
    page.appendChild(h('h3', {}, 'Blocked'));
    page.appendChild(list(blocked));
  }
  if (risks.length) {
    page.appendChild(h('h3', {}, 'Risks'));
    page.appendChild(list(risks));
  }
}

function glossaryList() {
  return h('dl', { class: 'glossary' }, data.glossary.map((t) => [h('dt', {}, t.term), h('dd', {}, withLists(t.meaning), ' ', srcLink(t.src))]));
}

function noGlossary() {
  return h('p', { class: 'muted' }, 'This project keeps no glossary yet. The panel reads board/GLOSSARY.md (or docs/glossary.md) and the Definitions of the briefs in flight, and never writes them: the roles keep the glossary as they work. Once it has terms, each one is underlined wherever a decision uses it, with its meaning on hover.');
}

// ---------------------------------------------------------------------------------------------------------------
// The Board: Backlog, In progress, Done, from the backlog and the briefs. Read-only.

const COLUMNS = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
];
const LEVEL_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** The orders a list offers. The two by tokens show only when some card in that list carries the number. */
const ORDERS = [
  { id: 'rank', label: 'Priority', title: 'P0 first, then newest created; the same order as the sidebar' },
  { id: 'created', label: 'Newest created', title: 'By the day each card entered (the brief\'s date, or the day git wrote the backlog line)' },
  { id: 'finished', label: 'Latest finished', title: 'By the day the CTO accepted it', only: (col) => col === 'done' },
  { id: 'estimate', label: 'Largest estimate', title: 'By the estimate (central) or the brief\'s budget, in the installation\'s unit', has: 'budgetN' },
  { id: 'used', label: 'Most tokens used', title: 'By the measured cost the backlog or the report records', has: 'measuredN' },
];

function ordersFor(col, cards) {
  return ORDERS.filter((o) => (!o.only || o.only(col)) && (!o.has || cards.some((c) => typeof c[o.has] === 'number')));
}

function boardSort(cards, by) {
  const rank = (a, b) => (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9);
  // Highest (or newest) first; a card without the value keeps the record's own order, after those with it.
  const desc = (f) => (a, b) => {
    const x = f(a);
    const y = f(b);
    const none = (v) => v === undefined || v === null || v === '';
    return none(x) && none(y) ? 0 : none(x) ? 1 : none(y) ? -1 : x < y ? 1 : x > y ? -1 : 0;
  };
  const opened = desc((c) => c.opened);
  const out = cards.slice();
  if (by === 'created') {
    out.sort(opened);
  } else if (by === 'finished') {
    out.sort((a, b) => desc((c) => c.closed)(a, b) || opened(a, b));
  } else if (by === 'estimate') {
    out.sort((a, b) => desc((c) => c.budgetN)(a, b) || rank(a, b));
  } else if (by === 'used') {
    out.sort((a, b) => desc((c) => c.measuredN)(a, b) || rank(a, b));
  } else {
    out.sort((a, b) => rank(a, b) || opened(a, b));
  }
  return out;
}

function boardPage(page) {
  const cards = data.board || [];
  // Each list keeps its own order, Priority until the CEO picks another.
  ui.boardOrder = ui.boardOrder || {};
  ui.boardOpen = ui.boardOpen || {};
  const filter = (ui.boardFilter || '').trim().toLowerCase();
  const search = h('input', { type: 'search', class: 'filter', 'data-key': 'board-filter', placeholder: 'Filter by id or words', 'aria-label': 'Filter the board', value: ui.boardFilter || '',
    oninput: (e) => { ui.boardFilter = e.target.value; save(); render(); } });
  page.appendChild(h('div', { class: 'row board-head' },
    h('h1', { class: 'grow' }, 'Board'),
    search));
  const shown = filter ? cards.filter((c) => (c.id + ' ' + c.title + ' ' + c.stage).toLowerCase().includes(filter)) : cards;
  const grid = h('div', { class: 'board' });
  for (const col of COLUMNS) {
    const all = cards.filter((c) => c.column === col.id);
    const orders = ordersFor(col.id, all);
    const by = orders.some((o) => o.id === ui.boardOrder[col.id]) ? ui.boardOrder[col.id] : 'rank';
    const mine = boardSort(shown.filter((c) => c.column === col.id), by);
    const list = h('div', { class: 'blist', tabindex: '0', 'aria-label': col.label });
    if (!mine.length) {
      list.appendChild(h('p', { class: 'muted small' }, filter ? 'Nothing matches.' : col.id === 'progress' ? 'No brief is in flight.' : col.id === 'done' ? 'Nothing accepted on record.' : emptyBacklog()));
    }
    for (const c of mine) {
      list.appendChild(boardCard(c));
    }
    grid.appendChild(h('div', { class: 'bcol', 'data-col': col.id },
      h('h3', {}, col.label, h('span', { class: 'count' }, String(mine.length)),
        h('select', { class: 'order', 'aria-label': 'Order the ' + col.label + ' list', title: (orders.find((o) => o.id === by) || ORDERS[0]).title + (orders.length < ordersFor(col.id, [{ budgetN: 1, measuredN: 1 }]).length ? '. The orders by tokens show only when this list\'s records carry an estimate or a measured cost.' : ''),
          onchange: (e) => { ui.boardOrder[col.id] = e.target.value; save(); render(); } },
          orders.map((o) => h('option', { value: o.id, selected: o.id === by }, o.label)))), list));
  }
  page.appendChild(grid);
  page.appendChild(h('p', { class: 'note' }, 'Read from board/BACKLOG.md and the briefs; the panel never writes them. ATRIO gives work a budget in tokens (or the unit the installation profile names), not in hours, so "Given" and "Took" are in that unit. Days are calendar days from a card\'s date to its acceptance, or to today while it is open. A date marked "git" is the day git recorded, because the record itself holds none.'));
}

/** Why the Backlog column is empty: no open row at all, or every open row tied to a brief that is under way or done. */
function emptyBacklog() {
  const n = data.backlogOpenRows || 0;
  if (!n) {
    return 'board/BACKLOG.md holds no open row in a table with an Item column.';
  }
  return 'board/BACKLOG.md has ' + plural(n, 'open row') + ', and each is tied to a brief that is in progress or done, so it shows there. The panel\'s log (Help, then Show the panel\'s log) lists how the board was read.';
}

function boardCard(c) {
  const open = !!ui.boardOpen[c.key];
  const when = c.column === 'done'
    ? (c.closed ? 'accepted ' + c.closed : 'accepted') + (c.days !== undefined ? ', ' + plural(c.days, 'day') : '')
    : c.opened ? (c.column === 'progress' ? 'since ' : 'added ') + c.opened + (c.days !== undefined && c.column === 'progress' ? ', ' + plural(c.days, 'day') : '') : '';
  const box = h('div', { class: 'bcard' + (open ? ' open' : '') + (ui.boardFocus === c.key ? ' focus' : ''), 'data-key': c.key });
  // Where the project keeps requests, the number is a button of its own, to the request's page.
  const row = data.requestPages && /^row:([1-9]\d{0,6})$/.exec(c.key);
  const request = row ? row[1] : null;
  // Two lines while closed: the id row, then the title. The column's usual stage (ranked in Backlog, accepted in
  // Done) is not repeated on every card, and the dates move into the details.
  const usual = (c.column === 'backlog' && c.stage === 'ranked') || (c.column === 'done' && c.stage === 'accepted');
  const toggle = () => { ui.boardOpen[c.key] = !open; if (ui.boardFocus !== c.key) { ui.boardFocus = null; } save(); render(); };
  const facts = h('div', { class: 'row' },
      request
        ? h('button', { class: 'link id mono breq', 'aria-label': 'Open the page of request ' + request, onclick: (e) => { e.stopPropagation(); openTab('request:' + request); } }, shortId(c.id))
        : h('span', { class: 'id mono' }, shortId(c.id)),
      c.level ? h('span', { class: 'lvl ' + c.level }, c.level) : null,
      c.size ? h('span', { class: 'size' }, c.size) : null,
      h('span', { class: 'grow' }),
      usual ? null : h('span', { class: 'stage st-' + stageClass(c.stage) }, c.stage));
  // A button holds no other: with the number as one, its line stands above the card's own button.
  if (request) {
    facts.classList.add('brow');
    facts.addEventListener('click', toggle);
    box.appendChild(facts);
  }
  box.appendChild(h('button', { class: 'bsum', 'aria-expanded': String(open), title: open ? '' : c.title + (when ? '\n' + when : ''), onclick: toggle },
    request ? null : facts,
    h('div', { class: 'btitle' + (open ? '' : ' ellipsis') }, c.title),
    open && when ? h('div', { class: 'small muted' }, when) : null));
  // In progress: a line per lane, with the state the lane file gives it, shown without opening the card.
  if (c.lanes && c.lanes.length) {
    box.appendChild(h('ul', { class: 'plain small lanes' }, c.lanes.map((l) =>
      h('li', { class: 'ellipsis', title: l.name + ': ' + l.state, ...pressable(() => post({ type: 'open', src: l.src }), 'Open the lane file at ' + l.name) },
        h('span', { class: 'mono' }, laneLabel(l.name)), ' ', h('span', { class: 'muted' }, noPaths(l.state))))));
  }
  if (open) {
    const kv = h('div', { class: 'kv small' });
    const row = (k, v) => { if (v) { kv.appendChild(h('span', { class: 'k' }, k)); kv.appendChild(h('span', {}, v)); } };
    row('Stage', c.stage);
    row('Level, size', [c.level, c.size].filter(Boolean).join(', '));
    row('Brief', c.brief);
    row('Carried in', c.carried ? c.carried.label + (c.carried.from === 'lane file' ? ', which runs a lane for it (its lane file)' : ', as this row\'s own words say') : null);
    row('Class', c.cls);
    row('Given', c.budget || 'no estimate on record');
    row('Took', c.measured || (c.column === 'done' ? 'no measured cost on record' : null));
    row(c.column === 'backlog' && !c.key.startsWith('brief:') ? 'Added' : 'Briefed', c.opened ? c.opened + (c.openedFrom === 'git' ? ' (git)' : '') : null);
    row('Accepted', c.closed ? c.closed + (c.closedFrom === 'git' ? ' (git)' : '') : null);
    row(c.column === 'done' ? 'Lead time' : 'Open for', c.days !== undefined ? plural(c.days, 'day') : null);
    box.appendChild(kv);
    box.appendChild(h('div', { class: 'btns' }, srcLink(c.src, 'open the record'), ...c.links.filter((l) => l.src.file !== c.src.file || l.src.line !== c.src.line).map((l) => srcLink(l.src, l.label))));
  }
  return box;
}

/** "S" reads as "Lane S"; "guard" as "Guard lane"; "item 83" as "Item 83's lane". */
// As the lane file says it: "Lane T", "Lane Gauge", "Lane 83"; a lane known only from prose ("the guard lane",
// "item 83's lane") keeps that form.
function laneLabel(n) {
  return /^item /i.test(n) ? 'Item ' + n.slice(5) + '\'s lane' : /^[a-z]/.test(n) ? n.charAt(0).toUpperCase() + n.slice(1) + ' lane' : 'Lane ' + n;
}

function stageClass(s) {
  return /blocked/.test(s) ? 'bad' : /held|waiting|review/.test(s) ? 'warn' : /accepted|merged|reported/.test(s) ? 'ok' : /flight/.test(s) ? 'run' : 'plain';
}

function plural(n, w) {
  return n + ' ' + w + (n === 1 ? '' : 's');
}

// ---------------------------------------------------------------------------------------------------------------
// Help

/** As the README's Known limits section says it. */
const PLATFORM_LINE = 'CI runs the panel\'s full suite on Windows, Linux and macOS in a real VS Code, and it has been run by hand on Linux against ATRIO\'s own board. No one has yet used it on a Mac with a signed-in Claude Code session.';

const FAQ = [
  ['Why does the sidebar say no ATRIO project was found?',
    'The panel looks in each open folder, and one level below it, for .claude/roleopt.json, .claude/atrio.json or board/BACKLOG.md. Open the folder that holds .claude and board, or set atrio.projectFolder.'],
  ['Does the panel change my project?',
    'No. It reads the board, the role state files, the seat files, the gauge\'s state and, if you allow it, the transcripts and the git history on this machine. It writes none of them. Text for a role window goes only after you see it and choose how.'],
  ['Does the panel read anything outside my project?',
    'Yes: the gauge\'s state and, unless atrio.readTranscripts is off, the role windows\' transcripts. Where the board has a "Sub-projects" table, it also reads in the folder beside the project\'s own that a row names, only in a trusted folder with atrio.readTranscripts on: its board/state/tl.md, its .claude/agents definitions and Claude Code\'s transcripts of the sessions that ran there. It reads no other file of it, follows no link out of it. Of those windows\' text it keeps each one\'s latest line, and the title and latest step of each of its sub-agents. A sub-project\'s Team Lead has no gauge: the panel offers it no hand-over steps and prepares no text for it, and its window is inferred.'],
  ['Where does So what come from?',
    'From the reason the decision states outright ("because ..."). When it states none, from its brief (the short version, else the first line of its Definition of Done) or from a backlog item its question names, or one a brief ties to it, and the card names which, with a link. What else the decision says is quoted under Now what, after "The record adds". When none of them gives a reason, it reads Not given, and Ask why starts that question for you.'],
  ['What does "inferred" mean on a decision?',
    'It was read from the wording of the CTO\'s state file, not from a decision on the board, so check it against the record before you answer.'],
  ['Why does the Board show tokens and not hours?',
    'ATRIO budgets work in tokens, or in the unit the installation profile names. The Board shows the backlog\'s estimate as "Given" and the measured cost as "Took", and the calendar days from a brief to its acceptance.'],
  ['Why is the activity map empty?',
    'The map reads the git history, and the panel runs no git command in a folder you have not trusted. Trust the folder, or widen atrio.activityHours.'],
  ['Where is ATRIO tested?',
    'ATRIO itself is tested end to end on Windows 11. ' + PLATFORM_LINE],
];

const TIPS = [
  'Click a line\'s source link to open the record at that line.',
  'On a decision, pick an option, then add a sentence of your own in the box before you send it.',
  'The sidebar shows the first few of each list; its counts open the full tab.',
  'Hover an underlined word in a decision for its meaning from the project\'s glossary.',
  'Turn on atrio.grillMe for a "Grill me first" button: the role that asked questions you before you answer.',
  'Set atrio.delivery to clipboard if you always paste into the role windows yourself.',
  'Type ATRIO in the command palette to see every command.',
];

function helpPage(page) {
  page.appendChild(h('h1', {}, 'Help'));
  page.appendChild(h('div', { class: 'btns help-actions' },
    btn('Ask for help', () => post({ type: 'help', what: 'support' }), 'primary', 'Opens the extension\'s issues on GitHub'),
    btn('Report a bug', () => post({ type: 'help', what: 'bug' }), '', 'Opens a new issue on the extension\'s GitHub page'),
    btn('Copy details for a report', () => post({ type: 'help', what: 'details' }), '', 'The extension, VS Code and ATRIO versions and your system; no project content'),
    btn('Show the panel\'s log', () => post({ type: 'help', what: 'log' }), '')));
  page.appendChild(h('p', { class: 'note' }, 'A report goes to the extension\'s public GitHub issues, so leave out anything private from your project. The copied details hold versions and the system only.'));
  page.appendChild(h('h3', {}, 'Questions'));
  page.appendChild(h('dl', { class: 'faq' }, FAQ.map(([q, a]) => [h('dt', {}, q), h('dd', {}, a)])));
  page.appendChild(h('h3', {}, 'Tips'));
  page.appendChild(h('ul', { class: 'tips' }, TIPS.map((x) => h('li', {}, x))));
}
