// The sidebar: Needs you, Organisation, In flight, Backlog. Drawn again from each data message; nothing is kept
// but which details the CEO opened.
'use strict';

const app = document.getElementById('app');
const ui = vscodeApi.getState() || { open: {} };
let data = null;

window.addEventListener('message', (e) => {
  const m = e.data;
  if (m && m.type === 'data') {
    data = m.data;
    render();
  }
});
post({ type: 'ready' });

const store = { ui, save: () => vscodeApi.setState(ui), render: () => render() };

function toggle(key) {
  ui.open[key] = !ui.open[key];
  vscodeApi.setState(ui);
  render();
}

function render() {
  if (!data) {
    return;
  }
  // Each data message redraws the view; keep the CEO's place in a text box they are typing in.
  const act = document.activeElement;
  const keep = act && act.tagName === 'TEXTAREA' && act.dataset.key ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd } : null;
  clearSentAnswers(data, ui, store.save);
  draw(data);
  if (keep) {
    const again = app.querySelector('textarea[data-key="' + keep.key + '"]');
    if (again) {
      again.focus();
      again.setSelectionRange(keep.a, keep.b);
    }
  }
  focusAnswer(app, ui, store.save);
}

/** The sidebar shows the first few of each list; the rest are one click away in the full tab. */
const TOP = 4;

/** A section's title with its count: "4 of 11" opens the full tab, where the list is whole. */
function sectionHead(title, shown, total, tab, hot) {
  const n = Math.min(shown, total);
  const label = total > n ? n + ' of ' + total : String(total);
  return h('h2', {}, title,
    h('button', { class: 'count link-count' + (hot || ''), title: tab === 'ceo' ? 'Open the CEO page' : 'Open the board', 'aria-label': label + ' ' + title.toLowerCase() + '. ' + (tab === 'ceo' ? 'Open the CEO page' : 'Open the board'), onclick: () => post({ type: 'openTab', tab }) }, label),
    total > n ? h('button', { class: 'link small more', onclick: () => post({ type: 'openTab', tab }) }, tab === 'ceo' ? 'all on the CEO page' : 'all on the board') : null);
}

function draw(d) {
  clear(app);
  app.appendChild(h('div', { class: 'head' },
    h('span', { class: 'title grow ellipsis', title: d.project.name }, (d.project.version ? 'ATRIO v' + d.project.version : 'ATRIO standard')),
    btn('Map', () => post({ type: 'openTab', tab: 'map' }), 'mini', 'Open the activity map'),
    btn('Board', () => post({ type: 'openTab', tab: 'board' }), 'mini', 'Open the board: backlog, in progress and done, in a full tab'),
    btn('\u21bb', () => post({ type: 'refresh' }), 'mini icon', 'Read the records again'),
    btn('?', () => post({ type: 'openTab', tab: 'help' }), 'mini icon', 'Help: questions, tips, a bug report')));
  if (d.project.others) {
    app.appendChild(h('p', { class: 'muted small which' }, 'Showing ', h('b', {}, d.project.folder), ', one of ' + (d.project.others + 1) + ' ATRIO projects in this window. ',
      h('button', { class: 'link', onclick: () => post({ type: 'selectProject' }) }, 'Switch')));
  }

  if (!d.ok) {
    app.appendChild(h('div', { class: 'banner bad' }, 'The panel could not read the project: ', d.error || 'unknown error', '. ', h('button', { class: 'link', onclick: () => post({ type: 'refresh' }) }, 'Try again')));
    return;
  }
  if (!d.trusted) {
    app.appendChild(h('div', { class: 'banner' }, 'This folder is not trusted. The panel shows the board records only: no git history, no transcripts, no delivery to a terminal or a model.'));
  }

  // Needs you: the sidebar is the essence, the first few; the CEO page holds them all.
  // Each decision is one line (its feature and effect) until opened, so a long list stays calm to read.
  const needs = h('section', {}, sectionHead('Needs you', TOP, d.needsTotal ?? d.needs.length, 'ceo', d.needs.length ? ' hot' : ''));
  const top = d.needs.slice(0, TOP);
  if (!d.needs.length) {
    needs.appendChild(h('p', { class: 'muted small' }, 'No record shows anything waiting on you.'));
  } else {
    const ids = top.map((n) => n.id);
    const allOpen = top.every((n) => needUnfolded(n, ui));
    needs.appendChild(h('div', { class: 'foldall small' },
      h('button', { class: 'link', 'aria-pressed': String(allOpen), onclick: () => setFold(ids, true, store), disabled: allOpen ? '' : null }, 'Expand all'),
      ' \u00b7 ',
      h('button', { class: 'link', onclick: () => setFold(ids, false, store), disabled: top.some((n) => needUnfolded(n, ui)) ? null : '' }, 'Collapse all')));
  }
  for (const n of top) {
    needs.appendChild(needCard(n, d, store, { fold: true }));
  }
  app.appendChild(needs);

  // Organisation
  const org = h('section', {}, h('h2', {}, 'Organisation'));
  for (const r of d.roles) {
    const subs = subAgentLine(r);
    const open = !!ui.open['role:' + r.seat];
    org.appendChild(h('div', { class: 'role', title: r.label + ': ' + r.activity + (r.status ? '. ' + r.status : '') },
      h('div', { class: 'row' },
        h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: r.activity }),
        h('button', { class: 'link grow ellipsis', title: 'Open the ' + r.label + ' page', onclick: () => post({ type: 'openTab', tab: 'role:' + r.seat }) }, r.label),
        h('span', { class: 'pct ' + pctClass(r) }, pctText(r))),
      r.session ? gaugeBar(r) : null,
      h('div', { class: 'small' },
        h('span', { class: 'muted' }, r.activity), ' \u00b7 ',
        h('span', { class: 'wrap' }, r.status || ''),
        r.model ? h('span', { class: 'muted' }, ' \u00b7 ' + r.model) : null),
      r.fault ? h('div', { class: 'note', style: { color: 'var(--bad)' } }, 'Gauge: ' + r.fault) : null,
      subs ? h('div', { class: 'small' }, h('button', { class: 'link', onclick: () => toggle('role:' + r.seat) }, subs)) : null,
      open ? subAgentList(r) : null,
      roleButtons(r, d.settings, true)));
  }
  app.appendChild(org);

  if (d.steps.length) {
    const st = h('section', {}, h('h2', {}, 'Your recent steps'));
    st.appendChild(h('ul', { class: 'plain small steps' }, d.steps.slice(0, 4).map(stepLine)));
    app.appendChild(st);
  }

  // In flight
  const flying = d.inFlight.length + d.inFlightMore;
  const fl = h('section', {}, sectionHead('In flight', TOP, flying, 'board'));
  if (!d.inFlight.length) {
    fl.appendChild(h('p', { class: 'muted small' }, 'No brief is open.'));
  }
  for (const b of d.inFlight.slice(0, TOP)) {
    fl.appendChild(h('div', { class: 'item', title: b.title + (b.boardKey ? '\nOpens it on the Board' : ''), ...pressable(() => (b.boardKey ? post({ type: 'openTab', tab: 'board', focus: b.boardKey }) : post({ type: 'open', src: b.src })), b.id + ': ' + b.title) },
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, h('span', { class: 'id' }, b.id.replace(/^[a-z]+-/, '')), ' \u00b7 ', b.title),
        h('div', { class: 'small muted ellipsis', title: b.state }, b.state),
        b.lanes && b.lanes.length ? h('div', { class: 'small ellipsis', title: b.lanes.map((l) => l.name + ': ' + l.state).join('\n') },
          b.lanes.map((l) => l.name + (l.state ? ': ' + l.state : '')).join(' \u00b7 ')) : null)));
  }
  app.appendChild(fl);

  // Backlog
  const bl = h('section', {}, sectionHead('Backlog', d.backlog.length, d.backlogTotal, 'board'));
  if (!d.backlogTotal) {
    bl.appendChild(h('p', { class: 'muted small' }, 'No open item on the backlog.'));
  }
  for (const b of d.backlog) {
    bl.appendChild(h('div', { class: 'item', title: b.title + (b.key ? '\nOpens it on the Board' : ''), ...pressable(() => (b.key ? post({ type: 'openTab', tab: 'board', focus: b.key }) : post({ type: 'open', src: b.src })), (b.level ? b.level + ', ' : '') + b.num + ': ' + b.title) },
      h('span', { class: 'lvl ' + b.level }, b.level || '?'),
      h('span', { class: 'id' }, b.num),
      h('span', { class: 'grow ellipsis' }, b.title),
      h('span', { class: 'size' }, b.size)));
  }
  app.appendChild(bl);

  // Footer
  const foot = h('div', { class: 'foot' });
  if (d.guard) {
    foot.appendChild(h('div', {}, d.guard.hookInSettings ? 'Role guard: hook set in ' + d.guard.src.file + (d.guard.interpreterSet ? '' : ' (ATRIO_PY not set locally)') : 'Role guard: no hook in the project settings'));
  }
  foot.appendChild(h('div', {}, h('button', { class: 'link', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, 'CEO page'), d.ceoPage ? null : h('span', {}, ' (none on record)')));
  for (const w of d.warnings) {
    foot.appendChild(h('div', { class: 'wrap' }, w));
  }
  foot.appendChild(h('div', {}, 'Read at ' + clock(d.builtAt)));
  app.appendChild(foot);
}

