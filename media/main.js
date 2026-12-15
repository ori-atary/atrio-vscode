// The editor panel: Activity map, Timeline, CEO page and one tab per role. State kept across reloads: the open tab,
// the open role tabs, the selected event, and a draft message per role.
'use strict';

const app = document.getElementById('app');
const ui = Object.assign({ tab: 'map', roles: [], sel: null, drafts: {} }, vscodeApi.getState() || {});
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
    if (m.tab) {
      openTab(m.tab, true);
    }
    render();
  } else if (m.type === 'tab') {
    openTab(m.tab, false);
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
  ui.tab = tab;
  save();
  post({ type: 'tabShown', tab });
  if (!quiet) {
    render();
  }
}

function closeTab(tab) {
  ui.roles = ui.roles.filter((t) => t !== tab);
  if (ui.tab === tab) {
    ui.tab = 'map';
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

function render() {
  if (!data) {
    return;
  }
  // Each data message redraws the page; keep the CEO's place in a text box he is typing in.
  const act = document.activeElement;
  const keep = act && act.tagName === 'TEXTAREA' && act.dataset.key ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd } : null;
  clearSentDrafts();
  clearSentAnswers(data, ui, save);
  clear(app);
  draw();
  if (keep) {
    const again = app.querySelector('textarea[data-key="' + keep.key + '"]');
    if (again) {
      again.focus();
      again.setSelectionRange(keep.a, keep.b);
    }
  }
  focusAnswer(app, ui, save);
  if (ui.tab === 'map' && ui.sel && !explanations[ui.sel] && !asked[ui.sel]) {
    asked[ui.sel] = true;
    post({ type: 'explain', eventId: ui.sel });
  }
}

const asked = {};

/** A draft is cleared once a record shows it went; until then Escape on the choice keeps it. */
function clearSentDrafts() {
  const pend = ui.pending || {};
  for (const seat of Object.keys(pend)) {
    const p = pend[seat];
    const went = (data.steps || []).some((r) => r.seat === seat && r.kind === 'message' && r.text === p.text && r.sentAt >= p.at - 1000 && r.outcome !== 'not sent');
    if (went) {
      if ((ui.drafts[seat] || '').trim() === p.text) {
        ui.drafts[seat] = '';
      }
      delete pend[seat];
      save();
    } else if (Date.now() - p.at > 10 * 60 * 1000) {
      delete pend[seat];
      save();
    }
  }
}

function draw() {
  app.appendChild(tabBar());
  const page = h('div', { class: 'page' });
  app.appendChild(page);
  if (!data.ok) {
    page.appendChild(h('div', { class: 'banner bad' }, 'The panel could not read the project: ', data.error || 'unknown error'));
    return;
  }
  if (ui.tab === 'timeline') {
    timeline(page);
  } else if (ui.tab === 'ceo') {
    ceoPage(page);
  } else if (ui.tab.startsWith('role:')) {
    rolePage(page, ui.tab.slice(5));
  } else {
    map(page);
  }
}

function tabBar() {
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const tab = (id, label, closable) => h('button', { class: 'tab' + (ui.tab === id ? ' on' : ''), role: 'tab', 'aria-selected': String(ui.tab === id), onclick: () => openTab(id) },
    label,
    closable ? h('span', { class: 'x', title: 'Close', onclick: (e) => { e.stopPropagation(); closeTab(id); } }, '\u00d7') : null);
  bar.appendChild(tab('map', '\u2b21 Activity map'));
  bar.appendChild(tab('timeline', '\u2b21 Timeline'));
  for (const t of ui.roles) {
    const r = data.roles.find((x) => 'role:' + x.seat === t);
    bar.appendChild(tab(t, (r ? r.label : t.slice(5)) + (r && r.pct !== null && r.pct !== undefined ? ' ' + r.pct + '%' : ''), true));
  }
  bar.appendChild(tab('ceo', 'CEO page' + (data.needs.length ? ' (' + data.needs.length + ')' : '')));
  return bar;
}

// ---------------------------------------------------------------------------------------------------------------
// Activity map

function nodeState(id) {
  const kindOf = { cto: 'cto', architect: 'architect', tl: 'tl' };
  if (kindOf[id]) {
    const r = data.roles.find((x) => x.seat === id);
    if (!r) {
      return { cls: '', sub: '' };
    }
    return { cls: ACTIVITY_CLASS[r.activity] || '', sub: (r.pct !== null && r.pct !== undefined ? r.pct + '% \u00b7 ' : '') + r.activity, role: r };
  }
  if (id === 'workers' || id === 'reviewers') {
    const kind = id === 'workers' ? 'worker' : 'reviewer';
    const live = data.roles.filter((r) => r.kind === 'tl').flatMap((r) => r.subAgents.filter((a) => a.kind === kind));
    return { cls: live.length ? 'working' : '', sub: live.length ? live.length + ' running' : 'none running', live };
  }
  return { cls: data.needs.length ? 'handed' : '', sub: data.needs.length ? data.needs.length + ' for you' : '' };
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
    const hover = st.live && st.live.length ? st.live.map((a) => a.title).join('\n') : st.role ? st.role.status : '';
    const g = s('g', { class: 'node ' + st.cls + (sel && (sel.from === id || sel.to === id) ? ' sel' : ''), transform: 'translate(' + (p.x - NW / 2) + ' ' + (p.y - NH / 2) + ')', style: { cursor: st.role ? 'pointer' : 'default' },
      onclick: st.role ? () => openTab('role:' + id) : id === 'ceo' ? () => openTab('ceo') : undefined },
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

function timeline(page) {
  const t = data.timeline;
  page.appendChild(h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Timeline'), h('span', { class: 'muted small' }, t.source === 'roadmap' ? 'From the dated plan set in atrio.roadmapFile' : 'From the board records')));
  if (t.note) {
    page.appendChild(h('p', { class: 'note' }, t.note, t.source === 'board' ? h('span', {}, ' ', h('button', { class: 'link', onclick: () => post({ type: 'openSettings', key: 'atrio.roadmapFile' }) }, 'Set a plan file')) : null));
  }
  const grid = h('div', { class: 'tl', style: { 'grid-template-columns': 'minmax(180px, 2fr) repeat(' + t.days.length + ', minmax(70px, 1fr))' } });
  grid.appendChild(h('div', { class: 'hd' }, 'Work'));
  t.days.forEach((d, i) => grid.appendChild(h('div', { class: 'hd' + (i === 0 ? ' today' : '') }, d + (i === 0 ? ' (today)' : ''))));
  if (!t.rows.length) {
    grid.appendChild(h('div', { class: 'lbl muted', style: { 'grid-column': '1 / -1' } }, 'Nothing is dated in the next ' + t.days.length + ' days.'));
  }
  for (const r of t.rows) {
    grid.appendChild(h('div', { class: 'lbl', title: r.label, onclick: () => r.src && post({ type: 'open', src: r.src }) },
      h('div', { class: 'ellipsis' }, r.label), h('div', { class: 'muted small ellipsis' }, r.who)));
    const row = h('div', { class: 'cell', style: { 'grid-column': '2 / -1', display: 'grid', 'grid-template-columns': 'repeat(' + t.days.length + ', 1fr)' } });
    const bar = h('div', { class: 'bar ' + r.kind + (r.milestone ? ' milestone' : ''), title: r.label + (r.text ? ' \u00b7 ' + r.text : ''), style: { 'grid-column': (r.start + 1) + ' / ' + (r.end + 2) }, onclick: () => r.src && post({ type: 'open', src: r.src }) }, r.text || '');
    row.appendChild(bar);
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
// A role's page

function rolePage(page, seat) {
  const r = data.roles.find((x) => x.seat === seat);
  if (!r) {
    page.appendChild(h('p', { class: 'muted' }, 'The panel knows no role window called ' + seat + '.'));
    return;
  }
  page.appendChild(h('div', { class: 'row' },
    h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || '') }),
    h('h1', { class: 'grow' }, r.label),
    h('span', { class: 'pct ' + pctClass(r) }, pctText(r))));
  if (r.session) {
    page.appendChild(gaugeBar(r));
  }
  page.appendChild(h('p', {}, h('span', { class: 'muted' }, r.activity + ' \u00b7 '), r.status || '', ' ', srcLink(r.statusSrc, 'source')));
  page.appendChild(roleButtons(r, data.settings, false));
  page.appendChild(h('div', { class: 'btns' },
    btn('Choose its terminal', () => post({ type: 'chooseWindow', seat: r.seat }), 'mini', 'Bind a VS Code terminal to this window for typed delivery'),
    !data.settings.safeReset ? btn('Safe reset settings', () => post({ type: 'openSettings', key: 'atrio.experimental.safeReset' }), 'mini') : null));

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
  const ta = h('textarea', { 'data-key': 'draft-' + r.seat, placeholder: 'A message to the ' + r.label + ' window. Nothing goes until you choose how, and you press Enter in the window.', 'aria-label': 'Message to the ' + r.label, oninput: (e) => { ui.drafts[r.seat] = e.target.value; save(); } });
  ta.value = ui.drafts[r.seat] || '';
  left.appendChild(h('div', { class: 'compose' }, ta,
    btn('Send...', () => {
      const text = ta.value.trim();
      if (text) {
        post({ type: 'message', seat: r.seat, text });
        ui.pending = ui.pending || {};
        ui.pending[r.seat] = { text, at: Date.now() };
        save();
      }
    }, 'primary', 'Shows the text and asks how to deliver it', !r.session)));
  cols.appendChild(left);

  const right = h('div', {});
  right.appendChild(h('h3', {}, 'Window'));
  right.appendChild(h('div', { class: 'kv' },
    h('span', { class: 'k' }, 'Session'), h('span', { class: 'mono' }, r.session || 'none on record'),
    h('span', { class: 'k' }, 'Generation'), h('span', {}, r.generation !== undefined ? String(r.generation) : '-'),
    h('span', { class: 'k' }, 'Compactions seen'), h('span', {}, String(r.compactions)),
    h('span', { class: 'k' }, 'Gauge read'), h('span', {}, r.readAt ? clock(r.readAt) + ' (' + ago(r.readAt, data.builtAt) + ')' : '-'),
    h('span', { class: 'k' }, 'Hand-over line'), h('span', {}, r.lineAt + '% (notice at ' + r.soonAt + '%)'),
    r.windowSize ? h('span', { class: 'k' }, 'Window size') : null, r.windowSize ? h('span', {}, r.windowSize) : null,
    h('span', { class: 'k' }, 'Its hand-over'), h('span', { class: 'mono' }, '/' + r.oldtonew),
    r.model ? h('span', { class: 'k' }, 'Model') : null, r.model ? h('span', {}, r.model) : null));
  if (r.seatSrc) {
    right.appendChild(h('div', { class: 'note' }, 'Seat file: ', srcLink(r.seatSrc)));
  }
  if (r.subAgents.length || r.kind === 'tl') {
    right.appendChild(h('h3', {}, 'Sub-agents'));
    right.appendChild(r.subAgents.length ? subAgentList(r) : h('p', { class: 'note' }, 'None running, as far as the transcript shows.' + (r.recentSubAgentFiles ? ' ' + r.recentSubAgentFiles + ' sub-agent transcripts were written to recently.' : '')));
  }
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
  cols.appendChild(right);
  page.appendChild(cols);
}

// ---------------------------------------------------------------------------------------------------------------
// The CEO page

function ceoPage(page) {
  page.appendChild(h('h1', {}, 'CEO page'));
  const p = data.ceoPage;
  if (p && p.url) {
    page.appendChild(h('p', {}, 'The CTO keeps your page outside the repository. ', btn('Open it in the browser', () => post({ type: 'openCeoPage' }), 'primary mini'), ' ', srcLink(p.src, 'where it is named')));
  } else if (p && p.file) {
    page.appendChild(h('p', {}, 'Your page is ', srcLink({ file: p.file }), '. ', btn('Open its preview', () => post({ type: 'openCeoPage' }), 'primary mini')));
  } else {
    page.appendChild(h('p', { class: 'muted' }, 'No CEO page is on record: no board/BOARD.md, and no "CEO pages" line in the CTO\'s state file.'));
  }
  page.appendChild(h('h3', {}, 'Waiting on you (' + data.needs.length + ')'));
  if (!data.needs.length) {
    page.appendChild(h('p', { class: 'muted' }, 'No record shows anything waiting on you.'));
  }
  for (const n of data.needs) {
    page.appendChild(needCard(n, data, store));
  }
  page.appendChild(h('p', { class: 'note' }, 'The panel never answers for you: you pick an option or type your own words under the question, and see them, quoted against it, before they go to the window that asked.'));
  glossaryPart(page);
}

function glossaryPart(page) {
  const g = data.glossary || [];
  page.appendChild(h('h3', {}, 'Glossary (' + g.length + ')'));
  if (!g.length) {
    page.appendChild(h('p', { class: 'muted' }, 'This project keeps no glossary yet. The panel reads board/GLOSSARY.md (or docs/glossary.md) and the Definitions of the briefs in flight, and never writes them: the roles keep the glossary as they work. Once it has terms, each one is underlined wherever a decision uses it, with its meaning on hover.'));
    return;
  }
  page.appendChild(h('dl', { class: 'glossary' }, g.map((t) => [h('dt', {}, t.term), h('dd', {}, t.meaning, ' ', srcLink(t.src))])));
}
